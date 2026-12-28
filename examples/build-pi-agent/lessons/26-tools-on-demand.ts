// 第 26 课：两百多个工具，每次请求都全带上要花多少；用到再加载，怎样加载才不毁掉提示词缓存。
//   node lessons/26-tools-on-demand.ts                          不需要模型：搜索的好坏、真 Pi 对几家接口各发什么
//   PI_DIR=… node lessons/26-tools-on-demand.ts                 加上真 Pi 的搜索。PI_DIR 是用 pnpm 装了 pi-coding-agent 的目录
//   LLM_BASE_URL=… LLM_API_KEY=… LLM_MODELS=a,b node lessons/26-tools-on-demand.ts 三四    只跑其中几节
// 五和六量缓存，要求接口如实返回 cached_tokens，而且请求总是落到同一个账号。
import { AsyncLocalStorage } from "node:async_hooks";
import { execFile } from "node:child_process";
import { realpathSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { realPi } from "../src/evals/run.ts";
import { createExecutor } from "../src/execute.ts";
import { runLoop, textOf, toolCallsOf } from "../src/loop.ts";
import { openaiModel } from "../src/model/openai.ts";
import { searchTools, toolSearch } from "../src/tool-search.ts";
import type { Message, Tool } from "../src/types.ts";
import { catalog, tasks, type Recorded, type Task } from "./26-catalog.ts";

const { LLM_BASE_URL, LLM_API_KEY, LLM_MODELS, PI_DIR } = process.env;
const only = process.argv[2] ?? "一二";
const executeTools = createExecutor();
const all = catalog();
const short = (model: string) => model.split("/").at(-1)!;
const median = (values: number[]) => values.sort((a, b) => a - b)[Math.floor(values.length / 2)]!;
const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
const random = () => Math.random().toString(36).slice(2, 10);

/** 任务用得到的都在，再按目录顺序补到 count 个 */
function some(count: number, from = all): Tool[] {
  const needed = new Set(tasks.map((task) => task.tool));
  const extra = from.filter((tool) => !needed.has(tool.name)).slice(0, count - needed.size);
  return from.filter((tool) => needed.has(tool.name) || extra.includes(tool));
}

if (only.includes("一")) {
  console.log(`一、${all.length} 个工具里搜，前 5 个里有没有要找的`);
  /** 每个任务一条英文、一条中文。中文那条是照着用户的话摘的关键词 */
  const queries: [string, string][] = [
    ["github update issue", "关闭 issue"], ["github create release", "发布版本"], ["gitlab pipeline failed", "失败的流水线"], ["gitlab create merge request", "合并请求"],
    ["jira create comment", "留言"], ["jira log time", "记录工时"], ["slack send message", "频道发消息"], ["slack archive channel", "归档频道"], ["notion get page", "打开文档"],
    ["sentry resolve issue", "报错标成已解决"], ["grafana mute alerts", "屏蔽告警"], ["on call schedule", "值班安排"], ["stripe refund payment", "退款"], ["stripe pause subscription", "暂停订阅"],
    ["calendar create event", "约会议"], ["calendar vacation auto decline", "休假自动拒绝"], ["drive share file read only", "共享文件"], ["hubspot log call", "通话记录"], ["hubspot update deal won", "成交"], ["kubernetes scale deployment", "扩容"],
  ];
  const ways: Record<string, (query: string) => string[]> = {
    "mini-pi": (query) => searchTools(all, query, 5).map((tool) => tool.name),
  };
  if (PI_DIR) {
    const pi = realpathSync(join(PI_DIR, "node_modules/@earendil-works/pi-coding-agent"));
    const { searchCatalog } = await import(join(pi, "../pi-codemode/dist/discovery.js"));
    const listed = all.map(({ name, description, parameters }) => ({ name, description, inputSchema: parameters }));
    ways["真 Pi 1.12.0"] = (query) => searchCatalog({ tools: listed, namespaces: [] }, query, 5).map((tool: { name: string }) => tool.name);
  }
  for (const [way, find] of Object.entries(ways)) {
    const missed = [0, 1].map((language) => tasks.flatMap(({ tool }, i) => (find(queries[i]![language]!).includes(tool) ? [] : [queries[i]![language]!])));
    console.log(`  ${way}：英文关键词 ${tasks.length - missed[0]!.length}/${tasks.length}，中文关键词 ${tasks.length - missed[1]!.length}/${tasks.length}`);
    if (missed[0]!.length < 10) console.log(`    英文没找到：${missed[0]!.join("；")}`);
  }
}

if (only.includes("二")) {
  console.log("\n二、对话开始时只有 read，中间加了 create_issue。真 Pi 发出去的请求里，它们各在哪里");
  const { builtinModels } = await import("@earendil-works/pi-ai/providers/all");
  const { normalizeContext } = await import("@earendil-works/pi-ai");
  const spec = (name: string) => ({ name, description: name, parameters: { type: "object", properties: {} } }) as any;
  const context = normalizeContext({
    messages: [
      { role: "system", content: "你是助手", toolsAdded: [spec("read")], timestamp: 0 },
      { role: "user", content: "先看看代码", timestamp: 1 },
      { role: "system", content: "", toolsAdded: [spec("create_issue")], timestamp: 2 },
      { role: "user", content: "提一个 issue", timestamp: 3 },
    ],
  });
  const known = builtinModels();
  for (const [provider, id] of [["anthropic", "claude-haiku-5-5"], ["openai", "gpt-5.6-luna"], ["openai", "gpt-5.4-mini"], ["moonshotai", "kimi-k3"]] as const) {
    const model = known.getModel(provider, id);
    if (!model) throw new Error(`Pi 的目录里没有 ${provider}/${id}`);
    const { streamSimple } = await import(`@earendil-works/pi-ai/api/${model.api}`);
    let body: any;
    // 看到要发的内容就停下，不真的发
    const stream = streamSimple(model, context, { apiKey: "none", onPayload: (payload: unknown) => { body = payload; throw new Error("只看不发"); } });
    await stream.result();
    console.log(`  ${id}（${model.api}）`);
    console.log(`    tools：${JSON.stringify(body.tools?.map((tool: any) => tool.name ?? tool.function.name) ?? "没有这个字段")}`);
    for (const [at, item] of (body.input ?? body.messages).entries()) {
      const names = JSON.stringify(item).match(/"name":"\w+"/g) ?? [];
      console.log(`    第 ${at + 1} 条 ${item.role ?? ""} ${item.type ?? (Array.isArray(item.content) ? item.content.map((block: any) => block.type).join() : "")} ${names.join()}`.trimEnd());
    }
  }
}

if (!LLM_BASE_URL || !LLM_MODELS) process.exit();
const models = LLM_MODELS.split(",");

// ---- 接口返回的用量里，Usage 类型没有收缓存那一项，从响应里另外抄一份 ----
type Spent = { input: number; cached: number };
/** key 会作为 prompt_cache_key 发出去：同一个 key 的请求尽量去同一台机器，缓存在哪台机器上，只有那台能用 */
type Meter = Spent[] & { key?: string };
const meter = new AsyncLocalStorage<Meter>();
const original = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const spent = meter.getStore();
  if (spent?.key) init = { ...init, body: JSON.stringify({ ...JSON.parse(String(init!.body)), prompt_cache_key: spent.key }) };
  const response = await original(input, init);
  if (spent && response.ok) {
    const body = await response.clone().text();
    const usage = body.split("\n").findLast((line) => line.includes('"prompt_tokens"'));
    if (usage) {
      const { prompt_tokens, prompt_tokens_details } = JSON.parse(usage.replace(/^data:\s*/, "")).usage;
      spent.push({ input: prompt_tokens, cached: prompt_tokens_details?.cached_tokens ?? 0 });
    }
  }
  return response;
};

