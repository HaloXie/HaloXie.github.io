import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { fauxModel, reply } from "../faux.ts";
import type { AssistantMessage, Message, ModelStream, StreamEvent } from "../types.ts";
import { anthropicModel, toAnthropic } from "./anthropic.ts";
import { openaiModel, toOpenAI } from "./openai.ts";
import { parsePartialJson } from "./partial-json.ts";
import { withRetry } from "./retry.ts";

const request = { system: "s", messages: [{ role: "user", content: "hi" }] as Message[], tools: [] };
async function collect(stream: AsyncIterable<StreamEvent>) {
  const events: StreamEvent[] = [];
  for await (const event of stream) events.push(event);
  const last = events.at(-1)!;
  assert.equal(last.type, "done");
  return { events, message: (last as { message: AssistantMessage }).message };
}
/** 起一个本地服务，按给定的几段字节回复 */
async function serve(chunks: (string | Uint8Array)[], run: (baseUrl: string) => Promise<void>, { status = 200, hang = false } = {}) {
  const server = createServer(async (_req, res) => {
    res.writeHead(status, { "content-type": "text/event-stream" });
    for (const chunk of chunks) {
      res.write(chunk);
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    if (!hang) res.end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    await run(`http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`);
  } finally {
    server.closeAllConnections();
    server.close();
  }
}
const sse = (...events: object[]) => events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join("");
const openaiCall = (args: string, first = {}) => ({ choices: [{ delta: { tool_calls: [{ index: 0, ...first, function: { ...(Object.keys(first).length && { name: "write" }), arguments: args } }] } }] });

test("半截 JSON：不抛错，值只增不乱", () => {
  assert.deepEqual(parsePartialJson('{"a":{"b":[1,2'), { a: { b: [1, 2] } });
  assert.deepEqual(parsePartialJson('{"a":"x\\'), { a: "x" });
  assert.deepEqual(parsePartialJson('{"a":"x\\\\'), { a: "x\\" });
  assert.deepEqual(parsePartialJson('{"a":"x\\u4f'), { a: "x" });
  assert.deepEqual(parsePartialJson('{"a":1,"b'), { a: 1 });
  assert.equal(parsePartialJson(""), undefined);
  assert.equal(Object.getPrototypeOf(parsePartialJson('{"__proto__":{"x":1}}')), Object.prototype);
});

test("OpenAI：汉字和行被切断也能拼对，边到边给出参数", async () => {
  const bytes = Buffer.from(sse(openaiCall('{"text":"', { id: "c1" }), openaiCall("你好"), openaiCall('"}'), { choices: [{ delta: {}, finish_reason: "tool_calls" }] }));
  const at = bytes.indexOf(Buffer.from("你")) + 1;
  await serve([bytes.subarray(0, at), bytes.subarray(at)], async (baseUrl) => {
    const { events, message } = await collect(openaiModel({ baseUrl, model: "m" })(request));
    assert.deepEqual(message.content, [{ type: "toolCall", id: "c1", name: "write", arguments: { text: "你好" } }]);
    assert.equal(message.stopReason, "toolUse");
    assert.ok(events.some((e) => e.type === "toolcall_delta" && (e.partial.content[0] as any).arguments.text === "你好"));
  });
});

test("截断：保留 length，留下半截参数给模型看，由循环拒绝执行", async () => {
  await serve([sse(openaiCall('{"text":"abc', { id: "c1" }), { choices: [{ delta: {}, finish_reason: "length" }] })], async (baseUrl) => {
    const { message } = await collect(openaiModel({ baseUrl, model: "m" })(request));
    assert.equal(message.stopReason, "length");
    assert.deepEqual(message.content, [{ type: "toolCall", id: "c1", name: "write", arguments: { text: "abc" } }]);
  });
});

test("出错都以 done 收尾：没有结束标记、HTTP 错误、连不上、坏 JSON", async () => {
  await serve([sse({ choices: [{ delta: { content: "半句" } }] })], async (baseUrl) => {
    const { message } = await collect(openaiModel({ baseUrl, model: "m" })(request));
    assert.equal(message.stopReason, "error");
    assert.match(message.errorMessage!, /没有收到结束标记/);
  });
  await serve(["busy"], async (baseUrl) => assert.match((await collect(openaiModel({ baseUrl, model: "m" })(request))).message.errorMessage!, /^HTTP 503: busy/), { status: 503 });
  assert.match((await collect(openaiModel({ baseUrl: "http://127.0.0.1:1/v1", model: "m" })(request))).message.errorMessage!, /fetch failed/);
  await serve([sse(openaiCall("{oops}", { id: "c1" }), { choices: [{ delta: {}, finish_reason: "tool_calls" }] })], async (baseUrl) => {
    const { message } = await collect(openaiModel({ baseUrl, model: "m" })(request));
    assert.equal(message.stopReason, "error");
    assert.match(message.errorMessage!, /不是合法 JSON/);
    assert.deepEqual((message.content[0] as any).arguments, {});
  });
});

test("取消：保留已经收到的字", async () => {
  await serve([sse({ choices: [{ delta: { content: "半句" } }] })], async (baseUrl) => {
    const controller = new AbortController();
    const events: StreamEvent[] = [];
    for await (const event of openaiModel({ baseUrl, model: "m" })(request, controller.signal)) {
      events.push(event);
      if (event.type === "text_delta") controller.abort();
    }
    const last = events.at(-1) as { message: AssistantMessage };
    assert.equal(last.message.stopReason, "aborted");
    assert.deepEqual(last.message.content, [{ type: "text", text: "半句" }]);
  }, { hang: true });
});

test("Anthropic：文字、工具、用量、停止原因", async () => {
  const body = sse(
    { type: "message_start", message: { usage: { input_tokens: 7 } } },
    { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
    { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "好" } },
    { type: "content_block_start", index: 1, content_block: { type: "tool_use", id: "t1", name: "read", input: {} } },
    { type: "content_block_delta", index: 1, delta: { type: "input_json_delta", partial_json: '{"path":' } },
    { type: "content_block_delta", index: 1, delta: { type: "input_json_delta", partial_json: '"a"}' } },
    { type: "message_delta", delta: { stop_reason: "tool_use" }, usage: { output_tokens: 9 } },
    { type: "message_stop" },
  );
  await serve([body], async (baseUrl) => {
    const { message } = await collect(anthropicModel({ baseUrl, model: "m" })(request));
    assert.deepEqual(message, {
      role: "assistant",
      content: [{ type: "text", text: "好" }, { type: "toolCall", id: "t1", name: "read", arguments: { path: "a" } }],
      stopReason: "toolUse",
      usage: { input: 7, output: 9 },
    });
  });
});

const call = (id: string) => ({ type: "toolCall" as const, id, name: "read", arguments: {} });
const result = (id: string): Message => ({ role: "toolResult", toolCallId: id, toolName: "read", content: id, isError: false });

test("发出前整理：去掉没说完的回复和它的结果，补上缺的结果", () => {
  const history: Message[] = [
    { role: "assistant", content: [call("a"), call("b")], stopReason: "toolUse" },
    result("a"),
    { role: "assistant", content: [call("c")], stopReason: "aborted" },
    result("c"),
    { role: "user", content: "继续" },
  ];
  assert.deepEqual(toOpenAI("", history).map((m: any) => [m.role, m.tool_call_id ?? ""]), [["assistant", ""], ["tool", "a"], ["tool", "b"], ["user", ""]]);
  const anthropic = toAnthropic(history) as any[];
  assert.deepEqual(anthropic.map((m) => m.role), ["assistant", "user", "user"]);
  assert.deepEqual(anthropic[1].content.map((b: any) => b.is_error), [false, true]);
});

test("Anthropic：长 id 改写后仍然对得上，也不会撞", () => {
  const [a, b] = [`call_${"x".repeat(70)}|1`, `call_${"x".repeat(70)}|2`];
  const [reply, results] = toAnthropic([{ role: "assistant", content: [call(a), call(b)], stopReason: "toolUse" }, result(a), result(b)]) as any[];
  const ids = reply.content.map((block: any) => block.id);
  assert.equal(new Set(ids).size, 2);
  assert.ok(ids.every((id: string) => /^[\w-]{1,64}$/.test(id)));
  assert.deepEqual(results.content.map((block: any) => block.tool_use_id), ids);
});

test("重试：没吐内容才重试；额度用完不重试；等待时可以取消", async () => {
  const failed = (errorMessage: string, ...content: string[]): AssistantMessage => ({ ...reply(...content), stopReason: "error", errorMessage });
  const tries = async (...script: AssistantMessage[]) => {
    const faux = fauxModel(script);
    const { events, message } = await collect(withRetry(faux.stream, { baseMs: 1 })(request));
    assert.equal(events.filter((e) => e.type === "start").length, 1);
    return [faux.requests.length, message.stopReason];
  };
  assert.deepEqual(await tries(failed("HTTP 503: busy"), reply("好")), [2, "stop"]);
  assert.deepEqual(await tries(failed("HTTP 503: busy", "半句"), reply("好")), [1, "error"]);
  assert.deepEqual(await tries(failed("HTTP 429: insufficient_quota"), reply("好")), [1, "error"]);
  assert.deepEqual(await tries(failed("HTTP 400: bad"), reply("好")), [1, "error"]);

  const down: ModelStream = async function* () {
    yield { type: "done", message: failed("HTTP 503: busy") };
  };
  const { message } = await collect(withRetry(down, { baseMs: 60_000 })(request, AbortSignal.timeout(20)));
  assert.equal(message.stopReason, "aborted");
});
