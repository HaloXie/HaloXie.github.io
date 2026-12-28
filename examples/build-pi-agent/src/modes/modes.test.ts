import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { Agent } from "../agent.ts";
import { call, fauxModel, reply, type FauxStep } from "../faux.ts";
import type { Tool } from "../types.ts";
import { VirtualTerminal } from "../ui/vt.ts";
import { interactive } from "./interactive.ts";
import { jsonMode } from "./json.ts";
import { readLines, type Output } from "./jsonl.ts";
import { printMode } from "./print.ts";
import { rpcMode } from "./rpc.ts";

const agentWith = (steps: FauxStep[], delay = 0) => new Agent({ model: fauxModel(steps, { delay }).stream, system: "", tools: [] });
function memory() {
  let text = "";
  const output: Output = { text: async (t) => void (text += t), line: async (v) => void (text += `${JSON.stringify(v)}\n`) };
  return { output, text: () => text, records: () => text.trim().split("\n").map((line) => JSON.parse(line)) };
}

test("打印模式只写最后的回答，截断时退出码为 1", async () => {
  const out = memory();
  assert.equal(await printMode(agentWith([reply("好")]), "问", out.output), 0);
  assert.equal(out.text(), "好\n");
  assert.equal(await printMode(agentWith([{ ...reply("半"), stopReason: "length" }]), "问", out.output), 1);
});

test("JSON 事件流只带增量，拼起来等于最终消息", async () => {
  const out = memory();
  await jsonMode(agentWith([reply("先看看文件再说", call("list"))]), "问", out.output);
  const updates = out.records().filter((r) => r.type === "message_update");
  assert.ok(updates.every((r) => !("message" in r) && !("partial" in r.event)));
  assert.equal(updates.filter((r) => r.event.type === "text_delta").map((r) => r.event.delta).join(""), "先看看文件再说");
  assert.equal(updates.find((r) => r.event.type === "toolcall_start").event.name, "list");
  assert.equal(out.records().at(-1).type, "agent_settled");
});

test("readLines 不按 U+2028 切，拼得回半行和半个汉字", async () => {
  const text = `{"a":"一\u2028二"}\n{"b":1}\n末尾没有换行`;
  const bytes = Array.from(Buffer.from(text), (byte) => Buffer.from([byte]));
  const lines: string[] = [];
  for await (const line of readLines(PassThrough.from(bytes))) lines.push(line);
  assert.deepEqual(lines, text.split("\n"));
});

test("RPC：回应按 id 对应；取消把没送出去的话还回来；关掉输入就停", async () => {
  const input = new PassThrough();
  const out = memory();
  const agent = agentWith([reply("很长很长很长很长很长很长的回答")], 5);
  const done = rpcMode(agent, input, out.output);
  const send = (value: object) => input.write(`${JSON.stringify(value)}\n`);
  send({ id: "1", type: "prompt", message: "开始" });
  send({ id: "2", type: "steer", message: "插话" });
  send({ id: "3", type: "steer" });
  await sleep(12);
  send({ id: "4", type: "abort" });
  await sleep(20);
  input.end("不是 JSON\n");
  assert.equal(await done, 0);
  const byId = Object.fromEntries(out.records().filter((r) => r.type === "response").map((r) => [r.id ?? "无", r]));
  assert.equal(byId["1"].success, true);
  assert.match(byId["3"].error, /需要 message/);
  assert.deepEqual(byId["4"].data, { returned: ["插话"] });
  assert.equal(byId["无"].command, "parse");
  assert.equal(agent.running, false);
});

test("界面：边跑边打字；Esc 取消并把话还给输入框；退出时恢复终端", async () => {
  const input = new PassThrough();
  const vt = new VirtualTerminal(30, 10);
  const agent = agentWith([reply("很长很长很长很长很长很长很长很长的回答"), reply("好")], 5);
  const done = interactive(agent, { input, output: vt });
  input.write("开始\r");
  await sleep(10);
  input.write("插一句\r还没打");
  await sleep(5);
  assert.ok(vt.screen.includes("插话：插一句"));
  input.write("\x1b");
  await sleep(40);
  assert.ok(vt.screen.includes("> 插一句") && vt.screen.includes("  还没打"));
  assert.deepEqual(agent.messages.filter((m) => m.role === "user").map((m) => m.content), ["开始"]);
  input.end();
  await done;
});

test("界面：执行中的工具只显示参数开头，写再长的文件也不会整屏重画", async () => {
  const input = new PassThrough();
  const vt = new VirtualTerminal(60, 10);
  const frames: string[] = [];
  const output = { columns: 60, rows: 10, write: (data: string) => (frames.push(data), vt.write(data)) };
  const write: Tool = { name: "write", description: "", parameters: { type: "object" }, execute: async () => (await sleep(30), { content: "ok" }) };
  const agent = new Agent({ model: fauxModel([reply(call("write", { content: "一行\n".repeat(500) })), reply("好")]).stream, system: "", tools: [write] });
  const done = interactive(agent, { input, output });
  input.write("开始\r");
  await sleep(100);
  input.end();
  await done;
  assert.ok(vt.screen.some((line) => line.startsWith("✓ write")));
  assert.equal(frames.filter((data) => data.includes("\x1b[2J")).length, 0);
});

test("界面：画面出错时也恢复终端，再把错误交出去", async () => {
  const input = Object.assign(new PassThrough(), { raw: [] as boolean[], setRawMode: (on: boolean) => void input.raw.push(on) });
  const agent = agentWith([]);
  // 终端只有 1 列，放不下占 2 列的汉字
  const done = interactive(agent, { input, output: new VirtualTerminal(1, 5) });
  input.write("你");
  await assert.rejects(done, /终端只有 1 列/);
  assert.deepEqual(input.raw, [true, false]);
});
