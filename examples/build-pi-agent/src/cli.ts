// 命令行入口：读参数和环境变量，把各个模块接起来。
import { createHash } from "node:crypto";
import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { parseArgs } from "node:util";
import { Agent } from "./agent.ts";
import { loadSkills } from "./context/skills.ts";
import { buildSystemPrompt } from "./context/system-prompt.ts";
import { createExecutor } from "./execute.ts";
import { loadExtensions } from "./extensions.ts";
import { anthropicModel } from "./model/anthropic.ts";
import { openaiModel } from "./model/openai.ts";
import { withRetry } from "./model/retry.ts";
import { interactive } from "./modes/interactive.ts";
import { jsonMode } from "./modes/json.ts";
import { takeOverStdout } from "./modes/jsonl.ts";
import { printMode } from "./modes/print.ts";
import { rpcMode } from "./modes/rpc.ts";
import { compact, estimateTokens, shouldCompact } from "./session/compact.ts";
import { Session } from "./session/store.ts";
import { bashTool } from "./tools/bash.ts";
import { editTool } from "./tools/edit.ts";
import { readTool } from "./tools/read.ts";
import { writeTool } from "./tools/write.ts";

const HELP = `用法：node src/cli.ts [选项] [任务]
  -p, --print        跑完一个任务，只输出最后的回答
  --mode json|rpc    输出 JSON 事件流；或从标准输入收命令
  -c, --continue     接着这个目录里最近一次的会话
  --session <文件>   指定会话文件
  -e, --extension <文件>  加载一个扩展，可以写多次。扩展和本程序权限相同，只加载你看过的
不带选项就进入交互界面。

环境变量：LLM_BASE_URL、LLM_API_KEY、LLM_MODEL（必填前后两个）
  LLM_API       openai（默认）或 anthropic
  LLM_CONTEXT   模型的上下文窗口，默认 128000 token
  MINI_PI_DIR   会话存在哪里，默认 ~/.mini-pi`;

async function main(): Promise<number> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      print: { type: "boolean", short: "p" },
      mode: { type: "string" },
      continue: { type: "boolean", short: "c" },
      session: { type: "string" },
      extension: { type: "string", short: "e", multiple: true, default: [] },
      help: { type: "boolean", short: "h" },
    },
  });
  if (values.help) return console.log(HELP), 0;
  const mode = values.mode ?? (values.print ? "print" : "interactive");
  if (!["print", "json", "rpc", "interactive"].includes(mode)) throw new Error(`没有 ${mode} 这种模式`);
  const prompt = positionals.join(" ");
  if ((mode === "print" || mode === "json") && !prompt) throw new Error("需要写上任务");
  if (mode === "interactive" && !process.stdin.isTTY) throw new Error("交互界面需要终端。在脚本里用 -p 或 --mode");

  // 先接管标准输出，再加载别的东西：它们随手的 console.log 就不会混进协议
  const output = mode === "interactive" ? undefined : takeOverStdout(() => agent.abort());

  const { LLM_BASE_URL: baseUrl, LLM_API_KEY: apiKey, LLM_MODEL: modelName, LLM_API = "openai", LLM_CONTEXT = "128000" } = process.env;
  if (!baseUrl || !modelName) throw new Error("需要环境变量 LLM_BASE_URL 和 LLM_MODEL");
  const model = withRetry((LLM_API === "anthropic" ? anthropicModel : openaiModel)({ baseUrl, apiKey, model: modelName }));

  const cwd = process.cwd();
  const session = await Session.open(values.session ?? sessionFile(cwd, values.continue ?? false));
  const host = await loadExtensions(values.extension);
  const builtin = [readTool(cwd), editTool(cwd), writeTool(cwd), bashTool(cwd)];
  const clash = host.tools.find((tool) => builtin.some(({ name }) => name === tool.name));
  if (clash) throw new Error(`扩展注册的 ${clash.name} 和自带的工具重名`);
  const tools = [...builtin, ...host.tools];
  const skills = await loadSkills(join(cwd, ".pi", "skills"));

  const agent: Agent = new Agent({
    model,
    tools,
    system: await buildSystemPrompt({ cwd, tools, skills }),
    executeTools: createExecutor(host),
    messages: session.messages(),
    // 发给模型的以存档为准：存档在每条消息结束时就写好了，压缩过的部分在那里已经换成摘要
    transformContext: async () => {
      const used = session.messages().reduce((sum, message) => sum + estimateTokens(message), 0);
      if (shouldCompact(used, Number(LLM_CONTEXT))) await compact(session, { model });
      return host.transformContext(session.messages());
    },
  });
  agent.subscribe(async (event) => {
    if (event.type === "message_end") await session.append(event.message);
  });

  // 被要求退出时先取消，让正在跑的命令有机会被清理
  for (const [signal, code] of [["SIGTERM", 143], ["SIGHUP", 129], ["SIGINT", 130]] as const) {
    process.once(signal, () => {
      agent.abort();
      void agent.waitForIdle().then(() => process.exit(code));
    });
  }

  if (mode === "print") return printMode(agent, prompt, output!);
  if (mode === "json") return jsonMode(agent, prompt, output!);
  if (mode === "rpc") return rpcMode(agent, process.stdin, output!);
  await interactive(agent, { input: process.stdin, output: process.stdout });
  if (session.leaf) console.log(`会话在 ${session.file}`);
  return 0;
}

function sessionFile(cwd: string, resume: boolean): string {
  const key = `${basename(cwd)}-${createHash("sha256").update(cwd).digest("hex").slice(0, 8)}`;
  const dir = join(process.env.MINI_PI_DIR ?? join(homedir(), ".mini-pi"), key);
  const latest = resume && existsSync(dir) ? readdirSync(dir).filter((name) => name.endsWith(".jsonl")).sort().at(-1) : undefined;
  return join(dir, latest ?? `${new Date().toISOString().replaceAll(":", "-")}.jsonl`);
}

try {
  // 所有写入都等过回调，这里才能放心退出
  process.exit(await main());
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
