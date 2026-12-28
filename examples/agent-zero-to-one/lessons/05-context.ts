// 第 05 课：同一个问题，带历史和不带历史各问一次；再看每一轮实际发了什么。
import { fauxAssistantMessage, type Message, type SystemMessage } from "@earendil-works/pi-ai";
import { inputTokens, lessonModel } from "../src/model.ts";

const { models, model } = lessonModel([
  fauxAssistantMessage("记住了：3 台机器，共享一块网络盘。"),
  fauxAssistantMessage("你有 3 台机器。"),
  fauxAssistantMessage("我不知道你有几台机器。"),
]);

const system: SystemMessage = { role: "system", content: "用一句中文回答。不知道就说不知道。", timestamp: Date.now() };
const user = (content: string): Message => ({ role: "user", content, timestamp: Date.now() });

async function call(label: string, messages: Message[]) {
  const reply = await models.complete(model, { messages });
  const answer = reply.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("");
  console.log(`${label}\n  发出 ${messages.map((m) => m.role).join(" → ")}\n  输入 ${inputTokens(reply.usage)} token，回答：${answer}`);
  return reply;
}

const history: Message[] = [system, user("我们有 3 台机器，共享一块网络盘。先记住，不用分析。")];
history.push(await call("第 1 轮", history));
history.push(user("我有几台机器？"));
await call("第 2 轮，带历史", history);
await call("第 2 轮，不带历史", [system, user("我有几台机器？")]);
