// 第 13 课：同两个问题，一次自动注入检索结果，一次把检索做成工具，比较调用次数和 token。
import { fauxAssistantMessage, fauxToolCall, type Message } from "@earendil-works/pi-ai";
import { searchDocs } from "../src/corpus.ts";
import { lastText, runLoop } from "../src/loop.ts";
import { inputTokens, lessonModel } from "../src/model.ts";
import { readTool, searchTool } from "../src/tools.ts";

const questions = [
  { ask: "WAL mode over a network filesystem: possible?", script: ["search", "read", "No (wal-overview)."] },
  { ask: "Rewrite in one short sentence: 'The meeting was moved from Monday to Tuesday because of the holiday.'", script: ["The holiday moved Monday's meeting to Tuesday."] },
];
const system = "Answer in one sentence. For SQLite facts rely only on the documents you were given or have read, and cite the id.";
const inputOf = (messages: Message[]) => messages.reduce((sum, m) => sum + (m.role === "assistant" ? inputTokens(m.usage) : 0), 0);
const callsOf = (messages: Message[]) => messages.filter((m) => m.role === "assistant").length;

for (const { ask, script } of questions) {
  console.log(`\n${ask}`);
  {
    const { models, model } = lessonModel([fauxAssistantMessage(script.at(-1) ?? "")]);
    const docs = searchDocs(ask, 2).map((doc) => `<doc id="${doc.id}">\n${doc.body}\n</doc>`).join("\n");
    const run = await runLoop({ models, model, system, goal: `${docs}\n\n${ask}`, tools: [], maxTurns: 1 });
    console.log(`  自动注入：${callsOf(run.messages)} 次调用，输入 ${inputOf(run.messages)} token → ${lastText(run.messages)}`);
  }
  {
    const { models, model } = lessonModel(
      script.map((step) =>
        step === "search" ? fauxAssistantMessage(fauxToolCall("search_docs", { query: "WAL network filesystem" }), { stopReason: "toolUse" })
        : step === "read" ? fauxAssistantMessage(fauxToolCall("read_doc", { id: "wal-overview" }), { stopReason: "toolUse" })
        : fauxAssistantMessage(step)),
    );
    const run = await runLoop({ models, model, system, goal: ask, tools: [searchTool, readTool], maxTurns: 6 });
    console.log(`  做成工具：${callsOf(run.messages)} 次调用，输入 ${inputOf(run.messages)} token → ${lastText(run.messages)}`);
  }
}
