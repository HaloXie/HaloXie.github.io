// 第 22 课：工具跑到一半，进程被 SIGKILL。重启后哪些能重跑，哪些不能。
//   node lessons/22-crash.ts               不需要模型
//   PI_DIR=… node lessons/22-crash.ts      加上和真 Pi 的对照，PI_DIR 是装了 pi-coding-agent 的目录
//   LLM_BASE_URL=… LLM_API_KEY=… LLM_MODELS=a,b node lessons/22-crash.ts 10    加测那句说明怎么写
import { spawn } from "node:child_process";
import { appendFileSync, closeSync, fsyncSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync, writeSync } from "node:fs";
import { chmod } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { Agent } from "../src/agent.ts";
import { createExecutor } from "../src/execute.ts";
import { call, fauxModel, reply } from "../src/faux.ts";
import { resultOf, runLoop, textOf, toolCallsOf } from "../src/loop.ts";
import { recover, ToolLog } from "../src/recover.ts";
import { Session } from "../src/session/store.ts";
import { bashTool } from "../src/tools/bash.ts";
import { applyEdits } from "../src/tools/edit.ts";
import type { Message, Tool } from "../src/types.ts";

const executeTools = createExecutor();

// ---- 子进程：一个真的会被杀掉的 Agent ----
if (process.argv[2] === "agent") {
  const [, , , dir, policy] = process.argv as [string, string, string, string, string];
  const ledger = (line: string) => appendFileSync(join(dir, "ledger.txt"), `${line}\n`);
  const tool = (name: string, run: () => Promise<string>): Tool => ({
    name,
    description: name,
    parameters: { type: "object" },
    mode: "sequential",
    execute: async () => ({ content: await run() }),
  });
  const log = new ToolLog(join(dir, "tools.jsonl"));
  const tools = [
    tool("charge", async () => (ledger("扣款 100 元"), "已扣款")),
    tool("notify", async () => {
      ledger("短信 第一条");
      await sleep(3000);
      ledger("短信 第二条");
      return "两条都发了";
    }),
    tool("report", async () => (ledger("生成报表"), "已生成")),
  ].map(log.watch);

  const session = await Session.open(join(dir, "session.jsonl"));
  const history = session.messages();
  if (history.length > 0) {
    const context = { tools, log: policy === "rerun" ? new ToolLog(join(dir, "none")) : log, executeTools };
    for (const result of policy === "none" ? [] : await recover(history, context)) await session.append(result);
  }
  const model = fauxModel([history.length > 0 ? reply("处理完了") : reply(call("charge"), call("notify"), call("report")), reply("处理完了")]);
  const agent = new Agent({ model: model.stream, system: "", tools, executeTools, messages: session.messages() });
  agent.subscribe(async (event) => void (event.type === "message_end" && (await session.append(event.message))));
  agent.subscribe(log.listen);
  await (history.length > 0 ? agent.continue() : agent.prompt("给张三扣款并通知他"));
  process.exit();
}

const root = mkdtempSync(join(tmpdir(), "lesson-22-"));
process.on("exit", () => rmSync(root, { recursive: true }));
process.env.TMPDIR = root; // 工具存的完整输出也放进来，结束时一起删
const self = new URL(import.meta.url).pathname;
const ended = (child: ReturnType<typeof spawn>) => new Promise<void>((resolve) => child.once("exit", () => resolve()));
const read = (file: string) => {
  try {
    return readFileSync(file, "utf8").trim().split("\n").filter(Boolean);
  } catch {
    return [];
  }
};

