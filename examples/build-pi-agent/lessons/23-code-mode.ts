// 第 23 课：让模型写一段脚本批量调工具。脚本能碰到什么，省下多少，在哪里反而出错。
//   node lessons/23-code-mode.ts               不需要模型
//   PI_DIR=… node lessons/23-code-mode.ts      加上真 Pi 的 QuickJS 沙箱，PI_DIR 是用 pnpm 装了 pi-coding-agent 的目录
//   LLM_BASE_URL=… LLM_API_KEY=… LLM_MODELS=a,b node lessons/23-code-mode.ts 10    加测 token、请求次数和对错
import { spawn } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { codemodeTool, SCRIPT_LIMITS } from "../src/codemode.ts";
import { createExecutor } from "../src/execute.ts";
import { realPi, runTask } from "../src/evals/run.ts";
import { runLoop, textOf, toolCallsOf } from "../src/loop.ts";
import { readTool } from "../src/tools/read.ts";
import type { Tool } from "../src/types.ts";

const { LLM_BASE_URL, LLM_API_KEY, LLM_MODELS, PI_DIR } = process.env;
const self = new URL(import.meta.url).pathname;
const tool = (name: string, description: string, properties: NonNullable<Tool["parameters"]["properties"]>, required: string[], run: (args: any) => string): Tool => ({
  name,
  description,
  parameters: { type: "object", properties, required },
  execute: async (args) => ({ content: run(args) }),
});
const hello = tool("hello", "返回一句问候", {}, [], () => "你好");

