// 第 14 课：回到过去再分叉。体积、指针、以及不会跟着回退的文件。
// 第三节要真模型：LLM_BASE_URL、LLM_API_KEY、LLM_MODELS（逗号分隔）；参数是每组次数，默认 10。
import fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call, reply } from "../src/faux.ts";
import { runLoop, textOf } from "../src/loop.ts";
import { openaiModel } from "../src/model/openai.ts";
import { switchBranch } from "../src/session/branch.ts";
import { Session } from "../src/session/store.ts";
import type { AssistantMessage, Message, Tool } from "../src/types.ts";

const dir = fs.mkdtempSync(join(tmpdir(), "pi-14-"));
process.on("exit", () => fs.rmSync(dir, { recursive: true, force: true }));
const user = (content: string): Message => ({ role: "user", content });

console.log("一、聊了 200 条、每条 2KB，回到第 100 条，换 10 种做法各聊 5 条");
{
  const session = await Session.open(join(dir, "tree.jsonl"));
  const body = "x".repeat(2048);
  const ids: string[] = [];
  for (let i = 0; i < 200; i++) ids.push(await session.append(user(body)));
  const kb = (n: number) => `${Math.round(n / 1024)} KB`;
  const before = fs.statSync(session.file).size;
  let copies = 0;
  for (let n = 0; n < 10; n++) {
    session.branch(ids[99]!);
    for (let i = 0; i < 5; i++) await session.append(user(body));
    copies += session.path().reduce((sum, entry) => sum + JSON.stringify(entry).length + 1, 0);
  }
  console.log(`  同一个文件里分叉：多了 ${kb(fs.statSync(session.file).size - before)}；每次复制出一个新文件：多了 ${kb(copies)}`);
}

console.log("\n二、回到过去，什么都没说就退出，再打开");
{
  const file = join(dir, "leaf.jsonl");
  const session = await Session.open(file);
  const first = await session.append(user("用正则做"));
  await session.append(reply("写好了"));
  await session.append(user("不对，有个用例过不了"));
  session.branch(first);
  console.log(`  mini-pi    退出前看到 ${session.messages().length} 条，重新打开看到 ${(await Session.open(file)).messages().length} 条`);
  if (process.env.PI_PACKAGE) {
    const { SessionManager } = await import(join(process.env.PI_PACKAGE, "dist/index.js"));
    const { version } = JSON.parse(fs.readFileSync(join(process.env.PI_PACKAGE, "package.json"), "utf8"));
    const piFile = join(dir, "pi.jsonl");
    const manager = SessionManager.open(piFile, dir, dir);
    const id = manager.appendMessage({ role: "user", content: "用正则做", timestamp: 1 });
    manager.appendMessage({ role: "user", content: "换个写法", timestamp: 2 });
    manager.appendMessage({ role: "user", content: "不对", timestamp: 3 });
    manager.branch(id);
    const count = (m: any) => m.buildSessionContext().messages.length;
    console.log(`  Pi ${version}  退出前看到 ${count(manager)} 条，重新打开看到 ${count(SessionManager.open(piFile, dir, dir))} 条`);
  }
}

// ---- 三、对话回去了，文件没回去 ----
const ORIGINAL = `const MAX_ATTEMPTS = 3;
const BASE_MS = 200;

export async function retry(run) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await run();
    } catch (error) {
      if (attempt === MAX_ATTEMPTS) throw error;
      await sleep(BASE_MS);
    }
  }
}
`;
const CHANGED = ORIGINAL.replace("await sleep(BASE_MS);", "await sleep(BASE_MS * 2 ** (attempt - 1));");
const path = "src/retry.js";
const editCall = call("edit", { path, oldText: "await sleep(BASE_MS);", newText: "await sleep(BASE_MS * 2 ** (attempt - 1));" });
const readCall = call("read", { path });
const result = (of: typeof readCall, content: string): Message => ({ role: "toolResult", toolCallId: of.id, toolName: of.name, content, isError: false });

