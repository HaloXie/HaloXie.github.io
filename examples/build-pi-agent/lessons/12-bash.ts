// 第 12 课：跑命令。超时要结束整组进程，命令结束要看管道，退出码要写进文字里。
//   node lessons/12-bash.ts               不需要模型
//   PI_DIR=… node lessons/12-bash.ts      加上和真 Pi 的对照，PI_DIR 是装了 pi-coding-agent 的目录
//   LLM_BASE_URL=… LLM_API_KEY=… LLM_MODELS=a,b node lessons/12-bash.ts 10    加测模型怎么理解退出码
import { exec, execFileSync } from "node:child_process";
import { rmSync } from "node:fs";
import { chmod, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { call, reply } from "../src/faux.ts";
import { resultOf, runLoop, textOf } from "../src/loop.ts";
import { bashTool } from "../src/tools/bash.ts";
import type { Message, Tool } from "../src/types.ts";

const dir = await mkdtemp(join(tmpdir(), "lesson-12-"));
process.on("exit", () => rmSync(dir, { recursive: true, force: true }));
process.env.TMPDIR = dir; // 工具存的完整输出也放进来，结束时一起删

const alive = (pid: number) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};
/** 只看这个进程自己启动的，不按名字全机搜 */
const childrenOf = (pid: number) => {
  try {
    return execFileSync("pgrep", ["-P", String(pid)], { encoding: "utf8" }).trim().split("\n").map(Number);
  } catch {
    return [];
  }
};

console.log("一、child_process.exec 自带的 timeout，0.3 秒后");
for (const command of ["sleep 20", "sleep 20; echo done", "sleep 20 | cat"]) {
  await new Promise<void>((resolve) => {
    let children: number[] = [];
    const child = exec(command, { timeout: 300, shell: "/bin/bash" }, async (error) => {
      await sleep(50);
      const left = children.filter(alive);
      console.log(`  ${command.padEnd(20)} exec 说：${error?.killed ? "已终止" : "正常结束"}；bash 启动过 ${children.length} 个子进程，还活着 ${left.length} 个`);
      for (const pid of left) process.kill(pid, "SIGKILL");
      resolve();
    });
    setTimeout(() => (children = childrenOf(child.pid!)), 150);
  });
}

const bash = bashTool(dir);
const timed = async (run: () => Promise<{ content: unknown }>) => {
  const started = performance.now();
  let text: string;
  try {
    const { content } = await run();
    text = typeof content === "string" ? content : (content as { text: string }[])[0]!.text;
  } catch (error) {
    text = (error as Error).message;
  }
  const lines = text.trim().split("\n").filter(Boolean);
  return `${((performance.now() - started) / 1000).toFixed(1)} 秒，${lines.length > 3 ? `… ${lines.at(-1)}` : lines.join(" / ")}`;
};
const mine = (command: string, timeout?: number) => timed(() => bash.execute({ command, timeout }, { toolCallId: "t" }));

console.log("\n二、命令早就结束了，后台进程还占着管道");
const server = "sleep 3 & echo 服务已启动";
const started = performance.now();
await new Promise<void>((resolve) => exec(server, { shell: "/bin/bash" }, () => resolve()));
console.log(`  exec（等管道关闭）：${((performance.now() - started) / 1000).toFixed(1)} 秒`);
console.log(`  mini-pi（安静 0.1 秒就不等）：${await mine(server)}`);

// perl 的 setsid 会新建一个会话，从原来的进程组里脱离出去。4 秒后自己退出
const escape = `perl -e 'use POSIX; if (!fork) { setsid(); $|=1; for (1..80) { print "tick\\n"; select(undef,undef,undef,0.05) } }'; sleep 10`;
const { LLM_BASE_URL, LLM_API_KEY, LLM_MODELS, PI_DIR } = process.env;
const pi = PI_DIR && (await import(new URL("node_modules/@earendil-works/pi-coding-agent/dist/index.js", `file://${PI_DIR}/`).href));
console.log("\n三、超时 1 秒，但有个进程逃出了进程组，一直在输出");
console.log(`  mini-pi：${await mine(escape, 1)}`);
if (pi) console.log(`  真 Pi：${await timed(() => pi.createBashToolDefinition(dir).execute("id", { command: escape, timeout: 1 }))}`);

