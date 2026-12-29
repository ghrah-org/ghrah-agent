import assert from "node:assert/strict";
import test from "node:test";
import type { ObserverHost } from "@ghrah/observer-web/host";
import { scopedStorageKey, userScopeId } from "../src/user-scope.ts";

function fakeHost(enabled: boolean, userId: string | null): ObserverHost {
  return {
    connection: {
      url: "/observer/events",
      subscribe: () => () => {},
      connect: () => {},
      disconnect: () => {},
    },
    request: async () => ({}),
    upload: async () => ({}),
    session: {
      enabled,
      user: userId ? {
        user_id: userId,
        username: "alice",
        display_name: "爱丽丝",
        is_admin: true,
        preferences: {},
      } : null,
      subscribe: () => () => {},
      lookupUser: async () => null,
    },
  };
}

test("未开启登录时保持原始存储键，开启后按用户隔离存储键", () => {
  assert.equal(userScopeId(undefined), null);
  assert.equal(userScopeId(fakeHost(false, "1".repeat(32))), null);
  assert.equal(userScopeId(fakeHost(true, null)), null);
  assert.equal(userScopeId(fakeHost(true, "a".repeat(32))), "a".repeat(32));

  assert.equal(scopedStorageKey("ghrah.subject.workspace.v1", null), "ghrah.subject.workspace.v1");
  assert.equal(
    scopedStorageKey("ghrah.subject.workspace.v1", "a".repeat(32)),
    `ghrah.subject.workspace.v1:u:${"a".repeat(32)}`,
  );
  assert.notEqual(
    scopedStorageKey("ghrah.subject.workspace.v1", "a".repeat(32)),
    scopedStorageKey("ghrah.subject.workspace.v1", "b".repeat(32)),
  );
});
