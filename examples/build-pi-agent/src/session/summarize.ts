// 把一段对话写成摘要，换分支和压缩共用。对照 Pi 1.12.0 的 core/compaction/utils.ts。
import { textOf } from "../loop.ts";
import type { AssistantMessage, Message, ModelStream } from "../types.ts";

/** 单条工具结果最多带多少字符去总结 */
const RESULT_CHARS = 2000;
const SYSTEM = "你负责把一段用户和编程助手的对话写成摘要。不要接着对话往下说，也不要回答里面的问题，只输出摘要。";

/** 写成一整段文字再交给模型。按原样发消息，模型会以为轮到它接话 */
export function serialize(messages: Message[]): string {
  return messages
    .map((message) => {
      if (message.role === "user") return `[用户] ${message.content}`;
      if (message.role === "toolResult") {
        const { content } = message;
        const rest = content.length - RESULT_CHARS;
        return `[${message.toolName} 的结果${message.isError ? "，失败" : ""}] ${rest > 0 ? `${content.slice(0, RESULT_CHARS)}\n（后面还有 ${rest} 个字符没有带上）` : content}`;
      }
      const calls = message.content.flatMap((b) => (b.type === "toolCall" ? [`[调用 ${b.name}] ${JSON.stringify(b.arguments)}`] : []));
      const said = textOf(message);
      return [...(said ? [`[助手] ${said}`] : []), ...calls].join("\n");
    })
    .join("\n\n");
}

/** 从工具调用里数出改过哪些文件。这一项由程序记，不靠模型回忆。bash 改的文件看不出来 */
export function modifiedFiles(messages: Message[]): string[] {
  const failed = new Set(messages.flatMap((m) => (m.role === "toolResult" && m.isError ? [m.toolCallId] : [])));
  const paths = messages.flatMap((m) =>
    m.role !== "assistant"
      ? []
      : m.content.flatMap((b) => (b.type === "toolCall" && (b.name === "edit" || b.name === "write") && !failed.has(b.id) ? [String(b.arguments.path)] : [])),
  );
  return [...new Set(paths)].sort();
}

/** 失败就抛错。写了一半的摘要不能用 */
export async function summarize(model: ModelStream, conversation: string, instructions: string, signal?: AbortSignal): Promise<string> {
  const content = `<conversation>\n${conversation}\n</conversation>\n\n${instructions}`;
  let reply: AssistantMessage | undefined;
  for await (const event of model({ system: SYSTEM, messages: [{ role: "user", content }], tools: [] }, signal)) {
    if (event.type === "done") reply = event.message;
  }
  const summary = reply ? textOf(reply).trim() : "";
  if (reply?.stopReason !== "stop" || !summary) throw new Error(`没有得到完整的摘要：${reply?.errorMessage ?? reply?.stopReason}`);
  return summary;
}