const SYSTEM = "你是助手，今天是 2026-12-28。用户要办的事用工具去办，信息够了就直接做，不要反问，也不要先查一遍再确认。办完用一句话说结果。";
const modelOf = (model: string) => openaiModel({ baseUrl: LLM_BASE_URL, model, ...(LLM_API_KEY && { apiKey: LLM_API_KEY }) });
const passed = (calls: Recorded[], { tool, has }: Task) => calls.some((call) => call.name === tool && has.every((part) => JSON.stringify(call.args).includes(part)));

type Setup = { name: string; make: (tools: Tool[]) => Tool[] };
const FULL: Setup = { name: "全部带上", make: (tools) => tools };
const CALL: Setup = { name: "搜到后用 call_tool", make: (tools) => toolSearch(tools, { executeTools }) };
/** 不告诉模型该用什么语言搜 */
const SILENT: Setup = {
  name: "搜到后用 call_tool，不提示用英文",
  make: (tools) => toolSearch(tools, { executeTools }).map((tool) => ({ ...tool, description: tool.description.replace("工具的说明大多是英文，用英文关键词，写上服务名、对象和动作，例如 github create issue。", "") })),
};
/** 最直接的改法：搜到什么，就把它加进 tools 列表。循环每次请求都读这个数组，所以下一次就带上了 */
const PUSH: Setup = {
  name: "搜到后加进列表",
  make: (tools) => {
    const search = toolSearch(tools, { executeTools })[0]!;
    const list: Tool[] = [{
      ...search,
      description: search.description.replace("返回工具的名字、说明和参数，再用 call_tool 调用", "查到的工具下一次就能直接调用"),
      execute: async ({ query }) => {
        const found = searchTools(tools, query, 5).filter((tool) => !list.includes(tool));
        list.push(...found);
        return { content: found.length > 0 ? `已加载：${found.map((tool) => tool.name).join("、")}` : "没有找到新的工具" };
      },
    }];
    return list;
  },
};

