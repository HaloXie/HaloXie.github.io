// 发请求前整理历史：有些消息存着给人看，但不能原样发回去。
import type { AssistantMessage, Message, ToolResultMessage } from "../types.ts";

/** 去掉没有正常结束的回复，给缺结果的调用补上结果 */
export function replayable(messages: Message[]): Message[] {
  const output: Message[] = [];
  let waiting: AssistantMessage | undefined;
  let answered = new Set<string>();
  const close = () => {
    for (const block of waiting?.content ?? []) {
      if (block.type !== "toolCall" || answered.has(block.id)) continue;
      const missing: ToolResultMessage = { role: "toolResult", toolCallId: block.id, toolName: block.name, content: "没有记录到结果，不知道这个调用执行过没有", isError: true };
      output.push(missing);
    }
    waiting = undefined;
    answered = new Set();
  };
  for (const message of messages) {
    if (message.role === "toolResult") {
      // 对应的调用已经被去掉，结果也不能留
      if (!waiting?.content.some((b) => b.type === "toolCall" && b.id === message.toolCallId)) continue;
      answered.add(message.toolCallId);
    } else {
      close();
      if (message.role === "assistant") {
        if (message.stopReason === "error" || message.stopReason === "aborted") continue;
        if (message.content.every((b) => b.type === "text" && !b.text.trim())) continue;
        waiting = message;
      }
    }
    output.push(message);
  }
  close();
  return output;
}
