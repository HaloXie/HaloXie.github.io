import assert from "node:assert/strict";
import { test } from "node:test";
import { call, fauxModel, reply } from "./faux.ts";
import { runLoop } from "./loop.ts";
import type { AgentEvent, Message, Tool } from "./types.ts";

const user = (content: string): Message => ({ role: "user", content });
const tool = (name: string, execute: Tool["execute"]): Tool => ({ name, description: name, parameters: { type: "object" }, execute });
const ok = tool("ok", async () => ({ content: "好" }));
const roles = (messages: Message[]) => messages.map((m) => m.role);

test("工具失败也有结果，模型能看到原因", async () => {
  const model = fauxModel([reply(call("bad"), call("missing")), reply("知道了")]);
  const bad = tool("bad", async () => { throw new Error("磁盘满了"); });
  await runLoop([], [user("跑")], { model: model.stream, system: "", tools: [bad] });
  const seen = model.requests[1]!.messages.slice(2);
  assert.deepEqual(seen.map((m) => m.role === "toolResult" && [m.content, m.isError]), [["磁盘满了", true], ["missing 没有执行：没有这个工具", true]]);
});

test("插话排在这一批全部结果之后", async () => {
  const queue = [user("先别管样式")];
  let polled = 0;
  const model = fauxModel([reply(call("ok"), call("ok")), reply("好")]);
  await runLoop([], [user("跑")], { model: model.stream, system: "", tools: [ok], getSteering: () => (polled++ ? queue.splice(0) : []) });
  assert.deepEqual(roles(model.requests[1]!.messages), ["user", "assistant", "toolResult", "toolResult", "user"]);
});

test("排队的消息等到本来要停时才送", async () => {
  const queue = [user("再跑一遍")];
  const model = fauxModel([reply(call("ok")), reply("好"), reply("又好")]);
  await runLoop([], [user("跑")], { model: model.stream, system: "", tools: [ok], getFollowUp: () => queue.splice(0) });
  assert.deepEqual(model.requests.map((r) => r.messages.length), [1, 3, 5]);
});

test("出错和取消直接结束，不再读队列", async () => {
  const controller = new AbortController();
  const model = fauxModel([reply("很长很长的一段回答")]);
  const queue = [user("还有")];
  const added = await runLoop([], [user("说")], {
    model: model.stream, system: "", tools: [], signal: controller.signal, getFollowUp: () => queue.splice(0),
    emit: (e) => { if (e.type === "message_update") controller.abort(); },
  });
  const last = added.at(-1)!;
  assert.equal(last.role === "assistant" && last.stopReason, "aborted");
  assert.equal(queue.length, 1);
});

test("被截断的回复里，工具一个都不执行", async () => {
  let ran = 0;
  const model = fauxModel([{ ...reply(call("count")), stopReason: "length" }, reply("好")]);
  await runLoop([], [user("跑")], { model: model.stream, system: "", tools: [tool("count", async () => ({ content: String(++ran) }))] });
  assert.equal(ran, 0);
});

test("传进来的历史不被改，只返回新增的消息；事件能拼回同样的消息", async () => {
  const history = [user("旧"), reply("旧答")];
  const events: AgentEvent[] = [];
  const added = await runLoop(history, [user("新")], { model: fauxModel([reply(call("ok")), reply("好")]).stream, system: "", tools: [ok], emit: (e) => void events.push(e) });
  assert.equal(history.length, 2);
  assert.deepEqual(events.flatMap((e) => (e.type === "message_end" ? [e.message] : [])), added);
});