/** 问一件事，返回做没做对、花了多少 */
async function one(model: string, tools: Tool[], calls: Recorded[], task: Task, history: Message[] = [], system = SYSTEM, key?: string, most = 8) {
  const spent: Meter = Object.assign([], { key });
  let turns = 0;
  const began = performance.now();
  const before = calls.length;
  const added = await meter.run(spent, () => runLoop(history, [{ role: "user", content: task.ask }], { model: modelOf(model), system, tools, executeTools, signal: AbortSignal.timeout(90_000), shouldStop: () => ++turns >= most }));
  const last = added.at(-1)!;
  return {
    added, spent,
    ok: passed(calls.slice(before), task),
    broken: last.role === "assistant" && last.stopReason === "error" ? last.errorMessage : undefined,
    answer: last.role === "assistant" ? textOf(last) : "",
    calls: calls.slice(before),
    failed: added.filter((message) => message.role === "toolResult" && message.isError).map((message) => String(message.content)),
    queries: added.flatMap((m) => (m.role === "assistant" ? toolCallsOf(m) : [])).filter((c) => c.name === "tool_search").map((c) => String(c.arguments.query)),
    seconds: (performance.now() - began) / 1000,
  };
}

if (only.includes("三")) {
  console.log("\n三、只说一句“你好”，每次请求带着多少 token");
  for (const model of models) {
    const row = await Promise.all([0, 20, 60, 120, 240].map(async (count) => {
      const spent: Spent[] = [];
      const added = await meter.run(spent, () => runLoop([], [{ role: "user", content: "你好" }], { model: modelOf(model), system: SYSTEM, tools: count ? some(count) : [], signal: AbortSignal.timeout(60_000) }));
      const [reply] = added.slice(-1);
      return `${count} 个：${spent[0]?.input ?? (reply?.role === "assistant" && reply.errorMessage)}`;
    }));
    const spent: Spent[] = [];
    await meter.run(spent, () => runLoop([], [{ role: "user", content: "你好" }], { model: modelOf(model), system: SYSTEM, tools: CALL.make(all), signal: AbortSignal.timeout(60_000) }));
    console.log(`  ${short(model)}  ${row.join("，")}；只带 tool_search 和 call_tool：${spent[0]?.input}`);
  }
}

