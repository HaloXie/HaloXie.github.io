import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fauxAssistantMessage, fauxToolCall, type Message } from "@earendil-works/pi-ai";
import { safeCut, Session } from "./session.ts";

const user = (content: string): Message => ({ role: "user", content, timestamp: 0 });
const result = (id: string): Message => ({ role: "toolResult", toolCallId: id, toolName: "read_doc", content: [{ type: "text", text: "…" }], isError: false, timestamp: 0 });
const history: Message[] = [
  user("第一个问题"),
  fauxAssistantMessage(fauxToolCall("read_doc", { id: "a" }, { id: "call-1" }), { stopReason: "toolUse" }),
  result("call-1"),
  fauxAssistantMessage("第一个回答"),
  user("第二个问题"),
  fauxAssistantMessage(fauxToolCall("read_doc", { id: "b" }, { id: "call-2" }), { stopReason: "toolUse" }),
  result("call-2"),
  fauxAssistantMessage("第二个回答"),
];
const file = () => join(mkdtempSync(join(tmpdir(), "session-")), "s.jsonl");

test("切点落在用户消息前，不拆开工具调用和结果", () => {
  assert.equal(safeCut(history, 2), 4);
  assert.equal(safeCut(history, 5), 0);
});

test("压缩后原始消息还在，重新打开文件得到同样的视图", async () => {
  const session = new Session(file());
  for (const message of history) session.add(message);
  assert.equal(await session.compact(2, async (old) => `总结了 ${old.length} 条`), true);
  assert.equal(session.messages.length, 8);
  assert.equal(session.view().length, 5);
  assert.deepEqual(new Session(session.path).view(), JSON.parse(JSON.stringify(session.view())));
});

test("总结失败时会话不变", async () => {
  const session = new Session(file());
  for (const message of history) session.add(message);
  await assert.rejects(session.compact(2, async () => { throw new Error("model down"); }));
  assert.equal(session.view().length, 8);
});
