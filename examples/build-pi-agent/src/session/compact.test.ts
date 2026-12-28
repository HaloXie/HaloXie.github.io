import assert from "node:assert/strict";
import fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { call, fauxModel, reply } from "../faux.ts";
import type { Message, ToolCall } from "../types.ts";
import { switchBranch } from "./branch.ts";
import { compact, estimateTokens, findCut, shouldCompact } from "./compact.ts";
import { Session } from "./store.ts";

const dir = fs.mkdtempSync(join(tmpdir(), "pi-compact-"));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
let n = 0;
const user = (content: string): Message => ({ role: "user", content });
const result = (of: ToolCall, content: string, isError = false): Message => ({ role: "toolResult", toolCallId: of.id, toolName: of.name, content, isError });
const step = (path: string, size = 400): Message[] => {
  const edit = call("edit", { path });
  return [reply(edit), result(edit, "x".repeat(size))];
};
const sessionOf = async (messages: Message[]) => {
  const session = await Session.open(join(dir, `${++n}.jsonl`));
  const ids: string[] = [];
  for (const message of messages) ids.push(await session.append(message));
  return { session, ids };
};
const contents = (session: Session) => session.messages().map((m) => (typeof m.content === "string" ? m.content : "调用"));

test("估算：汉字一个算一个，英文四个算一个；到了留的余量就该压", () => {
  assert.equal(estimateTokens(user("汉字abcd")), 3);
  assert.equal(shouldCompact(84_000, 100_000, 16_000), false);
  assert.equal(shouldCompact(84_001, 100_000, 16_000), true);
});

test("下刀：从不落在工具结果前面，不管预算是多少", () => {
  const messages = [user("改名"), ...step("a"), ...step("b"), ...step("c", 4000)];
  for (let keep = 1; keep < 2000; keep += 7) assert.notEqual(messages[findCut(messages, keep)]?.role, "toolResult");
  // 最后一条结果自己就超了：连同它的调用一起留下
  assert.equal(findCut(messages, 10), 5);
  assert.equal(findCut(messages, 1_000_000), 0);
});

test("切在一轮中间：用户的要求进了摘要；改过的文件压第二次也不漏", async () => {
  const { session } = await sessionOf([user("全部改名，别碰 legacy"), ...step("a"), ...step("b"), ...step("c")]);
  const model = fauxModel([reply("摘要一"), reply("摘要二")]);
  assert.equal(await compact(session, { model: model.stream, keepTokens: 50 }), true);
  assert.match(model.requests[0]!.messages[0]!.content as string, /别碰 legacy/);
  assert.match(contents(session)[0]!, /摘要一[\s\S]*\na\nb\b/);
  assert.equal(session.messages().length, 3);
  for (const message of [...step("d"), ...step("e")]) await session.append(message);
  assert.equal(await compact(session, { model: model.stream, keepTokens: 50 }), true);
  assert.match(contents(session)[0]!, /摘要二[\s\S]*\na\nb\nc\nd\b/);
  // 第二次总结带着第一次的摘要，也带着第一次留下的原文
  const sent = model.requests[1]!.messages[0]!.content as string;
  assert.match(sent, /摘要一/);
  assert.match(sent, /"path":"c"/);
});

test("没东西可压返回 false；摘要没写成就抛错，会话不变", async () => {
  const { session } = await sessionOf([user("hi"), reply("好")]);
  assert.equal(await compact(session, { model: fauxModel([]).stream }), false);
  const long = (await sessionOf([user("改"), ...step("a"), ...step("b")])).session;
  const before = long.entries().length;
  await assert.rejects(compact(long, { model: fauxModel([{ ...reply("写到一半"), stopReason: "length" }]).stream, keepTokens: 10 }), /完整的摘要/);
  assert.equal(long.entries().length, before);
});

test("换分支：选用户消息时还回原话；改过文件就提醒；失败的修改不算", async () => {
  const failed = call("edit", { path: "no.ts" });
  const { session, ids } = await sessionOf([user("看看"), reply("好"), user("改成翻倍"), ...step("retry.ts"), reply(failed), result(failed, "找不到", true)]);
  const { draft, files } = await switchBranch(session, ids[2]!);
  assert.equal(draft, "改成翻倍");
  assert.deepEqual(files, ["retry.ts"]);
  assert.equal(session.messages().length, 3);
  assert.match(contents(session)[2]!, /没有跟着对话回退[\s\S]*retry\.ts/);

  const again = await sessionOf([user("看看"), reply("好"), user("再问一句")]);
  await switchBranch(again.session, again.ids[1]!);
  assert.equal(again.session.entries().length, 3);
  assert.equal(again.session.messages().length, 2);
});

test("总结失败，位置不动", async () => {
  const { session, ids } = await sessionOf([user("a"), reply("b"), user("c")]);
  const leaf = session.leaf;
  await assert.rejects(switchBranch(session, ids[1]!, { model: fauxModel([]).stream }));
  assert.equal(session.leaf, leaf);
});
