import { shallowReactive } from "vue";
import { scopedStorageKey } from "./user-scope.ts";

const RECENT_ROOMS_KEY = "ghrah.subject.recent-rooms.v1";
const MAX_RECENT_PROJECTS = 64;

function isResourceId(value: unknown): value is string {
  return typeof value === "string" && /^[a-f0-9]{32}$/.test(value);
}

const recentByProject = shallowReactive(new Map<string, string>());
let activeStorageKey: string | null = null;
let listening = false;

function decodeStorage(storageKey: string): Map<string, string> {
  const entries = new Map<string, string>();
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return entries;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return entries;
    for (const [projectId, roomId] of Object.entries(parsed)) {
      if (isResourceId(projectId) && isResourceId(roomId)) {
        entries.set(projectId, roomId);
      }
    }
  } catch {
    // 存储不可用或内容损坏时忽略持久化数据并降级。
  }
  return entries;
}

function syncFromStorage(storageKey: string) {
  const stored = decodeStorage(storageKey);
  recentByProject.clear();
  for (const [projectId, roomId] of stored) {
    recentByProject.set(projectId, roomId);
  }
}

export function hydrateRecentRooms(userId?: string | null): void {
  const storageKey = scopedStorageKey(RECENT_ROOMS_KEY, userId);
  if (activeStorageKey !== storageKey) {
    activeStorageKey = storageKey;
    syncFromStorage(storageKey);
  }
  if (!listening && typeof window !== "undefined") {
    listening = true;
    window.addEventListener("storage", (event) => {
      if (activeStorageKey && (event.key === null || event.key === activeStorageKey)) {
        syncFromStorage(activeStorageKey);
      }
    });
  }
}

function writeStorage(storageKey: string) {
  try {
    const merged = decodeStorage(storageKey);
    for (const [projectId, roomId] of recentByProject) {
      merged.delete(projectId);
      merged.set(projectId, roomId);
    }
    const trimmed = [...merged.entries()].slice(-MAX_RECENT_PROJECTS);
    const serialized: Record<string, string> = {};
    for (const [projectId, roomId] of trimmed) {
      serialized[projectId] = roomId;
    }
    localStorage.setItem(storageKey, JSON.stringify(serialized));
  } catch {
    // 浏览器禁用存储或配额不足时保留内存态。
  }
}

export function recentRoomId(
  projectId: string | null | undefined, userId?: string | null,
): string | null {
  if (!isResourceId(projectId)) return null;
  hydrateRecentRooms(userId);
  return recentByProject.get(projectId) ?? null;
}

export function rememberRecentRoom(
  projectId: string | null | undefined,
  roomId: string | null | undefined,
  userId?: string | null,
): void {
  if (!isResourceId(projectId) || !isResourceId(roomId)) return;
  const storageKey = scopedStorageKey(RECENT_ROOMS_KEY, userId);
  hydrateRecentRooms(userId);
  recentByProject.delete(projectId);
  recentByProject.set(projectId, roomId);
  writeStorage(storageKey);
}
