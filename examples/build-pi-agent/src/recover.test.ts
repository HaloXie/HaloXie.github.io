import assert from "node:assert/strict";
import { appendFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { createExecutor } from "./execute.ts";
import { call, reply } from "./faux.ts";
import { resultOf } from "./loop.ts";
import { recover, ToolLog } from "./recover.ts";
import type { Message, Tool } from "./types.ts";

const dir = mkdtempSync(join(tmpdir(), "mini-pi-recover-"));
after(() => rmSync(dir, { recursive: true }));
let ran: string[] = [];
const tool = (name: string): Tool => ({
  name,
  description: "",
  parameters: { type: "object" },
  execute: async () => (ran.push(name), { content: `${name} 重新跑的` }),
});
const tools = [tool("read"), tool("pay")];
const executeTools = createExecutor();
let n = 0;
const setup = (...names: string[]) => {
  ran = [];
  const calls = names.map((name) => call(name));
  const log = new ToolLog(join(dir, `${++n}.jsonl`));
  return { calls, log, messages: [{ role: "user", content: "x" }, reply(...calls)] as Message[] };
};
const reopen = (log: ToolLog) => ({ tools: tools.map(new ToolLog(log.file).watch), log: new ToolLog(log.file), executeTools });

test("没开始的直接跑，做完的用记录，做到一半的只重跑安全的", async () => {
  const { calls, log, messages } = setup("pay", "read", "pay", "read");
  log.write({ started: calls[0]!.id });
  log.write({ finished: resultOf(calls[0]!, "付过了") });
  log.write({ started: calls[1]!.id });
  log.write({ started: calls[2]!.id });
  const results = await recover(messages, reopen(log));
  assert.deepEqual(results.map((r) => r.toolCallId), calls.map((c) => c.id));
  assert.equal(results[0]!.content, "付过了");
  assert.match(results[2]!.content, /不知道做完没有/);
  assert.deepEqual(ran, ["read", "read"]);
});

test("已经进了会话的不再补；没有悬空调用时什么都不做", async () => {
  const { calls, log, messages } = setup("pay", "pay");
  const results = await recover([...messages, resultOf(calls[0]!, "ok")], reopen(log));
  assert.deepEqual(results.map((r) => r.toolCallId), [calls[1]!.id]);
  assert.deepEqual(await recover([{ role: "user", content: "x" }], reopen(log)), []);
  assert.deepEqual(await recover([{ role: "user", content: "x" }, reply("说完了")], reopen(log)), []);
});

test("每次都把进程带走的安全工具，第三次以后不再重跑", async () => {
  const { calls, log, messages } = setup("read");
  for (let i = 0; i < 3; i++) log.write({ started: calls[0]!.id });
  assert.match((await recover(messages, reopen(log)))[0]!.content, /执行了 3 次/);
  assert.deepEqual(ran, []);
});

test("记录只写了半行：当作没有这一条，后面还能接着写", () => {
  const { calls, log } = setup("pay");
  log.write({ started: calls[0]!.id });
  appendFileSync(log.file, '{"finished":{"role":"toolRes');
  const again = new ToolLog(log.file);
  assert.deepEqual([again.starts(calls[0]!.id), again.result(calls[0]!.id)], [1, undefined]);
  again.write({ started: calls[0]!.id });
  assert.equal(new ToolLog(log.file).starts(calls[0]!.id), 2);
});

test("被拦下的调用不算开始；一轮结束后记录清空", async () => {
  const { calls, log } = setup("pay");
  const blocked = createExecutor({ before: () => ({ block: "用户不同意" }) });
  await blocked(calls, tools.map(log.watch), () => {});
  assert.equal(log.starts(calls[0]!.id), 0);
  await executeTools(calls, tools.map(log.watch), log.listen);
  assert.equal(new ToolLog(log.file).result(calls[0]!.id)?.content, "pay 重新跑的");
  await log.listen({ type: "turn_end", message: reply("x"), toolResults: [] });
  assert.equal(readFileSync(log.file, "utf8"), "");
});