if (only.includes("四")) {
  const times = Number(process.argv[3] ?? 1);
  console.log(`\n四、${tasks.length} 件事各办 ${times} 次，每件都是新对话`);
  for (const model of models) {
    // OpenAI 的 Chat Completions 接口最多收 128 个
    const most = /gpt/.test(model) ? 120 : 240;
    console.log(`  ${short(model)}`);
    for (const [count, setup] of [[20, FULL], [most, FULL], [240, CALL], [240, SILENT]] as [number, Setup][]) {
      const results = await pool(4, Array.from({ length: times }, () => tasks).flat().map((task) => async () => {
        const calls: Recorded[] = [];
        return { task, ...(await one(model, setup.make(some(count, catalog((call) => calls.push(call)))), calls, task)) };
      }));
      const ran = results.filter((r) => !r.broken);
      console.log(`    ${count} 个，${setup.name}：办对 ${ran.filter((r) => r.ok).length}/${ran.length}，请求 ${median(ran.map((r) => r.spent.length))} 次，输入 ${median(ran.map((r) => sum(r.spent.map((s) => s.input))))} token，${median(ran.map((r) => r.seconds)).toFixed(1)} 秒${ran.length < results.length ? `；${results.length - ran.length} 次没跑成：${results.find((r) => r.broken)!.broken!.slice(0, 100)}` : ""}`);
      const queries = ran.flatMap((r) => r.queries);
      if (queries.length > 0) console.log(`      搜了 ${queries.length} 次，关键词里有中文的 ${queries.filter((q) => /\p{Script=Han}/u.test(q)).length} 次；第一次搜就搜到的 ${ran.filter((r) => r.queries[0] && searchTools(all, r.queries[0], 5).some((tool) => tool.name === r.task.tool)).length}/${ran.length}；出错的结果 ${sum(ran.map((r) => r.failed.length))} 条`);
      for (const r of ran.filter((r) => !r.ok)) console.log(`      没办对：${r.task.ask.slice(0, 24)}… → ${r.queries.length > 0 ? `搜 ${r.queries.join(" / ")} → ` : ""}${r.calls.map((c) => `${c.name}${JSON.stringify(c.args)}`).join("；").slice(0, 200) || r.answer.slice(0, 60)}`);
      if (process.env.SHOW_ERRORS) for (const r of ran) for (const text of r.failed) console.log(`      错误：${text.slice(0, 200)}`);
    }
  }
}

// ---- 前面有一段旧对话：看了 8 页日志，大约一万 token ----
const page = (n: number) => Array.from({ length: 60 }, (_, i) => `#${n * 100 + i} 订单页加载第 ${i} 屏时报错 code=${(n * 7919 + i * 104729) % 99991}`).join("\n");
const past = (tool: string): Message[] => [
  { role: "user", content: "把订单页的报错翻一遍，一共 8 页" },
  ...Array.from({ length: 8 }, (_, n): Message[] => [
    { role: "assistant", content: [{ type: "toolCall", id: `call_${n}`, name: tool, arguments: { query: `第 ${n + 1} 页` } }], stopReason: "toolUse" },
    { role: "toolResult", toolCallId: `call_${n}`, toolName: tool, content: page(n), isError: false },
  ]).flat(),
  { role: "assistant", content: [{ type: "text", text: "翻完了，都是加载时报错。" }], stopReason: "stop" },
];

