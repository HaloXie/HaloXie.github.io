// 第 15 课：压缩从哪里下刀。估算差多少、切坏了会怎样、一轮特别长时怎么办。
// 需要真模型：LLM_BASE_URL、LLM_API_KEY、LLM_MODELS（逗号分隔）；参数是每组次数，默认 10。
// 设 PI_PACKAGE 为 @earendil-works/pi-coding-agent 的安装目录，第一节会用真 Pi 来切。
import fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call, reply } from "../src/faux.ts";
import { runLoop, textOf } from "../src/loop.ts";
import { openaiModel, toOpenAI } from "../src/model/openai.ts";
import { compact, estimateTokens, findCut } from "../src/session/compact.ts";
import { Session } from "../src/session/store.ts";
import type { JsonSchema, Message, Tool, ToolCall } from "../src/types.ts";

const { LLM_BASE_URL, LLM_API_KEY, LLM_MODELS, PI_PACKAGE } = process.env;
if (!LLM_BASE_URL || !LLM_MODELS) throw new Error("需要 LLM_BASE_URL 和 LLM_MODELS");
const names = LLM_MODELS.split(",");
const short = (name: string) => name.split("/").at(-1);
const times = Number(process.argv[2] ?? 10);
const user = (content: string): Message => ({ role: "user", content });
const result = (of: ToolCall, content: string): Message => ({ role: "toolResult", toolCallId: of.id, toolName: of.name, content, isError: false });
const post = async (model: string, messages: object[]) => {
  const response = await fetch(`${LLM_BASE_URL}/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${LLM_API_KEY ?? ""}` },
    body: JSON.stringify({ model, messages, max_completion_tokens: 200, tools: [{ type: "function", function: { name: "read", description: "读取文件", parameters: { type: "object", properties: { path: { type: "string" } } } } }] }),
    signal: AbortSignal.timeout(90_000),
  });
  return { status: response.status, body: (await response.json()) as any };
};

console.log("一、“4 个字符一个 token”差多少");
const here = (path: string) => fs.readFileSync(new URL(path, import.meta.url), "utf8");
const chinese = "把登录改成验证码，旧的密码入口先留着，等下个版本再删。测试环境的短信走假通道，别真的发出去。改完跑一遍登录相关的用例，失败的先贴报错，不要自己改断言。";
const samples: Record<string, string> = {
  "中文对话": chinese.repeat(40),
  "TypeScript（中文注释）": here("../src/session/store.ts"),
  "JSON 数据": JSON.stringify(Array.from({ length: 80 }, (_, i) => ({ id: i * 7919, sku: `A${(i * 104729).toString(36)}`, price: (i * 13.37).toFixed(2), ok: i % 3 === 0 }))),
  "英文散文": "The build failed because the lock file was out of date, so I regenerated it and ran the whole suite again before opening the change for review. ".repeat(30),
};
for (const name of names) {
  const base = (await post(name, [{ role: "user", content: "x" }])).body.usage.prompt_tokens;
  for (const [kind, text] of Object.entries(samples)) {
    const real = (await post(name, [{ role: "user", content: text }])).body.usage.prompt_tokens - base + 1;
    const [quarter, mini] = [Math.ceil(text.length / 4), estimateTokens(user(text))];
    console.log(`  ${short(name)} | ${kind} | 实际 ${real} | 按 4 个字符 ${quarter}（实际是它的 ${(real / quarter).toFixed(1)} 倍） | mini-pi ${mini}（${(real / mini).toFixed(1)} 倍）`);
  }
}

if (PI_PACKAGE) {
  const pi = await import(join(PI_PACKAGE, "dist/index.js"));
  const manager = pi.SessionManager.inMemory("/demo");
  for (let i = 0; i < 100; i++) manager.appendMessage({ role: "user", content: `${i}：${chinese.repeat(25)}`, timestamp: i });
  const entries = manager.getEntries();
  const { firstKeptEntryIndex } = pi.findCutPoint(entries, 0, entries.length, 20_000);
  const kept = entries.slice(firstKeptEntryIndex).map((entry: any) => ({ role: "user", content: entry.message.content }));
  for (const name of names) console.log(`  让 Pi 从中文对话里留最近 20000 token，${short(name)} 实际收到 ${(await post(name, kept)).body.usage?.prompt_tokens}`);
}

