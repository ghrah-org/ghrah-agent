import assert from "node:assert/strict";
import test from "node:test";
import { matchTurnIds } from "../../src/room/room-history-search.ts";

test("消息历史定位按大小写不敏感匹配用户输入、文本块、助手名与回复", () => {
  const turns = [
    { turn_id: "t1", agent_name: "架构助手", text: "检查 Alpha 接口", reply: { text: "已完成核对" } },
    { turn_id: "t2", agent_name: "工艺助手", text: "", blocks: [{ type: "text", text: "图纸尺寸 20mm" }], reply: null },
    { turn_id: "t3", agent_name: "架构助手", text: "普通提问", reply: { text: "返回 beta 结果" } },
  ];
  assert.deepEqual(matchTurnIds(turns, "   "), []);
  assert.deepEqual(matchTurnIds(turns, "alpha"), ["t1"]);
  assert.deepEqual(matchTurnIds(turns, "20MM"), ["t2"]);
  assert.deepEqual(matchTurnIds(turns, "架构助手"), ["t1", "t3"]);
  assert.deepEqual(matchTurnIds(turns, "BETA"), ["t3"]);
});
