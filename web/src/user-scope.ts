import type { ObserverHost } from "@ghrah/observer-web/host";

/** 在开启桌面会话隔离时返回当前会话用户标识，未开启时返回 null 保持原有键名兼容。 */
export function userScopeId(host?: ObserverHost | null): string | null {
  return host?.session?.enabled && host.session.user ? host.session.user.user_id : null;
}

/** 按当前桌面会话用户隔离浏览器存储键。 */
export function scopedStorageKey(base: string, userId?: string | null): string {
  return userId ? `${base}:u:${userId}` : base;
}
