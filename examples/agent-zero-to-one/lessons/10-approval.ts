// 第 10 课：发布前要人批准；批准绑定内容；同一份内容重复提交只生效一次。
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Agent, type AgentTool } from "@earendil-works/pi-agent-core";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";
import { obj, type Static, str } from "@earendil-works/pi-schema";
import { lessonModel } from "../src/model.ts";
import { idempotencyKey, NoteBoard } from "../src/notes.ts";
import { text } from "../src/tools.ts";

const board = new NoteBoard(mkdtempSync(join(tmpdir(), "notes-")));
const taskId = "task-42";

const parameters = obj({ title: str(), body: str() });
type PublishArgs = Static<typeof parameters>;
const publish: AgentTool<typeof parameters> = {
  name: "publish_note",
  label: "Publish note",
  description: "Publish a note that the whole team can see. Needs human approval.",
  parameters,
  executionMode: "sequential", // 有写操作的这一批工具逐个执行，不并行
  execute: async (_id, { title, body }) => {
    const key = idempotencyKey(taskId, title, body);
    return text(`${board.publish({ key, title, body })} (key ${key})`);
  },
};

// 真实产品里这里弹出确认框。示例只批准这一份内容
const approved = new Set([idempotencyKey(taskId, "WAL 与网络盘", "WAL 不能跨网络文件系统使用。")]);

const say = (title: string, body: string) => fauxAssistantMessage(fauxToolCall("publish_note", { title, body }), { stopReason: "toolUse" });
const { models, model } = lessonModel([
  say("WAL 与网络盘", "WAL 不能跨网络文件系统使用。"),
  say("WAL 与网络盘", "WAL 不能跨网络文件系统使用。"), // 同一份内容又提交一次
  say("WAL 与网络盘", "WAL 可以跨网络文件系统使用。"), // 批准之后改了内容
  fauxAssistantMessage("已发布；改过内容的那份没有获批，没有发布。"),
]);

const agent = new Agent({
  initialState: { systemPrompt: "把结论发布成笔记。", model, tools: [publish] },
  streamFn: models.streamSimple.bind(models),
  beforeToolCall: async ({ toolCall, args }) => {
    if (toolCall.name !== "publish_note") return undefined;
    const { title, body } = args as PublishArgs;
    return approved.has(idempotencyKey(taskId, title, body)) ? undefined : { block: true, reason: "Not approved: this exact content was not approved by a human." };
  },
});
agent.subscribe((event) => {
  if (event.type === "tool_execution_end") console.log(`${event.isError ? "拦下" : "执行"}  ${event.result.content[0]?.text}`);
});
await agent.prompt("发布一条笔记，说明 WAL 能不能放在网络盘上。");
console.log(`笔记板上共 ${board.count()} 条`);