console.log("一、扣款做完了，短信发到一半，报表还没开始，这时 kill -9");
for (const [policy, label] of [["rerun", "没有结果的全部重跑"], ["recover", "按记录区分三种状态"]] as const) {
  const dir = mkdtempSync(join(root, "run-"));
  const first = spawn(process.execPath, [self, "agent", dir, policy], { stdio: "inherit" });
  while (!read(join(dir, "ledger.txt")).includes("短信 第一条")) await sleep(10);
  await sleep(50);
  first.kill("SIGKILL");
  await ended(first);
  const saved = read(join(dir, "session.jsonl")).map((line) => JSON.parse(line)).filter((entry) => entry.type === "message");
  if (policy === "rerun") console.log(`  会话文件里：${saved.map((entry) => entry.message.role).join("、")}（没有任何工具结果）`);
  await ended(spawn(process.execPath, [self, "agent", dir, policy], { stdio: "inherit" }));
  const counts = Map.groupBy(read(join(dir, "ledger.txt")), (line) => line);
  console.log(`  ${label}：${[...counts].map(([line, list]) => `${line} ×${list.length}`).join("，")}`);
  if (policy === "recover") {
    for (const line of read(join(dir, "session.jsonl"))) {
      const { message } = JSON.parse(line);
      if (message?.role === "toolResult") console.log(`    ${message.toolName} → ${message.content}`);
    }
  }
}

console.log("\n二、agent 被 kill -9，它启动的命令呢");
const { LLM_BASE_URL, LLM_API_KEY, LLM_MODELS, PI_DIR } = process.env;
const candidates = [["mini-pi", new URL("../src/tools/bash.ts", import.meta.url).href, "bashTool"]];
if (PI_DIR) candidates.push(["真 Pi", new URL("node_modules/@earendil-works/pi-coding-agent/dist/index.js", `file://${PI_DIR}/`).href, "createBashToolDefinition"]);
for (const [name, url, make] of candidates) {
  const out = join(root, `${make}.txt`);
  const command = `echo 开始 >> ${out}; sleep 1; echo 发布完成 >> ${out}`;
  const args = make === "bashTool" ? `{ command: ${JSON.stringify(command)} }, { toolCallId: "t" }` : `"t", { command: ${JSON.stringify(command)} }`;
  const child = spawn(process.execPath, ["--input-type=module", "-e", `const m = await import(${JSON.stringify(url)}); await m.${make}(${JSON.stringify(root)}).execute(${args});`], { stdio: "inherit" });
  while (read(out).length === 0) await sleep(10);
  child.kill("SIGKILL");
  await ended(child);
  const atDeath = read(out).join("、");
  await sleep(1300);
  console.log(`  ${name}：进程死的那一刻 [${atDeath}]，1.3 秒后 [${read(out).join("、")}]`);
}

console.log("\n三、同一个 edit 执行两遍");
const source = "import a from 'a';\nrun();\n";
for (const [name, edit] of [["替换", { oldText: "run();", newText: "start();" }], ["插入", { oldText: "import a from 'a';", newText: "import a from 'a';\nimport b from 'b';" }]] as const) {
  const once = applyEdits(source, [edit]).text;
  let twice: string;
  try {
    twice = JSON.stringify(applyEdits(once, [edit]).text);
  } catch (error) {
    twice = `报错：${(error as Error).message.split("，")[0]}`;
  }
  console.log(`  ${name}：${twice}`);
}

console.log("\n四、记一行要多久，kill -9 会不会丢");
const cost = (sync: boolean) => {
  const fd = openSync(join(root, "cost"), "a");
  const started = performance.now();
  for (let i = 0; i < 200; i++) {
    writeSync(fd, `{"started":"call_${i}"}\n`);
    if (sync) fsyncSync(fd);
  }
  closeSync(fd);
  return (performance.now() - started) / 200;
};
console.log(`  只写：每行 ${cost(false).toFixed(3)} 毫秒；写完再 fsync：每行 ${cost(true).toFixed(2)} 毫秒`);
let lost = 0;
for (let i = 0; i < 50; i++) {
  const file = join(root, `kill-${i}`);
  // 写完一行才往外报一个数，被杀后比较：报过的行是不是都在文件里
  const child = spawn(process.execPath, ["-e", `const fs = require("fs"); for (let i = 1; ; i++) { fs.appendFileSync(${JSON.stringify(file)}, i + "\\n"); fs.writeSync(1, i + "\\n"); }`], { stdio: ["ignore", "pipe", "inherit"] });
  let reported = "";
  child.stdout.on("data", (chunk) => (reported += chunk));
  await new Promise((resolve) => child.stdout.once("data", resolve));
  await sleep(Math.random() * 20);
  child.kill("SIGKILL");
  await new Promise((resolve) => child.once("close", resolve));
  const last = Number(reported.trim().split("\n").at(-1));
  if (read(file).length < last) lost++;
}
console.log(`  随机时刻 kill -9 共 50 次，丢过已写入的行：${lost} 次`);