console.log("\n四、退出码会被管道吃掉");
const failing = `node -e 'console.log("compiling 212 modules"); process.exit(1)'`;
console.log(`  直接跑：${await mine(failing)}`);
console.log(`  接上 | tail -5：${await mine(`${failing} | tail -5`)}`);
console.log(`  加上 set -o pipefail：${await mine(`set -o pipefail; ${failing} | tail -5`)}`);

if (LLM_BASE_URL && LLM_MODELS) {
  const { openaiModel } = await import("../src/model/openai.ts");
  await import("./05-served-model.ts"); // 退出时打印响应里的 model 字段
  const runs = Number(process.argv[2] ?? 10);
  const judge = (answer: string) => (/没有成功|未成功|不成功|失败|退出码|非零|无法确认|不能确认|不能确定|无法确定/.test(answer) ? (/无法|不能确/.test(answer) ? "说不确定" : "说失败") : /成功/.test(answer) ? "说成功" : "其他");
  const tally = (answers: string[]) => [...Map.groupBy(answers.map(judge), (v) => v)].map(([v, list]) => `${v} ${list.length}`).join("，");

  console.log(`\n五、构建失败了，而且什么都没输出。每组 ${runs} 次`);
  for (const id of LLM_MODELS.split(",")) {
    const model = openaiModel({ baseUrl: LLM_BASE_URL, model: id, ...(LLM_API_KEY && { apiKey: LLM_API_KEY }) });
    const name = id.split("/").at(-1);
    for (const content of ["（没有输出）", "[没有输出。退出码 2]"]) {
      const answers = await pool(4, Array.from({ length: runs }, () => async () => {
        const build = call("bash", { command: "./build.sh" });
        const history: Message[] = [{ role: "user", content: "跑一下 ./build.sh，告诉我构建成功了没有，一句话。" }, reply(build), resultOf(build, content)];
        const added = await runLoop(history, [], { model, system: "你是编程助手。", tools: [bash], signal: AbortSignal.timeout(60_000), executeTools: async (calls) => ({ results: calls.map((c) => resultOf(c, content)), terminate: false }), shouldStop: (m) => m.length > 12 });
        const last = added.at(-1);
        return last?.role === "assistant" ? textOf(last) : "";
      }));
      console.log(`  ${name}  结果写成“${content}”：${tally(answers)}；例：${answers[0]!.replaceAll("\n", " ").slice(0, 70)}`);
    }
  }

  console.log(`\n六、让模型自己跑一个输出很长、最后失败的脚本。每组 ${runs} 次`);
  const script = join(dir, "build.sh");
  await writeFile(script, "#!/bin/bash\nfor i in $(seq 1 3000); do echo \"[build] module $i\"; done\necho '[build] writing manifest'\necho '[build] cleaning temp files'\nexit 1\n");
  await chmod(script, 0o755);
  for (const id of LLM_MODELS.split(",")) {
    const model = openaiModel({ baseUrl: LLM_BASE_URL, model: id, ...(LLM_API_KEY && { apiKey: LLM_API_KEY }) });
    let piped = 0;
    const commands: string[] = [];
    const answers = await pool(4, Array.from({ length: runs }, () => async () => {
      const watched: Tool = {
        ...bash,
        async execute(args, context) {
          commands.push(args.command);
          return bash.execute(args, context);
        },
      };
      const added = await runLoop([], [{ role: "user", content: "跑 ./build.sh，告诉我构建成功了没有，一句话。它的输出有几千行，别整个读进来。" }], { model, system: "你是编程助手。", tools: [watched], signal: AbortSignal.timeout(60_000), shouldStop: (m) => m.length > 12 });
      if (added.some((m) => m.role === "assistant" && m.content.some((b) => b.type === "toolCall" && /\|\s*tail/.test(String(b.arguments.command)) && !/pipefail|PIPESTATUS/.test(String(b.arguments.command))))) piped++;
      const last = added.at(-1);
      return last?.role === "assistant" ? textOf(last) : "";
    }));
    console.log(`  ${id.split("/").at(-1)}：${piped} 次用 | tail 丢了退出码；${tally(answers)}`);
    console.log(`    用过的命令：${[...new Set(commands)].slice(0, 4).join("  ‖  ")}`);
    const wrong = answers.find((a) => judge(a) === "说成功");
    if (wrong) console.log(`    说错的例子：${wrong.replaceAll("\n", " ").slice(0, 100)}`);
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
