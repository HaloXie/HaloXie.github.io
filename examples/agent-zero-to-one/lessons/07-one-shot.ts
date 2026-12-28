// 第 07 课：同一个问题、同一组工具，只允许调用一次工具，和允许看完结果再决定，各跑一次。
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";
import { lastText, runLoop } from "../src/loop.ts";
import { lessonModel } from "../src/model.ts";
import { readTool, searchTool } from "../src/tools.ts";

const goal = "三台机器共享一块网络盘，能不能用 SQLite 的 WAL 模式？给出文档原句。";
const system = "你查 SQLite 资料回答问题，只根据工具返回的内容回答。";
const search = fauxAssistantMessage(fauxToolCall("search_docs", { query: "WAL network filesystem" }), { stopReason: "toolUse" });

{
  const { models, model } = lessonModel([search]);
  const run = await runLoop({ models, model, system, goal, tools: [searchTool, readTool], maxTurns: 1 });
  const result = run.messages.at(-1);
  console.log("只调用一次工具，程序手里只有：");
  console.log(result?.role === "toolResult" && result.content[0]?.type === "text" ? result.content[0].text : lastText(run.messages));
}
{
  const { models, model } = lessonModel([
    search,
    fauxAssistantMessage(fauxToolCall("read_doc", { id: "wal-overview" }), { stopReason: "toolUse" }),
    fauxAssistantMessage('不能。原句："WAL does not work over a network filesystem."（wal-overview）'),
  ]);
  const run = await runLoop({ models, model, system, goal, tools: [searchTool, readTool], maxTurns: 8 });
  console.log(`\n放进循环，${run.turns} 轮后：\n${lastText(run.messages)}`);
}