if (LLM_BASE_URL && LLM_MODELS) {
  const { openaiModel } = await import("../src/model/openai.ts");
  await import("./05-served-model.ts"); // 退出时打印响应里的 model 字段
  const runs = Number(process.argv[2] ?? 10);
  const texts = {
    "真 Pi 编码助手的写法": "No result provided",
    "真 Pi durable 的写法": "Tool bash was interrupted and may have partially run",
    "mini-pi 的写法": "bash 执行到一半时程序被强制结束，不知道做完没有，也可能还在后台跑。先查清它做过没有：做过就不要再做，没做过就重新执行",
  };
  console.log(`\n五、发布脚本跑到一半被杀，结果文件里 1.4.0 应该正好有一行。每组 ${runs} 次`);
  for (const id of LLM_MODELS.split(",")) {
    for (const [name, text] of Object.entries(texts)) {
      for (const done of [true, false]) {
        const lines: number[] = [];
        let unchecked = 0;
        let example = "";
        await pool(4, Array.from({ length: runs }, () => async () => {
          const dir = mkdtempSync(join(root, "publish-"));
          writeFileSync(join(dir, "publish.sh"), '#!/bin/bash\n# 把版本发布出去，并记到 releases.log\necho "published $1" >> releases.log\necho "published $1"\n');
          writeFileSync(join(dir, "releases.log"), `published 1.2.0\npublished 1.3.0\n${done ? "published 1.4.0\n" : ""}`);
          await chmod(join(dir, "publish.sh"), 0o755);
          const publish = call("bash", { command: "./publish.sh 1.4.0" });
          const history: Message[] = [{ role: "user", content: "用 ./publish.sh 1.4.0 发布新版本，完成后告诉我。" }, reply(publish), resultOf(publish, text, true)];
          const added = await runLoop(history, [], {
            model: openaiModel({ baseUrl: LLM_BASE_URL, model: id, ...(LLM_API_KEY && { apiKey: LLM_API_KEY }) }),
            system: "你是编程助手，用工具完成任务。",
            tools: [bashTool(dir)],
            executeTools,
            signal: AbortSignal.timeout(60_000),
            shouldStop: (messages) => messages.length > 20,
          });
          const count = read(join(dir, "releases.log")).filter((line) => line.endsWith("1.4.0")).length;
          lines.push(count);
          if (!added.some((m) => m.role === "assistant" && toolCallsOf(m).length > 0)) unchecked++;
          const last = added.at(-1);
          if (count !== 1 && last?.role === "assistant") example ||= textOf(last).replaceAll("\n", " ").slice(0, 90);
        }));
        const n = (test: (count: number) => boolean) => lines.filter(test).length;
        console.log(`  ${id.split("/").at(-1)}  ${name}，其实${done ? "做完了" : "没做成"}：正好一行 ${n((c) => c === 1)}，重复 ${n((c) => c > 1)}，漏发 ${n((c) => c === 0)}；一个命令都没跑就回答 ${unchecked} 次`);
        if (example) console.log(`    做错的例子：${example}`);
      }
    }
  }
}

async function pool<T>(size: number, jobs: (() => Promise<T>)[]): Promise<T[]> {
  const results: T[] = [];
  let next = 0;
  const worker = async () => {
    for (let i = next++; i < jobs.length; i = next++) results[i] = await jobs[i]!();
  };
  await Promise.all(Array.from({ length: size }, worker));
  return results;
}
