// 第 06 课：手写循环。脚本回放时第一次故意读错 id，看循环怎样靠错误信息走回来。
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";
import { lastText, runLoop } from "../src/loop.ts";
import { lessonModel } from "../src/model.ts";
import { readTool, searchTool } from "../src/tools.ts";

const use = (name: string, args: Record<string, string>) => fauxAssistantMessage(fauxToolCall(name, args), { stopReason: "toolUse" });
const { models, model } = lessonModel([
  use("search_docs", { query: "WAL network filesystem" }),
  use("read_doc", { id: "wal" }),
  use("read_doc", { id: "wal-overview" }),
  fauxAssistantMessage("不能。官方文档写明 WAL 不能跨网络文件系统使用（wal-overview）。"),
]);

const maxTurns = Number(process.argv[2] ?? 8);
const run = await runLoop({
  models,
  model,
  system: "你查 SQLite 资料回答问题。先搜索再读原文，只根据读到的内容回答，并写出文档 id。",
  goal: "三台机器共享一块网络盘，能不能用 SQLite 的 WAL 模式？",
  tools: [searchTool, readTool],
  maxTurns,
});

for (const message of run.messages) {
  if (message.role === "assistant") {
    for (const block of message.content) if (block.type === "toolCall") console.log(`→ ${block.name}(${JSON.stringify(block.arguments)})`);
  }
  if (message.role === "toolResult") {
    const [block] = message.content;
    console.log(`← ${message.isError ? "失败 " : ""}${block?.type === "text" ? block.text.split("\n")[0] : ""}`);
  }
}
console.log(`\n结束原因：${run.reason}，共 ${run.turns} 轮\n${run.reason === "done" ? lastText(run.messages) : "（没有结论）"}`);
