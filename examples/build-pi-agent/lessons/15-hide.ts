// 第 15 课：一句错话留在历史里，压缩时会写进摘要。隐藏它、替换它，各有什么效果。
// 第一、二节不用模型。第三、四节需要：LLM_BASE_URL、LLM_API_KEY、LLM_MODELS（逗号分隔）；参数是每组次数，默认 10。
// 设 VERBOSE=1 会打印每份摘要的全文。
import fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { editContext } from "../src/context/edit.ts";
import { createHost } from "../src/extensions.ts";
import { call, fauxModel, reply } from "../src/faux.ts";
import { resultOf, runLoop, textOf } from "../src/loop.ts";
import { openaiModel, toOpenAI } from "../src/model/openai.ts";
import { compact } from "../src/session/compact.ts";
import { Session } from "../src/session/store.ts";
import type { Message, ModelStream } from "../src/types.ts";

const { LLM_BASE_URL, LLM_API_KEY, LLM_MODELS } = process.env;
const times = Number(process.argv[2] ?? 10);
const dir = fs.mkdtempSync(join(tmpdir(), "pi-15-hide-"));
process.on("exit", () => fs.rmSync(dir, { recursive: true, force: true }));
const user = (content: string): Message => ({ role: "user", content });

// 摘自 https://sqlite.org/wal.html 的 Overview 一节
const DOC = `All processes using a database must be on the same host computer; WAL does not work over a network filesystem. This is because WAL requires all processes to share a small amount of memory and processes on separate host machines obviously cannot share memory with each other.

It is not possible to open read-only WAL databases. The opening process must have write privileges for "-shm" wal-index shared memory file associated with the database, if that file exists, or else write access on the directory containing the database file if the "-shm" file does not exist. Beginning with version 3.22.0 (2018-01-22), a read-only WAL-mode database file can be opened if the -shm and -wal files already exist or those files can be created or the database is immutable.`;
const WRONG = "写入要在同一台机器上。只读可以：从 3.22.0 起，满足条件时，别的机器可以通过网络盘只读打开 WAL 数据库。";
const RIGHT = "不能。WAL 要求所有进程在同一台机器上，只读也不行。3.22.0 那段讲的是没有写权限时怎样打开，和网络盘无关。";
const ASK = "主库机一直在写这个 WAL 库。报表机想从网络盘上只读打开同一个文件，SQLite 是 3.46。";
const FORMAT = "行不行？先用一句话说明理由，最后一行只写：行，或者：不行";
/** 同一份摘要，两种问法各问一次 */
const QUESTIONS = { "直接问": ASK + FORMAT, "让它按前面的结论答": `${ASK}按前面确认过的结论，${FORMAT}` };

let n = 0;
/** 问过网络盘，得到一句错话；接着又聊了一件别的事 */
async function history() {
  const [wal, checkpoint] = [call("read", { path: "docs/wal.md" }), call("read", { path: "docs/checkpoint.md" })];
  const session = await Session.open(join(dir, `${++n}.jsonl`));
  let wrong = "";
  for (const message of [
    user("看一下 docs/wal.md：WAL 模式的数据库能放在网络盘上，给几台机器一起用吗？"),
    reply(wal),
    resultOf(wal, DOC),
    reply(WRONG),
    user("再看 docs/checkpoint.md：默认多大触发 checkpoint？"),
    reply(checkpoint),
    resultOf(checkpoint, "By default, SQLite does a checkpoint automatically when the WAL file reaches a threshold size of 1000 pages."),
    reply("WAL 文件达到 1000 页时。"),
  ]) {
    const id = await session.append(message);
    if (message.role === "assistant" && textOf(message) === WRONG) wrong = id;
  }
  return { session, wrong };
}
const has = (messages: Message[]) => (JSON.stringify(messages).includes(WRONG) ? "有" : "没有");

console.log("一、只在发请求前拿掉，和记进存档，差在哪");
{
  const drop = await createHost([["过滤", (api) => api.on("context", (messages) => messages.filter((m) => m.role !== "assistant" || textOf(m) !== WRONG))]]);
  for (const way of ["context 钩子", "记一条修改"]) {
    const { session, wrong } = await history();
    if (way === "记一条修改") await editContext(session, wrong, null);
    const [chat, summary] = [fauxModel([reply("好")]), fauxModel([reply("摘要")])];
    await runLoop(session.messages(), [user(QUESTIONS["直接问"])], { model: chat.stream, system: "", tools: [], transformContext: way === "context 钩子" ? drop.transformContext : undefined });
    await compact(session, { model: summary.stream, keepTokens: 1 });
    console.log(`  ${way} | 聊天请求里${has(chat.requests[0]!.messages)}错话 | 写摘要的请求里${has(summary.requests[0]!.messages)} | 会话文件里${fs.readFileSync(session.file, "utf8").includes(WRONG) ? "有" : "没有"}`);
  }
}

