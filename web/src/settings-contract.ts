import type { AppearanceScope } from "./appearance.ts";

export type SettingsRoute = "agent-templates" | "ability" | "connections" | "storage" | "appearance";

export interface InstanceScope {
  readonly target: HTMLElement | null;
  readonly settingsTarget?: HTMLElement | null;
  readonly appearance?: AppearanceScope;
}

export interface InstanceSettingsScope {
  readonly open: boolean;
  readonly route: SettingsRoute | null;
  readonly connectionsOnly?: boolean;
  readonly target?: HTMLElement | null;
  readonly appearance?: AppearanceScope;
  close(): void;
  setAvailable(routes: readonly SettingsRoute[]): void;
}

// 沿用 Observer 发布的 navigation → instance → settings 插槽，不传递消息或凭证。
export interface ChatConnectionsScope extends InstanceSettingsScope {
  readonly connectionsOnly: true;
  readonly route: "connections";
}