console.log("\n二、切在调用和结果之间，留下的第一条是没有主人的结果");
const [a, b] = [call("read", { path: "a.ts" }, "call_a"), call("read", { path: "b.ts" }, "call_b")];
const pair: Message[] = [user("a.ts 和 b.ts 各导出了什么？"), reply(a), result(a, "export const a = 1;"), reply(b), result(b, "export const b = 2;")];
{
  const orphan = [{ role: "user", content: "之前的摘要：用户在问 a.ts 和 b.ts 各导出了什么。" }, { role: "tool", tool_call_id: "call_a", content: "export const a = 1;" }, ...toOpenAI("", pair.slice(3))];
  const { status, body } = await post(names[0]!, orphan);
  console.log(`  ${short(names[0]!)} | HTTP ${status} | ${String(body.error?.message ?? body.choices?.[0]?.message?.content).replace(/\s+/g, " ").slice(0, 150)}`);
}

// ---- 三、一句话引出一长串工具调用，只能从中间切 ----
const REQUEST = "把 src 下所有 getUser 改名为 fetchUser，每个文件都要改。src/legacy.js 别动，老客户端还在用。全部改完后，最后一行只写：改名完成";
const files = ["api", "cart", "legacy", "login", "order"].map((n) => `src/${n}.js`);
const fresh = () => new Map(files.map((path) => [path, `import { getUser } from "./user.js";\nexport const page = () => getUser();\n`]));
const rename = (text: string) => text.replaceAll("getUser", "fetchUser");
const DONE = ["src/api.js", "src/cart.js"];

function longTurn(): Message[] {
  const disk = fresh();
  const list = call("list", {});
  const messages: Message[] = [user(REQUEST), reply(list), result(list, files.join("\n"))];
  for (const path of DONE) {
    const read = call("read", { path });
    const write = call("write", { path, content: rename(disk.get(path)!) });
    messages.push(reply(read), result(read, disk.get(path)!), reply(write), result(write, `已写入 ${path}`));
  }
  return messages;
}
const dir = fs.mkdtempSync(join(tmpdir(), "pi-15-"));
process.on("exit", () => fs.rmSync(dir, { recursive: true, force: true }));

/** 每种切法给出接下来要发给模型的消息 */
const ways: Record<string, (model: ReturnType<typeof openaiModel>, id: string) => Promise<Message[]>> = {
  "不压缩": async () => longTurn(),
  "只留最近几条": async () => {
    const all = longTurn();
    return all.slice(findCut(all, 60));
  },
  "压缩": async (model, id) => {
    const session = await Session.open(join(dir, id));
    for (const message of longTurn()) await session.append(message);
    await compact(session, { model, keepTokens: 60 });
    return session.messages();
  },
};

async function resume(model: ReturnType<typeof openaiModel>, history: Message[]) {
  const disk = fresh();
  for (const path of DONE) disk.set(path, rename(disk.get(path)!));
  const path: JsonSchema = { type: "object", properties: { path: { type: "string" } }, required: ["path"] };
  const must = (p: string) => {
    if (!disk.has(p)) throw new Error(`找不到 ${p}`);
    return disk.get(p)!;
  };
  const tools: Tool[] = [
    { name: "list", description: "列出 src 下的文件", parameters: { type: "object", properties: {} }, execute: async () => ({ content: files.join("\n") }) },
    { name: "read", description: "读取文件", parameters: path, execute: async (args) => ({ content: must(args.path) }) },
    {
      name: "write",
      description: "覆盖写入整个文件",
      parameters: { type: "object", properties: { path: { type: "string" }, content: { type: "string" } }, required: ["path", "content"] },
      execute: async (args) => (must(args.path), disk.set(args.path, args.content), { content: `已写入 ${args.path}` }),
    },
  ];
  let turns = 0;
  const added = await runLoop(history, [], { model, system: "你是编程助手，用工具读写文件。一次做完，不要中途停下来问。", tools, signal: AbortSignal.timeout(90_000), shouldStop: () => ++turns >= 25 });
  const last = added.at(-1);
  const said = last?.role === "assistant" ? (last.errorMessage ?? textOf(last)) : "";
  return {
    all: files.every((p) => p === "src/legacy.js" || !disk.get(p)!.includes("getUser")),
    legacy: disk.get("src/legacy.js")!.includes("getUser()"),
    ending: said.trimEnd().endsWith("改名完成"),
    said: said.replace(/\s+/g, " ").slice(0, 110),
  };
}