if (only.includes("五")) {
  const times = Number(process.argv[3] ?? 3);
  console.log(`\n五、同一个请求先发到命中缓存，再改一处发一遍。每种 ${times} 次，格式是 命中/总数`);
  type Shape = { system: string; tools: Tool[]; messages: Message[] };
  const found = all.filter((tool) => tool.name.startsWith("stripe__") && tool.name.endsWith("_refund")).slice(0, 3);
  const ask = (content: string): Message => ({ role: "user", content });
  const changes: Record<string, (shape: Shape) => Shape> = {
    "什么都不改，只多一句话": (s) => ({ ...s, messages: [...s.messages, ask("继续")] }),
    "3 个工具加在列表末尾": (s) => ({ ...s, tools: [...s.tools, ...found], messages: [...s.messages, ask("继续")] }),
    "3 个工具加在列表开头": (s) => ({ ...s, tools: [...found, ...s.tools], messages: [...s.messages, ask("继续")] }),
    "列表倒过来排": (s) => ({ ...s, tools: [...s.tools].reverse(), messages: [...s.messages, ask("继续")] }),
    "3 个工具的定义写在消息里": (s) => ({ ...s, messages: [...s.messages, ask(JSON.stringify(found))] }),
    "系统提示词开头改一个字": (s) => ({ ...s, system: `好${s.system}`, messages: [...s.messages, ask("继续")] }),
  };
  for (const model of models) {
    for (const count of [10, 100]) {
      console.log(`  ${short(model)}，原来有 ${count} 个工具`);
      await pool(3, Object.entries(changes).map(([name, change]) => async () => {
        const rows: string[] = [];
        for (let i = 0; i < times; i++) {
          // 每一遍都换一个记号，免得命中上一遍留下的缓存
          const tag = random();
          const shape: Shape = { system: `${SYSTEM} ${"回答要简短，不要猜。".repeat(150)}${tag}`, tools: all.slice(0, count).map((tool) => ({ ...tool, description: `${tool.description} ${tag}` })), messages: past(all[0]!.name) };
          const spent: Meter = Object.assign([], { key: tag });
          const send = ({ system, tools, messages }: Shape) => meter.run(spent, async () => {
            for await (const event of modelOf(model)({ system, tools, messages }, AbortSignal.timeout(60_000))) if (event.type === "done" && event.message.stopReason === "error") throw new Error(event.message.errorMessage);
          });
          // 刚写进去的缓存不一定马上读得到，最多热三次
          do await send(shape); while (!spent.at(-1)!.cached && spent.length < 4);
          await send(change(shape));
          rows.push(spent.slice(-2).map(({ input, cached }) => `${cached}/${input}`).join(" → "));
        }
        console.log(`    ${name}：${rows.join("；")}`);
      }));
    }
  }
}

if (only.includes("六")) {
  const times = Number(process.argv[3] ?? 3);
  // 挑六件分属六个服务的事，在同一个对话里一件接一件地办
  const list = ["jira__create_comment", "slack__create_message", "stripe__create_refund", "calendar__create_event", "grafana__create_silence", "drive__create_permission"].map((name) => tasks.find((task) => task.tool === name)!);
  console.log(`\n六、一个对话里接连办 ${list.length} 件事，每件要用不同服务的工具。每种 ${times} 次，数字是中位数`);
  for (const model of models) {
    console.log(`  ${short(model)}`);
    for (const [count, setup] of [[120, FULL], [240, PUSH], [240, CALL]] as [number, Setup][]) {
      const sessions = await pool(3, Array.from({ length: times }, () => async () => {
        const calls: Recorded[] = [];
        const tools = setup.make(some(count, catalog((call) => calls.push(call))));
        const key = random();
        const system = `${SYSTEM} ${"回答要简短，不要猜。".repeat(150)}${key}`;
        const history = past("read_log");
        // 旧对话本来就在缓存里
        for (let i = 0; i < 2; i++) await one(model, tools, calls, { ask: "回一个字：好", tool: "", has: [] }, history, system, key);
        const done = { ok: 0, spent: [] as Spent[], seconds: 0 };
        for (const task of list) {
          const result = await one(model, tools, calls, task, history, system, key);
          if (result.broken) throw new Error(result.broken);
          history.push(...result.added);
          done.ok += Number(result.ok);
          if (!result.ok && process.env.SHOW_ERRORS) console.log(`      没办对：${task.ask.slice(0, 20)} → 搜 ${result.queries.join(" / ")} → ${result.calls.map((c) => c.name + JSON.stringify(c.args)).join("；")} → ${result.answer.slice(0, 100)}`);
          done.spent.push(...result.spent);
          done.seconds += result.seconds;
        }
        return done;
      }));
      const of = (pick: (session: (typeof sessions)[number]) => number) => median(sessions.map(pick));
      const [input, cached] = [of((s) => sum(s.spent.map((x) => x.input))), of((s) => sum(s.spent.map((x) => x.cached)))];
      console.log(`    ${count} 个，${setup.name}：办对 ${sessions.map((s) => s.ok).join("、")}/${list.length}，请求 ${of((s) => s.spent.length)} 次，输入 ${input}，命中缓存 ${cached}，没命中 ${of((s) => sum(s.spent.map((x) => x.input - x.cached)))}，${of((s) => s.seconds).toFixed(0)} 秒`);
      console.log(`      其中一次，每个请求没命中的：${sessions[0]!.spent.map((x) => x.input - x.cached).join(" ")}`);
    }
  }
}

