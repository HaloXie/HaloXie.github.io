import type { Agent } from "@earendil-works/pi-agent-core";
import { inputTokens } from "./model.ts";

export interface Span { kind: "model" | "tool"; name: string; ms: number; ok: boolean; input?: number; output?: number; args?: unknown; preview?: string }

/** 从事件里记下每次模型调用和工具调用。只记摘要，不记全文，避免把敏感内容抄进日志。 */
export function traceAgent(agent: Agent): Span[] {
  const spans: Span[] = [];
  const args = new Map<string, unknown>();
  agent.subscribe((event) => {
    if (event.type === "message_end" && event.message.role === "assistant") {
      const { usage, stopReason, durationMs = 0, model } = event.message;
      spans.push({ kind: "model", name: model, ms: Math.round(durationMs), ok: stopReason === "stop" || stopReason === "toolUse", input: inputTokens(usage), output: usage.output });
    }
    if (event.type === "tool_execution_start") args.set(event.toolCallId, event.args);
    if (event.type === "message_end" && event.message.role === "toolResult") {
      const { toolCallId, toolName, isError, durationMs = 0, content } = event.message;
      const [block] = content;
      spans.push({ kind: "tool", name: toolName, ms: Math.round(durationMs), ok: !isError, args: args.get(toolCallId), preview: block?.type === "text" ? block.text.slice(0, 60).replaceAll("\n", " ") : undefined });
    }
  });
  return spans;
}
