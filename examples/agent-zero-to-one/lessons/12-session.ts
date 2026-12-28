// 第 12 课：聊几轮、压缩、模拟进程重启，再问一个要靠早期约定才能答对的问题。
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fauxAssistantMessage, type Message } from "@earendil-works/pi-ai";
import { corpus } from "../src/corpus.ts";
import { inputTokens, lessonModel } from "../src/model.ts";
import { Session } from "../src/session.ts";

const { models, model } = lessonModel([
  fauxAssistantMessage("好的，结论都标出处 id。"),
  fauxAssistantMessage("WAL 不能放网络盘（wal-overview）。"),
  fauxAssistantMessage("默认 1000 页触发 checkpoint（wal-checkpoint）。"),
  fauxAssistantMessage("约定：每条结论标出处 id。已确认：WAL 不能放网络盘（wal-overview）；默认 1000 页触发 checkpoint（wal-checkpoint）。"),
  fauxAssistantMessage("不能（wal-overview）。"),
]);
const ask = async (messages: Message[], systemPrompt: string) => {
  const reply = await models.complete(model, { systemPrompt, messages });
  if (reply.stopReason !== "stop") throw new Error(reply.errorMessage ?? reply.stopReason);
  return { reply, text: reply.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join(""), input: inputTokens(reply.usage) };
};
const system = "你回答 SQLite 问题，每次一句中文。";
const path = join(mkdtempSync(join(tmpdir(), "session-")), "session.jsonl");
const session = new Session(path);
const doc = (id: string) => corpus.find((entry) => entry.id === id)?.body ?? "";

for (const content of [
  "约定：以后每条结论后面都用括号标出处 id。",
  `<doc id="wal-overview">${doc("wal-overview")}</doc>\nWAL 能放网络盘上吗？`,
  `<doc id="wal-checkpoint">${doc("wal-checkpoint")}</doc>\n默认多大触发 checkpoint？`,
]) {
  session.add({ role: "user", content, timestamp: Date.now() });
  const { reply, text, input } = await ask(session.view(), system);
  session.add(reply);
  console.log(`输入 ${input} token：${text}`);
}

const compacted = await session.compact(2, async (old) => {
  const { text } = await ask([...old, { role: "user", content: "把上面的对话压成要点：用户提出的约定、已确认的结论和出处、还没解决的问题。不要写新的结论。", timestamp: Date.now() }], "你只做摘要。");
  return text;
});
console.log(`\n压缩：${compacted}；原始消息 ${session.messages.length} 条，发给模型 ${session.view().length} 条`);

const resumed = new Session(path); // 新进程只拿到文件路径
resumed.add({ role: "user", content: "再确认一次：WAL 能放网络盘上吗？", timestamp: Date.now() });
const { text, input } = await ask(resumed.view(), system);
console.log(`重启后继续，输入 ${input} token：${text}`);
