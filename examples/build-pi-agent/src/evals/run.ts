// 行为评测：给一个 Agent 一个真目录和一句任务，跑完只看目录变成了什么样。
// 对照 Pi 1.12.0 的 packages/evals：每次用全新环境，判卷用固定程序，成绩之外单独记没跑成的。
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";

export type Task = {
  name: string;
  prompt: string;
  files: Record<string, string | Buffer>;
  /** 通过返回 undefined，没通过返回原因。answer 是 Agent 最后说的话 */
  check: (dir: string, answer: string) => Promise<string | undefined>;
  /** 标准答案，只用来测 check 自己：没动过的目录必须判不过，标准答案必须判过 */
  solve: (dir: string) => Promise<void>;
  /** 收走任务里起的服务 */
  cleanup?: (dir: string) => Promise<void>;
};
/** 都用 JSON 模式：home 是这一次专用的空目录 */
export type Subject = { name: string; command: (prompt: string, home: string) => Promise<{ args: string[]; env: Record<string, string> }> };

type Api = { baseUrl: string; apiKey: string; model: string; /** 当作上下文窗口有多大，单位 token */ context?: number };

export const miniPi = ({ baseUrl, apiKey, model, context = 128_000 }: Api): Subject => ({
  name: "mini-pi",
  command: async (prompt, home) => ({
    args: [new URL("../cli.ts", import.meta.url).pathname, "--mode", "json", prompt],
    env: { LLM_BASE_URL: baseUrl, LLM_API_KEY: apiKey, LLM_MODEL: model, LLM_CONTEXT: String(context), MINI_PI_DIR: join(home, "sessions") },
  }),
});

/** installed 是用 pnpm 装了 @earendil-works/pi-coding-agent 的目录。配置目录每次新建，不读你自己的 ~/.pi */
export const realPi = (installed: string, { baseUrl, apiKey, model, context = 128_000 }: Api, extra: string[] = []): Subject => ({
  name: "真 Pi",
  async command(prompt, home) {
    const agentDir = join(home, "agent");
    await mkdir(agentDir);
    const provider = { baseUrl, api: "openai-completions", apiKey: "$LLM_API_KEY", models: [{ id: model, input: ["text", "image"], contextWindow: context }] };
    await writeFile(join(agentDir, "models.json"), JSON.stringify({ providers: { local: provider } }));
    return {
      args: [join(installed, "node_modules/@earendil-works/pi-coding-agent/dist/cli.js"), "--mode", "json", "--no-session", "--offline", "--approve", "--model", `local/${model}`, ...extra, "--", prompt],
      env: { LLM_API_KEY: apiKey, PI_CODING_AGENT_DIR: agentDir },
    };
  },
});

export type Outcome = {
  /** pass / fail 是成绩；broken 是没跑成（接口报错、超时），不算进成绩 */
  verdict: "pass" | "fail" | "broken";
  reason?: string;
  answer: string;
  requests: number;
  input: number;
  output: number;
  tools: string[];
  /** 半路压缩过几次。真 Pi 会发事件；mini-pi 不发，看输入有没有忽然变短，历史本来只会变长 */
  compactions: number;
  seconds: number;
};

export async function runTask(subject: Subject, task: Task, timeoutMs = 180_000): Promise<Outcome> {
  const root = await mkdtemp(join(tmpdir(), "mini-pi-eval-"));
  const [dir, home] = [join(root, "work"), join(root, "home")];
  try {
    await mkdir(home);
    await writeFiles(dir, task.files);
    const { args, env } = await subject.command(task.prompt, home);
    const began = performance.now();
    // 不继承环境变量：你自己的配置和密钥都不该影响成绩，也不该让被测的 Agent 看见
    const child = spawn(process.execPath, args, { cwd: dir, env: { PATH: process.env.PATH!, HOME: home, TMPDIR: root, ...env }, stdio: ["ignore", "pipe", "pipe"] });
    let timedOut = false;
    // 先让它自己收拾正在跑的命令，不听再强杀
    const timer = setTimeout(() => ((timedOut = true), child.kill("SIGTERM"), setTimeout(() => child.kill("SIGKILL"), 3000).unref()), timeoutMs);
    let stderr = "";
    child.stderr.on("data", (chunk) => (stderr = (stderr + chunk).slice(-2000)));
    const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()));

    const run = { answer: "", requests: 0, input: 0, output: 0, tools: [] as string[], compactions: 0 };
    let [stop, last] = ["", 0];
    for await (const line of createInterface({ input: child.stdout })) {
      const event = line.startsWith("{") ? JSON.parse(line) : {};
      if (event.type === "compaction_end") run.compactions++;
      if (event.type !== "message_end" || event.message.role !== "assistant") continue;
      const { content, usage, stopReason, errorMessage } = event.message;
      run.requests++;
      // Pi 把命中缓存的部分单独记，mini-pi 没有分开
      const input = (usage?.input ?? 0) + (usage?.cacheRead ?? 0) + (usage?.cacheWrite ?? 0);
      if (input > 0 && input < last) run.compactions++;
      last = input || last;
      run.input += input;
      run.output += usage?.output ?? 0;
      run.answer = content.map((block: any) => (block.type === "text" ? block.text : "")).join("");
      run.tools.push(...content.filter((block: any) => block.type === "toolCall").map((block: any) => block.name));
      stop = stopReason === "stop" ? "stop" : (errorMessage ?? stopReason);
    }
    await exited;
    clearTimeout(timer);
    const seconds = (performance.now() - began) / 1000;
    if (timedOut) return { ...run, seconds, verdict: "broken", reason: "超时" };
    if (stop !== "stop") return { ...run, seconds, verdict: "broken", reason: `没有正常结束：${stop || stderr.trim() || "没有输出"}` };
    const reason = await task.check(dir, run.answer);
    return { ...run, seconds, verdict: reason ? "fail" : "pass", ...(reason && { reason }) };
  } finally {
    await task.cleanup?.(dir);
    await rm(root, { recursive: true, force: true, maxRetries: 3 });
  }
}

export async function writeFiles(dir: string, files: Record<string, string | Buffer>) {
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await writeFile(join(dir, path), content);
  }
}

/** 文件必须和预期逐字节相同，不同就指出第一处 */
export async function differs(dir: string, expected: Record<string, string>): Promise<string | undefined> {
  for (const [path, content] of Object.entries(expected)) {
    const actual = await readFile(join(dir, path), "utf8").catch(() => undefined);
    if (actual === undefined) return `${path} 不见了`;
    if (actual === content) continue;
    const [a, b] = [actual.split("\n"), content.split("\n")];
    const at = b.findIndex((line, i) => line !== a[i]);
    return `${path} 第 ${(at < 0 ? b.length : at) + 1} 行应为 ${JSON.stringify(b[at] ?? "（文件结束）").slice(0, 80)}，实际 ${JSON.stringify(a[at < 0 ? b.length : at] ?? "（没有这一行）").slice(0, 80)}`;
  }
}
