import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { createExecutor } from "./execute.ts";
import { call, fauxModel, reply } from "./faux.ts";
import { runLoop } from "./loop.ts";
import type { AgentEvent, JsonSchema, Tool, ToolContext } from "./types.ts";
import { validate } from "./validate.ts";

const schema: JsonSchema = {
  type: "object",
  properties: { path: { type: "string" }, limit: { type: "integer" }, mode: { type: "string", enum: ["a", "b"] }, edits: { type: "array", items: { type: "object", properties: { oldText: { type: "string" } }, required: ["oldText"] } } },
  required: ["path"],
};
const tool = (name: string, execute: (args: any, context: ToolContext) => unknown, extra: Partial<Tool> = {}): Tool => ({
  name,
  description: name,
  parameters: { type: "object" },
  execute: async (args, context) => ({ content: String((await execute(args, context)) ?? "ok") }),
  ...extra,
});
function recorder() {
  const events: AgentEvent[] = [];
  return { events, emit: (event: AgentEvent) => void events.push(event), names: () => events.map((e) => ("toolName" in e ? `${e.type}:${e.toolName}` : e.type)) };
}

test("校验：指出位置、要求和收到的值", () => {
  assert.deepEqual(validate(schema, { path: "a", limit: 1, mode: "a", edits: [{ oldText: "" }], extra: 1 }), []);
  assert.deepEqual(validate(schema, { limit: 1.5, mode: "c", edits: [{ oldText: 1 }, {}] }), [
    "path：必填，没有收到",
    "limit：需要 integer，收到 1.5",
    'mode：只能是 "a"、"b"，收到 "c"',
    "edits[0].oldText：需要 string，收到 1",
    "edits[1].oldText：必填，没有收到",
  ]);
  assert.deepEqual(validate(schema, null), ["参数：需要 object，收到 null"]);
});

test("钩子：校验不过就不问；能拦、能改参数，历史不变；抛错按拦下处理", async () => {
  const ran: unknown[] = [];
  const asked: string[] = [];
  const tools = [tool("write", (args) => void ran.push(args), { parameters: schema })];
  const execute = createExecutor({
    before: ({ args }) => {
      asked.push(String(args.path));
      if (args.path === "secret") return { block: "不许碰 secret" };
      if (args.path === "boom") throw new Error("规则文件读不到");
      args.path = `safe/${args.path}`;
    },
    after: ({ result }) => ({ content: `${result.content}!` }),
  });
  const calls = [call("write", {}), call("write", { path: "secret" }), call("write", { path: "boom" }), call("write", { path: "a" }), call("nope")];
  const { results } = await execute(calls, tools, () => {});
  assert.deepEqual(asked, ["secret", "boom", "a"]);
  assert.deepEqual(ran, [{ path: "safe/a" }]);
  assert.deepEqual(calls[3]!.arguments, { path: "a" });
  assert.deepEqual(results.map((r) => r.isError), [true, true, true, false, true]);
  assert.equal(results[3]!.content, "ok!");
  assert.match(results[4]!.content, /可用的有：write/);
});

test("after 抛错：说明工具已经执行过", async () => {
  const execute = createExecutor({ after: () => { throw new Error("磁盘满了"); } });
  const { results } = await execute([call("write")], [tool("write", () => "ok")], () => {});
  assert.equal(results[0]!.isError, true);
  assert.match(results[0]!.content, /已经执行过.*磁盘满了/);
});

test("并行：结束事件按完成顺序，结果按发起顺序；有一个 sequential 就整批排队", async () => {
  const slow = tool("slow", () => sleep(30));
  const fast = tool("fast", () => sleep(5));
  const execute = createExecutor();
  const calls = [call("slow"), call("fast")];
  const parallel = recorder();
  const { results } = await execute(calls, [slow, fast], parallel.emit);
  assert.deepEqual(parallel.names(), ["tool_start:slow", "tool_start:fast", "tool_end:fast", "tool_end:slow"]);
  assert.deepEqual(results.map((r) => r.toolName), ["slow", "fast"]);
  const queued = recorder();
  await execute(calls, [slow, { ...fast, mode: "sequential" }], queued.emit);
  assert.deepEqual(queued.names(), ["tool_start:slow", "tool_end:slow", "tool_start:fast", "tool_end:fast"]);
});

test("取消：每个调用都有结果，没开始的不再执行", async () => {
  for (const mode of ["parallel", "sequential"] as const) {
    const controller = new AbortController();
    const ran: string[] = [];
    const tools = ["a", "b"].map((name) => tool(name, (_args, { signal }) => (ran.push(name), sleep(1000, undefined, { signal })), { mode }));
    setTimeout(() => controller.abort(), 10);
    const { results, terminate } = await createExecutor()([call("a"), call("b")], tools, () => {}, controller.signal);
    assert.equal(terminate, false);
    assert.deepEqual(ran, mode === "parallel" ? ["a", "b"] : ["a"]);
    assert.match(results[0]!.content, /执行到一半/);
    assert.match(results[1]!.content, mode === "parallel" ? /执行到一半/ : /没有执行/);
  }
});

test("进度：等监听者处理完再报结束，迟到的不算", async () => {
  let late: (() => void) | undefined;
  const events: string[] = [];
  const working = tool("bash", async (_args, { onUpdate }) => {
    onUpdate?.({ content: "1/2" });
    late = () => onUpdate?.({ content: "迟到" });
  });
  await createExecutor()([call("bash")], [working], async (event) => {
    if (event.type === "tool_update") await sleep(10);
    events.push(event.type);
  });
  late!();
  await sleep(15);
  assert.deepEqual(events, ["tool_start", "tool_update", "tool_end"]);
});

test("terminate：全批都同意才停；能直接接进循环", async () => {
  const done: Tool = { ...tool("done", () => ""), execute: async () => ({ content: "交卷", terminate: true }) };
  const execute = createExecutor();
  assert.equal((await execute([call("done"), call("done")], [done], () => {})).terminate, true);
  assert.equal((await execute([call("done"), call("nope")], [done], () => {})).terminate, false);
  const model = fauxModel([reply(call("done"))]);
  await runLoop([], [{ role: "user", content: "交" }], { model: model.stream, system: "", tools: [done], executeTools: execute });
  assert.equal(model.requests.length, 1);
});