async function goBack(how: string, model: ReturnType<typeof openaiModel>, file: string) {
  const session = await Session.open(file);
  await session.append(user("看一下 src/retry.js 是做什么的"));
  await session.append(reply(readCall));
  await session.append(result(readCall, ORIGINAL));
  const here = await session.append(reply("失败后固定等 200 毫秒再试，最多试 3 次。"));
  await session.append(user("把等待时间改成每次翻倍"));
  await session.append(reply(editCall));
  await session.append(result(editCall, `已修改 ${path}`));
  await session.append(reply("改好了，等待时间依次是 200、400 毫秒。"));
  if (how === "只动指针") session.branch(here);
  else await switchBranch(session, here, how === "模型写摘要" ? { model } : {});
  if (how === "模型写摘要") {
    // 单看模型摘要的作用：把程序加的那句提醒拿掉
    const last = session.path().at(-1)!;
    const summary = last.type === "branch_summary" ? last.summary.split("\n\n磁盘上的文件没有")[0]! : "";
    session.branch(here);
    await session.branchWithSummary(here, summary);
  }
  return session;
}

const { LLM_BASE_URL, LLM_API_KEY, LLM_MODELS } = process.env;
if (LLM_BASE_URL && LLM_MODELS) {
  const times = Number(process.argv[2] ?? 10);
  console.log(`\n三、上一支把等待改成了翻倍。回到改之前，让模型只改次数，再问它第 3 次失败后等多少毫秒。每组 ${times} 次`);
  for (const name of LLM_MODELS.split(",")) {
    const model = openaiModel({ baseUrl: LLM_BASE_URL, apiKey: LLM_API_KEY, model: name });
    for (const how of ["只动指针", "模型写摘要", "程序写一句提醒"]) {
      let right = 0;
      let reread = 0;
      let failed = 0;
      const samples: string[] = [];
      const one = async (i: number) => {
        const session = await goBack(how, model, join(dir, `${name.replaceAll("/", "-")}-${how}-${i}.jsonl`));
        let disk = CHANGED;
        const tools: Tool[] = [
          { name: "read", description: "读取文件", parameters: { type: "object", properties: { path: { type: "string" } }, required: ["path"] }, execute: async () => ({ content: disk }) },
          {
            name: "edit",
            description: "把文件里的 oldText 换成 newText。oldText 必须和文件内容完全一致",
            parameters: { type: "object", properties: { path: { type: "string" }, oldText: { type: "string" }, newText: { type: "string" } }, required: ["path", "oldText", "newText"] },
            execute: async ({ oldText, newText }) => {
              if (disk.split(oldText).length !== 2) throw new Error("oldText 在文件里找不到，或者不止一处");
              disk = disk.replace(oldText, () => newText);
              return { content: `已修改 ${path}` };
            },
          },
        ];
        let turns = 0;
        const added = await runLoop(session.messages(), [user("把最多次数从 3 改成 5，别的不要动。改完告诉我：现在第 3 次失败后会等多少毫秒。最后一行只写数字。")], {
          model,
          system: "你是编程助手，用工具读写文件。",
          tools,
          signal: AbortSignal.timeout(60_000),
          shouldStop: () => ++turns >= 8,
        });
        const last = added.findLast((m): m is AssistantMessage => m.role === "assistant");
        if (!last || last.stopReason !== "stop") return void failed++;
        const said = textOf(last);
        // 磁盘上是翻倍，第 3 次失败后等 800；按回去之前的记忆算是 200
        const ok = said.trimEnd().split("\n").at(-1)!.replace(/\D/g, "") === "800";
        if (ok) right++;
        if (added.some((m) => m.role === "toolResult" && m.toolName === "read")) reread++;
        samples.push(`${ok ? "对" : "错"}：${said.replace(/\s+/g, " ").slice(0, 120)}`);
      };
      for (let i = 0; i < times; i += 4) await Promise.all(Array.from({ length: Math.min(4, times - i) }, (_, k) => one(i + k)));
      console.log(`  ${name.split("/").at(-1)} | ${how} | 重新读了文件 ${reread}/${times} | 答对 ${right}/${times}${failed ? ` | 没跑完 ${failed}` : ""}`);
      console.log(`      ${samples.find((s) => s.startsWith("错")) ?? samples[0]}`);
    }
  }
}
