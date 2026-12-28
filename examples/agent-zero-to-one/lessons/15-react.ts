// 第 15 课：ReAct 的每一步都打出来：为什么做、做了什么、看到了什么。
import { Agent } from "@earendil-works/pi-agent-core";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-ai";
import { lessonModel } from "../src/model.ts";
import { readTool, searchTool } from "../src/tools.ts";

const step = (why: string, name: string, args: Record<string, string>) => fauxAssistantMessage([fauxText(why), fauxToolCall(name, args)], { stopReason: "toolUse" });
const { models, model } = lessonModel([
  step("先找和网络盘有关的文档。", "search_docs", { query: "WAL network filesystem" }),
  step("wal-overview 最像总说明，读原文。", "read_doc", { id: "wal-overview" }),
  step("原文否定了 WAL。还要知道不用 WAL 时网络盘是否安全。", "read_doc", { id: "faq-concurrent" }),
  fauxAssistantMessage("不能用 WAL（wal-overview）；换成回滚日志也不稳妥，因为 NFS 的文件锁常有问题（faq-concurrent）。"),
]);

let turns = 0;
const agent = new Agent({
  initialState: {
    systemPrompt: "你查 SQLite 资料回答问题。每次调用工具前，先用一句中文说明：上一步的结果说明了什么、为什么要做这一步。只根据读到的内容回答，写出文档 id。",
    model,
    tools: [searchTool, readTool],
  },
  streamFn: models.streamSimple.bind(models),
  toolExecution: "sequential",
  finishTurn: async () => (++turns >= 8 ? { action: "end" } : undefined),
});
agent.subscribe((event) => {
  if (event.type === "message_end" && event.message.role === "assistant") {
    const said = event.message.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
    if (said) console.log(event.message.stopReason === "toolUse" ? `\n判断  ${said}` : `\n回答  ${said}`);
  }
  if (event.type === "tool_execution_end") console.log(`动作  ${event.toolName}\n观察  ${String(event.result.content[0]?.text).replaceAll("\n", " ").slice(0, 90)}…`);
});
await agent.prompt("三台机器共享一块网络盘放 SQLite 文件。能用 WAL 吗？不用 WAL 就安全了吗？");