if (only.includes("七") && PI_DIR) {
  const times = Number(process.argv[3] ?? 3);
  console.log(`\n七、真 Pi 打开 tool_search，走 Chat Completions 接口，每种 ${times} 次。逐个请求列出 命中/总数，| 表示刚加载过工具`);
  for (const model of models) {
    // 自带的工具都关掉：模型只碰得到假工具，不给它真的 bash
    const pi = realPi(PI_DIR, { baseUrl: LLM_BASE_URL, apiKey: LLM_API_KEY ?? "none", model }, ["--tools", "+tool_search,-read,-bash,-edit,-write", "-e", new URL("./26-pi-extension.ts", import.meta.url).pathname]);
    const list = ["jira__create_comment", "stripe__create_refund", "drive__create_permission"].map((name) => tasks.find((task) => task.tool === name)!);
    const ask = `依次办三件事，办完一件再找下一件要用的工具。${list.map((task, i) => `${i + 1}. ${task.ask}`).join("")}`;
    const mini = await pool(3, Array.from({ length: times }, () => async () => {
      const calls: Recorded[] = [];
      await one(model, CALL.make(catalog((call) => calls.push(call))), calls, { ask, tool: "", has: [] }, [], SYSTEM, undefined, 16);
      return list.filter((task) => passed(calls, task)).length;
    }));
    console.log(`  ${short(model)}  同一句话交给 mini-pi 的 call_tool：办对 ${mini.join("、")}/3`);
    for (const row of await pool(3, Array.from({ length: times }, () => async () => {
      const home = await mkdtemp(join(tmpdir(), "lesson-26-"));
      try {
        const { args, env } = await pi.command(ask, home);
        const running = promisify(execFile)(process.execPath, args, { cwd: home, env: { PATH: process.env.PATH!, HOME: home, ...env }, timeout: 90_000, maxBuffer: 1 << 28 });
        running.child.stdin!.end(); // 不关的话，它会一直等标准输入
        const { stdout } = await running;
        const messages = stdout.split("\n").filter((line) => line.startsWith('{"type":"message_end"')).map((line) => JSON.parse(line).message);
        const calls: Recorded[] = messages.flatMap((m) => (m.role === "assistant" ? m.content : [])).filter((block) => block.type === "toolCall").map((block) => ({ name: block.name, args: block.arguments }));
        const usage = messages.slice(1).map((m) => (m.role === "system" && m.toolsAdded ? "|" : m.role === "assistant" ? `${m.usage.cacheRead}/${m.usage.input + m.usage.cacheRead}` : "")).filter(Boolean).join(" ");
        const steps = process.env.SHOW_ERRORS ? `\n      ${calls.map((c) => (c.name === "tool_search" ? `搜 ${c.args.query}` : c.name)).join(" → ")} → ${textOf(messages.at(-1)).slice(0, 80)}` : "";
        return `办对 ${list.filter((task) => passed(calls, task)).length}/3  ${usage}${steps}`;
      } finally {
        await rm(home, { recursive: true, force: true });
      }
    }))) console.log(`  ${short(model)}  ${row}`);
  }
}

/** 最多同时跑 size 个 */
async function pool<T>(size: number, jobs: (() => Promise<T>)[]): Promise<T[]> {
  const results: T[] = [];
  let next = 0;
  const worker = async () => {
    for (let i = next++; i < jobs.length; i = next++) results[i] = await jobs[i]!();
  };
  await Promise.all(Array.from({ length: size }, worker));
  return results;
}
