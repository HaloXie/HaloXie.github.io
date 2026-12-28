// 第 06 课：同一件事换成 pi-agent-core 的 Agent。它没有轮数上限，要自己在 finishTurn 里加。
import { Agent } from "@earendil-works/pi-agent-core";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";
import { lessonModel } from "../src/model.ts";
import { readTool, searchTool } from "../src/tools.ts";

const { models, model } = lessonModel([
  fauxAssistantMessage(fauxToolCall("search_docs", { query: "WAL network filesystem" }), { stopReason: "toolUse" }),
  fauxAssistantMessage(fauxToolCall("read_doc", { id: "wal-overview" }), { stopReason: "toolUse" }),
  fauxAssistantMessage("不能。WAL 不能跨网络文件系统使用（wal-overview）。"),
]);

const maxTurns = 8;
let turns = 0;
const agent = new Agent({
  initialState: {
    systemPrompt: "你查 SQLite 资料回答问题。先搜索再读原文，只根据读到的内容回答，并写出文档 id。",
    model,
    tools: [searchTool, readTool],
  },
  streamFn: models.streamSimple.bind(models),
  finishTurn: async () => (++turns >= maxTurns ? { action: "end" } : undefined),
});

agent.subscribe((event) => {
  if (event.type === "message_update" && event.assistantMessageEvent.type === "text_delta") process.stdout.write(event.assistantMessageEvent.delta);
  if (event.type === "tool_execution_start") console.log(`→ ${event.toolName}(${JSON.stringify(event.args)})`);
});

await agent.prompt("三台机器共享一块网络盘，能不能用 SQLite 的 WAL 模式？");
console.log(`\n共 ${turns} 轮`);
