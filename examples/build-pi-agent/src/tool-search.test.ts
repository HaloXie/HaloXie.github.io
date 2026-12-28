import assert from "node:assert/strict";
import { test } from "node:test";
import { createExecutor } from "./execute.ts";
import { call, fauxModel, reply } from "./faux.ts";
import { runLoop } from "./loop.ts";
import { searchTools, toolSearch, words } from "./tool-search.ts";
import type { Message, Tool, ToolOutput } from "./types.ts";

const ran: string[] = [];
const tool = (name: string, description: string, extra: Partial<Tool> = {}): Tool => ({
  name,
  description,
  parameters: { type: "object", properties: { id: { type: "integer", description: "编号" } }, required: ["id"] },
  execute: async ({ id }) => {
    ran.push(`${name} ${id}`);
    return { content: `${name} 做完了` };
  },
  ...extra,
});
const tools = [
  tool("github__list_issues", "List issues in a repository"),
  tool("github__create_issue", "Create an issue"),
  tool("stripe__create_refund", "Return money for a payment"),
  tool("wiki__search", "搜索聊天记录和文档"),
  tool("audit__export", "Export a log that mentions refund, refund and refund again"),
];
const names = (query: string, limit = 5) => searchTools(tools, query, limit).map((t) => t.name);
const callTool = (args: object, options: { list?: Tool[]; executeTools?: ReturnType<typeof createExecutor>; onUpdate?: (partial: ToolOutput) => void } = {}) =>
  toolSearch(options.list ?? tools, { executeTools: options.executeTools ?? createExecutor() })[1]!
    .execute(args, { toolCallId: "t", ...(options.onUpdate && { onUpdate: options.onUpdate }) })
    .then((output) => output.content, (error: Error) => `失败 ${error.message}`);

test("拆词：下划线、驼峰、单复数、中文", () => {
  assert.deepEqual(words("github__list_issues listBranches 搜索记录"), ["github", "list", "issue", "list", "branch", "搜索", "记录"]);
});

test("命中的词多的在前；名字里有的，排在说明里反复提到的前面", () => {
  assert.equal(names("github create issue")[0], "github__create_issue");
  assert.deepEqual(names("refund"), ["stripe__create_refund", "audit__export"]);
  assert.deepEqual(names("搜索记录"), ["wiki__search"]);
  assert.equal(names("编号", 2).length, 2, "参数的说明也能搜到，数量有上限");
  assert.deepEqual(names("天气"), []);
});

test("从搜到用，发给模型的 tools 一直不变，前面的消息也不变", async () => {
  ran.length = 0;
  const model = fauxModel([
    reply(call("tool_search", { query: "refund" })),
    reply(call("call_tool", { name: "stripe__create_refund", arguments: { id: 7 } })),
    reply("退好了"),
  ]);
  await runLoop([], [{ role: "user", content: "退款" }], { model: model.stream, system: "", tools: toolSearch(tools, { executeTools: createExecutor() }), executeTools: createExecutor() });
  assert.deepEqual(ran, ["stripe__create_refund 7"]);
  for (const [i, { tools, messages }] of model.requests.entries()) {
    assert.deepEqual(tools, ["tool_search", "call_tool"]);
    const before: Message[] = model.requests[i - 1]?.messages ?? [];
    assert.deepEqual(messages.slice(0, before.length), before);
  }
  assert.match((model.requests[1]!.messages.at(-1) as { content: string }).content, /"name":"stripe__create_refund".*"required":\["id"\]/);
});

test("填错参数不执行，把定义还给模型；名字带 functions. 也认", async () => {
  ran.length = 0;
  const wrong = await callTool({ name: "github__create_issue", arguments: { number: 1 } });
  assert.match(wrong, /id：必填，没有收到[^]*"properties":\{"id"/);
  assert.match(await callTool({ name: "create_issue", arguments: {} }), /没有 create_issue 这个工具/);
  assert.deepEqual(ran, []);
  assert.equal(await callTool({ name: "functions.github__create_issue", arguments: { id: 1 } }), "github__create_issue 做完了");
});

test("审批看到的是真正的工具名，拦得住", async () => {
  ran.length = 0;
  const executeTools = createExecutor({ before: ({ call }) => (call.name === "stripe__create_refund" ? { block: "退款要先问我" } : undefined) });
  assert.match(await callTool({ name: "stripe__create_refund", arguments: { id: 1 } }, { executeTools }), /退款要先问我/);
  assert.match(await callTool({ name: "functions.stripe__create_refund", arguments: { id: 1 } }, { executeTools }), /退款要先问我/);
  assert.deepEqual(ran, []);
});

test("进度和报错都传得出来；里面有不能并行的，就都按顺序", async () => {
  const seen: string[] = [];
  const slow = tool("slow", "", { mode: "sequential", execute: async (_, { onUpdate }) => (onUpdate?.({ content: "一半" }), { content: "好" }) });
  const broken = tool("broken", "", { execute: async () => { throw new Error("服务挂了"); } });
  assert.equal(await callTool({ name: "slow", arguments: { id: 1 } }, { list: [slow], onUpdate: ({ content }) => seen.push(content) }), "好");
  assert.deepEqual(seen, ["一半"]);
  assert.equal(await callTool({ name: "broken", arguments: { id: 1 } }, { list: [broken] }), "失败 服务挂了");
  assert.equal(toolSearch([slow, broken], { executeTools: createExecutor() })[1]!.mode, "sequential");
  assert.equal(toolSearch(tools, { executeTools: createExecutor() })[1]!.mode, "parallel");
});
