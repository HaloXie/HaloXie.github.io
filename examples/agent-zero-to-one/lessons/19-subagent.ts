// 第 19 课：同一个任务，单 Agent 自己读原文，和派子 Agent 读完只交结论，比主对话有多大、总共花多少。
import type { AgentTool } from "@earendil-works/pi-agent-core";
import { fauxAssistantMessage, fauxToolCall, type Message } from "@earendil-works/pi-ai";
import { obj, str } from "@earendil-works/pi-schema";
import { lastText, runLoop } from "../src/loop.ts";
import { inputTokens, lessonModel } from "../src/model.ts";
import { readTool, searchTool, text } from "../src/tools.ts";

const input = (messages: Message[]) => messages.reduce((sum, m) => sum + (m.role === "assistant" ? inputTokens(m.usage) : 0), 0);
const lastInput = (messages: Message[]) => { const m = messages.findLast((x) => x.role === "assistant"); return m?.role === "assistant" ? inputTokens(m.usage) : 0; };
const use = (name: string, args: Record<string, string>) => fauxAssistantMessage(fauxToolCall(name, args), { stopReason: "toolUse" });

const goal = "分别查清三件事再汇总，每件一句话并写出文档 id：1) WAL 能否放网络盘；2) checkpoint 默认何时触发；3) 多台机器访问同一个库官方建议什么。";
const reader = "你查 SQLite 资料。先搜索再读原文，只写读到的内容，写出文档 id。";

{
  const { models, model } = lessonModel([use("read_doc", { id: "wal-overview" }), use("read_doc", { id: "wal-checkpoint" }), use("read_doc", { id: "client-server" }), fauxAssistantMessage("（汇总）")]);
  const run = await runLoop({ models, model, system: reader, goal, tools: [searchTool, readTool], maxTurns: 10 });
  console.log(`单 Agent：主对话最后一次输入 ${lastInput(run.messages)} token，总输入 ${input(run.messages)} token\n${lastText(run.messages)}\n`);
}

let spent = 0;
let children = 0;
const parameters = obj({ task: str({ description: "One self-contained question. The assistant cannot see this conversation, so include all needed background." }) });
const delegate: AgentTool<typeof parameters> = {
  name: "ask_researcher",
  label: "Ask researcher",
  description: "Hand one independent question to a research assistant that can read the SQLite docs. Returns a one-sentence finding with document id and a verbatim quote.",
  parameters,
  execute: async (_id, { task }, signal) => {
    children += 1;
    const { models, model } = lessonModel([use("search_docs", { query: "WAL checkpoint network" }), use("read_doc", { id: "wal-overview" }), fauxAssistantMessage("（一句结论，id，原句）")]);
    // 子 Agent 只拿到读工具，拿不到 ask_researcher，所以不会一层层往下派
    const run = await runLoop({ models, model, system: `${reader}最后只交三样：一句中文结论、文档 id、一句英文原文。`, goal: task, tools: [searchTool, readTool], maxTurns: 6, signal });
    spent += input(run.messages);
    if (run.reason !== "done") throw new Error(`没查完：${run.reason}`);
    return text(lastText(run.messages));
  },
};
{
  const { models, model } = lessonModel([use("ask_researcher", { task: "WAL 能否放网络盘？" }), use("ask_researcher", { task: "checkpoint 默认何时触发？" }), use("ask_researcher", { task: "多台机器访问同一个库官方建议什么？" }), fauxAssistantMessage("（汇总）")]);
  const run = await runLoop({ models, model, system: "你负责汇总。每个独立问题交给 ask_researcher，不要自己凭记忆回答。", goal, tools: [delegate], maxTurns: 6 });
  console.log(`派 ${children} 个子 Agent：主对话最后一次输入 ${lastInput(run.messages)} token，总输入 ${input(run.messages) + spent} token\n${lastText(run.messages)}`);
}