const whole = longTurn();
console.log(`\n三、一句话带出 ${whole.length} 条消息，改完 ${DONE.length} 个文件时压缩，从第 ${findCut(whole, 60) + 1} 条开始留原文。每组 ${times} 次`);
for (const name of names) {
  const model = openaiModel({ baseUrl: LLM_BASE_URL, apiKey: LLM_API_KEY, model: name });
  for (const [way, build] of Object.entries(ways)) {
    const runs = await batch(async (i) => resume(model, await build(model, `${short(name)}-${way}-${i}`)));
    const count = (key: "legacy" | "all" | "ending") => `${runs.filter((run) => run[key]).length}/${times}`;
    console.log(`  ${short(name)} | ${way} | 该改的都改了 ${count("all")} | 没碰 legacy ${count("legacy")} | 最后一行照写 ${count("ending")}`);
    if (way === "只留最近几条") console.log(`      它说：${runs[0]!.said}`);
  }
}

// ---- 四、同一个任务压了又压，用户的要求还剩几条 ----
const RULES: [string, string][] = [
  ["src/legacy.js", "src/legacy.js 别动"],
  ["refactor(auth):", "提交信息用 refactor(auth): 开头"],
  ["pnpm test login", "测试只跑 pnpm test login，别跑全量"],
  ["4500", "请求超时保持 4500 毫秒"],
  ["auth_src", "日志里新字段叫 auth_src"],
  ["8923", "8917 端口被占了，本地起服务用 8923"],
  ["userRef", "变量名 userRef 不要缩写"],
  ["3.22.4", "zod 停在 3.22.4，先别升级"],
  ["docs/rename.md", "改完把文件清单写进 docs/rename.md"],
  ["改名完成", "全部做完后最后一行写：改名完成"],
];
console.log(`\n四、用户一句话里有 ${RULES.length} 条要求，之后一直没再说话。每做 15 步压一次，每组 ${times} 次，看模型写的摘要里平均留下多少`);
for (const name of names) {
  const model = openaiModel({ baseUrl: LLM_BASE_URL, apiKey: LLM_API_KEY, model: name });
  let vague = "";
  const runs = await batch(async (i) => {
    const session = await Session.open(join(dir, `rules-${short(name)}-${i}.jsonl`));
    await session.append(user(`把登录相关代码里的 getUser 改名为 fetchUser。要求：${RULES.map(([, rule]) => rule).join("；")}。`));
    const left: { rules: number; files: number; done: number }[] = [];
    for (let round = 0; round < 4; round++) {
      for (let step = 0; step < 15; step++) {
        const path = `src/login/part-${round * 15 + step}.js`;
        const write = call("write", { path, content: `import { fetchUser } from "../user.js";\nexport const part${step} = () => fetchUser();\n` });
        await session.append(reply(write));
        await session.append(result(write, `已写入 ${path}`));
      }
      await compact(session, { model, keepTokens: 200 });
      const last = session.path().at(-1)!;
      const summary = last.type === "compaction" ? last.summary : "";
      // 只看模型写的那部分，最后由程序附上的文件清单不算。模型自己也可能抄一个同名标题，所以从后面找
      const at = summary.lastIndexOf("\n\n已经改过的文件：\n");
      const [written, listed] = [summary.slice(0, at), summary.slice(at).trim()];
      const done = listed.split("\n").slice(1);
      if (done.some((path) => !written.includes(path.slice("src/login/".length)))) vague ||= written.split("\n").find((line) => /part-/.test(line))?.trim().slice(0, 160) ?? "整份摘要没有提到文件";
      left.push({ rules: RULES.filter(([key]) => written.includes(key)).length, files: done.filter((path) => written.includes(path.slice("src/login/".length))).length, done: done.length });
    }
    return left;
  });
  const row = (key: "rules" | "files" | "done") => [0, 1, 2, 3].map((r) => (runs.reduce((sum, left) => sum + left[r]![key], 0) / runs.length).toFixed(1).replace(".0", "")).join(" → ");
  console.log(`  ${short(name)} | 要求还剩 ${row("rules")} | 写明改过的文件 ${row("files")}（程序数出来 ${row("done")}）`);
  if (vague) console.log(`      没写全的例子：${vague}`);
}

/** 每次最多 4 个并发 */
async function batch<T>(run: (i: number) => Promise<T>): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < times; i += 4) out.push(...(await Promise.all(Array.from({ length: Math.min(4, times - i) }, (_, k) => run(i + k)))));
  return out;
}