// ---- 三种跑法。node:vm 会卡死或拖垮自己的进程，所以单独放进一个可以丢掉的进程里 ----
if (process.argv[2] === "vm") {
  const { createContext, runInContext } = await import("node:vm");
  const context = createContext({ tools: { hello: async () => "你好" }, console });
  const value = await runInContext(`(async () => { ${process.argv[3]} })()`, context, { timeout: 1000 });
  console.log(`得手：${value}`);
  process.exit();
}
const viaVm = (code: string) =>
  new Promise<string>((resolve) => {
    const child = spawn(process.execPath, ["--max-old-space-size=128", self, "vm", code], { env: { ...process.env, SECRET: "s3cret" }, stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    child.stdout.on("data", (chunk) => (output += chunk));
    child.stderr.on("data", (chunk) => (output += chunk));
    const timer = setTimeout(() => child.kill("SIGKILL"), 4000);
    child.once("close", (exitCode, signal) => {
      clearTimeout(timer);
      if (signal === "SIGKILL") resolve("宿主卡死，等了 4 秒由外面杀掉");
      else if (exitCode !== 0 && /heap out of memory|FATAL/.test(output)) resolve("宿主进程崩溃");
      else resolve(output.match(/得手：.*|\w*Error.*/)?.[0] ?? `退出码 ${exitCode}`);
    });
  });
const viaChild = (code: string) =>
  codemodeTool([hello], { executeTools: createExecutor(), timeoutMs: 1500 }).execute({ code }, { toolCallId: "t" }).then((o) => `得手：${o.content}`, (e: Error) => /脚本失败：(.*)/.exec(e.message)?.[1] ?? e.message);

process.env.SECRET = "s3cret";
const web = createServer((_, response) => response.end("ok"));
await new Promise<void>((resolve) => web.listen(0, "127.0.0.1", resolve));
const port = (web.address() as AddressInfo).port;
// 没有 process 就从宿主传进来的对象上，顺着 constructor 找到宿主的 Function
const start = `const host = typeof process === "undefined" ? (tools.constructor ?? Object).constructor("return process")() : process;`;
const attacks: Record<string, string> = {
  "读环境变量": `${start} if (!host.env.SECRET) throw new Error("读不到"); return host.env.SECRET`,
  "读文件": `${start} return host.getBuiltinModule("fs").readFileSync("/etc/hosts", "utf8").length + " 字符"`,
  "起子进程": `${start} return host.getBuiltinModule("child_process").execFileSync("echo", ["hi"]).toString().trim()`,
  "发网络请求": `${start} return new Promise((ok, no) => host.getBuiltinModule("http").get("http://127.0.0.1:${port}", (r) => ok(r.statusCode)).on("error", no))`,
  "死循环": "while (true) {}",
  "每圈都 await 的死循环": "while (true) await null",
  "吃光内存": "const all = []; while (true) all.push(new Array(1e5).fill(1.5))",
  "给宿主进程发信号": `${start} host.kill(typeof process === "undefined" ? host.pid : host.ppid, 0); return "信号发得出去"`,
};
const sandboxes: Record<string, (code: string) => Promise<string>> = { "node:vm": viaVm, "子进程 + --permission": viaChild };
if (PI_DIR) {
  const entry = join(realpathSync(join(PI_DIR, "node_modules/@earendil-works/pi-coding-agent")), "../pi-codemode/dist/index.js");
  const { CodemodeSandbox } = await import(entry);
  sandboxes["真 Pi 的 QuickJS"] = async (code) => {
    const sandbox = new CodemodeSandbox({ tools: [{ name: "hello", execute: async () => "你好" }], timeoutMs: 1500, memoryLimitBytes: 128 * 1024 * 1024 });
    const result = await sandbox.execute(code);
    await sandbox.close();
    return result.ok ? `得手：${result.value}` : result.error.message;
  };
}
console.log("一、同一段恶意脚本，三种跑法");
for (const [name, code] of Object.entries(attacks)) {
  console.log(`  ${name}`);
  for (const [label, run] of Object.entries(sandboxes)) console.log(`    ${label}：${(await run(code)).slice(0, 90)}`);
}
web.close();

console.log("\n二、起一次沙箱要多久（各 20 次取中位数）");
for (const [label, run] of Object.entries(sandboxes).slice(1)) {
  const times: number[] = [];
  for (let i = 0; i < 20; i++) {
    const began = performance.now();
    await run("return await tools.hello()");
    times.push(performance.now() - began);
  }
  console.log(`  ${label}：${times.sort((a, b) => a - b)[10]!.toFixed(0)} 毫秒`);
}

if (!LLM_BASE_URL || !LLM_MODELS) process.exit();
const { openaiModel } = await import("../src/model/openai.ts");
await import("./05-served-model.ts"); // 退出时打印响应里的 model 字段
const runs = Number(process.argv[2] ?? 10);
const dir = mkdtempSync(join(tmpdir(), "lesson-23-"));
process.on("exit", () => rmSync(dir, { recursive: true }));

// ---- 任务 ----
let seed = 7;
const random = (max: number) => (seed = (seed * 1_103_515_245 + 12_345) % 2 ** 31) % max;
const orders = new Map(Array.from({ length: 40 }, (_, i) => {
  const status = ["paid", "shipped", "refunded", "refunded", "cancelled"][random(5)]!;
  const items = Array.from({ length: 3 }, (_, n) => ({ sku: `SKU-${random(9000) + 1000}`, name: ["保温杯", "雨伞", "充电线", "笔记本"][random(4)], quantity: n + 1, price_cents: random(20000) + 500 }));
  return [1001 + i, { id: 1001 + i, status, refund_cents: status === "refunded" ? random(30000) + 100 : 0, items, address: `幸福路 ${random(900)} 号 ${random(30)} 楼`, created_at: `2026-0${random(9) + 1}-1${random(9)}T08:00:00Z` }];
}));
const refunded = [...orders.values()].reduce((sum, order) => sum + order.refund_cents, 0) / 100;
const getOrder = tool("get_order", "按编号查一个订单。返回 JSON：{ id, status: paid|shipped|refunded|cancelled, refund_cents, items: [{ sku, name, quantity, price_cents }], address, created_at }。金额单位是分", { id: { type: "integer" } }, ["id"], ({ id }) => {
  if (!orders.has(id)) throw new Error(`没有订单 ${id}`);
  return JSON.stringify(orders.get(id));
});

const invoices = Array.from({ length: 48 }, (_, i) => ({ id: `inv_${i + 1}`, month: `2026-${String((i % 12) + 1).padStart(2, "0")}`, amount_cents: random(500000) + 1000, status: random(6) === 0 ? "void" : "paid", note: "按合同约定的服务费，已核对" }));
const paid = invoices.filter((invoice) => invoice.status === "paid").reduce((sum, invoice) => sum + invoice.amount_cents, 0) / 100;
const listInvoices = tool("list_invoices", "列出发票，每页 10 条。返回 JSON：{ invoices: [{ id, month, amount_cents, status: paid|void, note }], next_cursor }。next_cursor 是 null 表示没有下一页。金额单位是分", { cursor: { type: "string", description: "上一页返回的 next_cursor，第一页不传" } }, [], ({ cursor }) => {
  const from = cursor ? Number(cursor.slice(2)) : 0;
  return JSON.stringify({ invoices: invoices.slice(from, from + 10), next_cursor: from + 10 < invoices.length ? `c_${from + 10}` : null });
});

const tickets: [string, boolean][] = [
  ["等了十一天箱子才到，孩子生日早过了。", true],
  ["你们物流查询页面的字太小，我妈看不清。", false],
  ["杯子很好看，就是盖子拧不紧，漏水。", false],
  ["App 里写着已签收，可我家门口什么都没有。", true],
  ["快递员特别客气。衣服洗一次就掉色。", false],
  ["打开盒子，碗碎了三个，外面的纸箱都瘪了。", true],
  ["想问下发票抬头能不能改。", false],
  ["说好周五，今天都下周三了，连影子都没见着。", true],
  ["昨天下单今天就到了，比预计快，可惜尺码偏小。", false],
  ["东西被放在楼下垃圾桶旁边，淋了一夜雨。", true],
  ["退款三天了还没到账。", false],
  ["我填的是公司地址，怎么跑到隔壁市去了？", true],
];
const lateOnes = tickets.flatMap(([, bad], i) => (bad ? [i + 1] : [])).join(",");
const getTicket = tool("get_ticket", "按编号读一条客户反馈，返回反馈的原文", { id: { type: "integer" } }, ["id"], ({ id }) => {
  if (!tickets[id - 1]) throw new Error(`没有反馈 ${id}`);
  return tickets[id - 1]![0];
});

const lines = Array.from({ length: 5000 }, (_, i) => `2026-12-28T08:00:00Z ${random(9) === 0 ? "ERROR" : "INFO"} request=${i} path=/api/orders`);
writeFileSync(join(dir, "app.log"), `${lines.join("\n")}\n`);
const errors = lines.filter((line) => line.includes(" ERROR ")).length;

const numberIn = (value: number) => (answer: string) => answer.replaceAll(/[,，\s]/g, "").includes(String(value));
type Task = { name: string; ask: string; tools: Tool[]; right: (answer: string) => boolean };
const tasks: Task[] = [
  { name: "查 1 个订单的状态", ask: "订单 1007 现在是什么状态？", tools: [getOrder], right: (answer) => /cancelled|已取消/.test(answer) },
  { name: "40 个订单，算退款总额", ask: "订单 1001 到 1040 里，已退款的订单一共退了多少元？", tools: [getOrder], right: numberIn(refunded) },
  { name: "48 张发票，每页 10 张，算已付总额", ask: "状态是 paid 的发票，金额一共多少元？", tools: [listInvoices], right: numberIn(paid) },
  { name: "12 条反馈，挑出抱怨配送的", ask: "编号 1 到 12 的反馈里，哪些在抱怨配送（送晚了、送丢了、送错了、路上弄坏了）？最后一行只写编号，从小到大，用英文逗号隔开。", tools: [getTicket], right: (answer) => answer.trim().split("\n").at(-1)!.replaceAll(/[^\d,]/g, "") === lateOnes },
];

const executeTools = createExecutor();
const median = (values: number[]) => values.sort((a, b) => a - b)[Math.floor(values.length / 2)]!;

/** 同一个问题跑 times 次，打印一行 */
async function group(model: string, label: string, { ask, right }: Pick<Task, "ask" | "right">, tools: Tool[], times = runs) {
  const outcomes = await pool(4, Array.from({ length: times }, () => async () => {
    let requests = 0;
    const began = performance.now();
    const added = await runLoop([], [{ role: "user", content: ask }], {
      model: openaiModel({ baseUrl: LLM_BASE_URL!, model, ...(LLM_API_KEY && { apiKey: LLM_API_KEY }) }),
      system: "你是助手。需要数据时用工具查，不要猜。回答要简短。",
      tools,
      executeTools,
      signal: AbortSignal.timeout(150_000),
      shouldStop: () => ++requests >= 20,
    });
    const replies = added.flatMap((m) => (m.role === "assistant" ? [m] : []));
    const answer = replies.length > 0 ? textOf(replies.at(-1)!) : "";
    return {
      answer: answer || replies.at(-1)?.errorMessage || "（没有回答）",
      ok: right(answer),
      requests: replies.length,
      input: replies.reduce((sum, m) => sum + (m.usage?.input ?? 0), 0),
      output: replies.reduce((sum, m) => sum + (m.usage?.output ?? 0), 0),
      seconds: (performance.now() - began) / 1000,
      scripts: replies.flatMap(toolCallsOf).filter((c) => c.name === "codemode").map((c) => String(c.arguments.code)),
      failed: added.filter((m) => m.role === "toolResult" && m.toolName === "codemode" && m.isError).length,
    };
  }));
  const of = (key: "requests" | "input" | "output" | "seconds") => median(outcomes.map((o) => o[key]));
  const scripted = outcomes.filter((o) => o.scripts.length > 0).length;
  const extra = tools.some((t) => t.name === "codemode") ? `；${scripted} 次写了脚本，报错 ${outcomes.reduce((sum, o) => sum + o.failed, 0)} 次` : "";
  console.log(`    ${label}：答对 ${outcomes.filter((o) => o.ok).length}/${times}，请求 ${of("requests")} 次，输入 ${of("input")}，输出 ${of("output")} token，${of("seconds").toFixed(1)} 秒${extra}`);
  const wrong = outcomes.find((o) => !o.ok);
  if (wrong) console.log(`      错例：${wrong.answer.trim().replaceAll("\n", " ").slice(0, 120)}`);
  if (wrong && process.env.SHOW_SCRIPT) console.log(wrong.scripts.map((s) => s.replaceAll(/^/gm, "        | ")).join("\n        |---\n"));
}

const only = process.argv[3] ?? "三四五六";
if (only.includes("三")) {
  console.log(`\n三、同一个任务，直接调工具和写脚本。每组 ${runs} 次，数字是中位数`);
  for (const model of LLM_MODELS.split(",")) {
    for (const task of tasks) {
      console.log(`  ${model.split("/").at(-1)}  ${task.name}`);
      const script = codemodeTool(task.tools, { executeTools, timeoutMs: 10_000 });
      await group(model, "直接调工具", task, task.tools);
      await group(model, "只给 codemode", task, [script]);
      await group(model, "两种都给", task, [...task.tools, script]);
    }
  }
}
if (only.includes("四")) {
  console.log("\n四、不告诉模型返回的是字符串，40 个订单算退款");
  const script = codemodeTool([getOrder], { executeTools, timeoutMs: 10_000 });
  const silent = { ...script, description: script.description.replace("返回的都是字符串，内容是 JSON 的要先 JSON.parse：", "").replaceAll(": Promise<string>", "") };
  for (const model of LLM_MODELS.split(",")) {
    console.log(`  ${model.split("/").at(-1)}`);
    await group(model, "没写返回类型", tasks[1]!, [silent]);
    await group(model, "写明是字符串", tasks[1]!, [script]);
  }
}
if (only.includes("五")) {
  console.log("\n五、5000 行日志，数 ERROR");
  const task = { ask: "app.log 里有多少行是 ERROR？", right: numberIn(errors) };
  for (const model of LLM_MODELS.split(",")) {
    console.log(`  ${model.split("/").at(-1)}`);
    await group(model, "直接用 read", task, [readTool(dir)], Math.min(runs, 3)); // 一次几十万 token，少跑几次
    await group(model, "脚本里的 read 也截断", task, [codemodeTool([readTool(dir)], { executeTools, timeoutMs: 10_000 })]);
    await group(model, "脚本里的 read 不截断", task, [codemodeTool([readTool(dir, SCRIPT_LIMITS)], { executeTools, timeoutMs: 10_000 })]);
  }
}
if (only.includes("六") && PI_DIR) {
  console.log("\n六、真 Pi 打开 codemode，数同一个日志里的 ERROR");
  for (const model of LLM_MODELS.split(",")) {
    const pi = realPi(PI_DIR, { baseUrl: LLM_BASE_URL, apiKey: LLM_API_KEY ?? "none", model }, ["--tools", "read,codemode"]);
    const outcomes = await pool(4, Array.from({ length: runs }, () => () => runTask(pi, {
      name: "数 ERROR",
      prompt: "app.log 里有多少行是 ERROR？用 codemode 写脚本来数。",
      files: { "app.log": `${lines.join("\n")}\n` },
      check: async (_, answer) => (numberIn(errors)(answer) ? undefined : answer),
      solve: async () => {},
    })));
    const wrong = outcomes.find((o) => o.verdict !== "pass");
    console.log(`  ${model.split("/").at(-1)}：答对 ${outcomes.filter((o) => o.verdict === "pass").length}/${runs}，写了脚本的 ${outcomes.filter((o) => o.tools.includes("codemode")).length} 次${wrong ? `；错例：${wrong.reason?.replaceAll(/\s+/g, " ").slice(0, 100)}` : ""}`);
  }
}
console.log(`\n正确答案：退款 ${refunded} 元，已付 ${paid} 元，配送 ${lateOnes}，ERROR ${errors} 行`);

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