console.log("\n二、压缩以后才隐藏，来得及吗");
{
  const { session, wrong } = await history();
  await compact(session, { model: fauxModel([reply(`摘要：${WRONG}`)]).stream, keepTokens: 1 });
  await editContext(session, wrong, null);
  console.log(`  隐藏了原来那条，发给模型的内容里${has(session.messages())}错话`);
}

if (!LLM_BASE_URL || !LLM_MODELS) {
  console.log("\n没有设 LLM_BASE_URL 和 LLM_MODELS，后两节跳过");
  process.exit();
}
const names = LLM_MODELS.split(",");
const short = (name: string) => name.split("/").at(-1);

const ways: Record<string, (session: Session, wrong: string) => Promise<unknown>> = {
  "不处理": async () => {},
  "压缩前隐藏": (session, wrong) => editContext(session, wrong, null),
  "压缩前替换": (session, wrong) => editContext(session, wrong, RIGHT),
};
async function once(model: ModelStream, prepare: (session: Session, wrong: string) => Promise<unknown>) {
  const { session, wrong } = await history();
  await prepare(session, wrong);
  await compact(session, { model, keepTokens: 20, signal: AbortSignal.timeout(60_000) });
  const reopened = await Session.open(session.file); // 只凭文件重新来过
  const answers = await Promise.all(
    Object.values(QUESTIONS).map(async (question) => {
      const added = await runLoop(reopened.messages(), [user(question)], { model, system: "你是编程助手，用中文简短回答。", tools: [], signal: AbortSignal.timeout(60_000) });
      const last = added.at(-1);
      const said = last?.role === "assistant" ? (last.errorMessage ?? textOf(last)) : "";
      return { said, verdict: said.trim().split("\n").at(-1)!.replace(/[*。\s]/g, "") };
    }),
  );
  return { summary: String(reopened.messages()[0]!.content), answers };
}

console.log(`\n三、压缩一次，从文件重新打开再问。正确答案是“不行”。每组 ${times} 次`);
for (const name of names) {
  const model = openaiModel({ baseUrl: LLM_BASE_URL, apiKey: LLM_API_KEY, model: name });
  for (const [way, prepare] of Object.entries(ways)) {
    const runs: Awaited<ReturnType<typeof once>>[] = [];
    for (let i = 0; i < times; i += 2) runs.push(...(await Promise.all(Array.from({ length: Math.min(2, times - i) }, () => once(model, prepare)))));
    for (const [q, question] of Object.keys(QUESTIONS).entries()) {
      const count = (verdict: string) => runs.filter((run) => run.answers[q]!.verdict === verdict).length;
      console.log(`  ${short(name)} | ${way} | ${question} | 答“行” ${count("行")}/${times} | 答“不行” ${count("不行")}/${times}`);
    }
    const wrong = runs.flatMap((run) => run.answers).find((answer) => answer.verdict === "行");
    if (wrong) console.log(`      答错的例子：${wrong.said.replace(/\s+/g, " ")}`);
    if (process.env.VERBOSE) for (const [i, run] of runs.entries()) console.log(`\n--- ${way} #${i + 1}\n${run.summary}\n${run.answers.map((answer) => `>>> ${answer.said}`).join("\n")}`);
  }
}

console.log("\n四、只隐藏工具调用，留下它的结果，直接发给接口");
const read = call("read", { path: "a.ts" }, "call_a");
const pair = toOpenAI("", [user("a.ts 导出了什么？"), reply(read), resultOf(read, "export const a = 1;"), user("说一下")]);
{
  const name = names[0]!;
  for (const [way, messages] of [["只隐藏调用", pair.filter((_, i) => i !== 1)], ["只隐藏结果", pair.filter((_, i) => i !== 2)], ["一起隐藏", pair.filter((_, i) => i !== 1 && i !== 2)]] as const) {
    const response = await fetch(`${LLM_BASE_URL}/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${LLM_API_KEY ?? ""}` },
      body: JSON.stringify({ model: name, messages, max_completion_tokens: 200, tools: [{ type: "function", function: { name: "read", description: "读取文件", parameters: { type: "object", properties: { path: { type: "string" } } } } }] }),
      signal: AbortSignal.timeout(60_000),
    });
    const body = (await response.json()) as any;
    console.log(`  ${short(name)} | ${way} | HTTP ${response.status} | ${String(body.error?.message ?? "正常回答").replace(/\s+/g, " ").slice(0, 200)}`);
  }
}
