// Anthropic Messages 接口。对照 Pi 1.12.0 的 packages/ai/src/api/anthropic-messages.ts。
import { createHash } from "node:crypto";
import type { Message, ModelStream, StopReason } from "../types.ts";
import { assemble, type Delta } from "./assemble.ts";
import type { ModelOptions } from "./openai.ts";
import { replayable } from "./replay.ts";
import { postEvents } from "./sse.ts";

/** baseUrl 写到 /v1 为止。这个接口必须写明输出上限 */
export function anthropicModel({ baseUrl, apiKey, model, maxTokens = 32_000 }: ModelOptions): ModelStream {
  return ({ system, messages, tools }, signal) => {
    const body = {
      model,
      stream: true,
      max_tokens: maxTokens,
      ...(system && { system }),
      messages: toAnthropic(messages),
      ...(tools.length > 0 && { tools: tools.map(({ name, description, parameters }) => ({ name, description, input_schema: parameters })) }),
    };
    const headers: Record<string, string> = { "anthropic-version": "2023-06-01", ...(apiKey && { "x-api-key": apiKey }) };
    return assemble(read(postEvents(`${baseUrl}/messages`, headers, body, signal)), signal);
  };
}

export function toAnthropic(messages: Message[]): object[] {
  const output: { role: string; content: any }[] = [];
  let results: object[] | undefined;
  for (const message of replayable(messages)) {
    if (message.role === "toolResult") {
      // 同一批结果必须放在同一条 user 消息里
      if (!results) output.push({ role: "user", content: (results = []) });
      results.push({ type: "tool_result", tool_use_id: safeId(message.toolCallId), content: message.content, is_error: message.isError });
      continue;
    }
    results = undefined;
    if (message.role === "user") output.push({ role: "user", content: message.content });
    else {
      const content = message.content.flatMap((b): object[] =>
        b.type === "toolCall" ? [{ type: "tool_use", id: safeId(b.id), name: b.name, input: b.arguments }] : b.text.trim() ? [b] : [],
      );
      output.push({ role: "assistant", content });
    }
  }
  return output;
}

/** 这个接口只收 64 个以内的字母、数字、_、-。直接截断会让两个长 id 撞在一起，所以带上哈希 */
const safeId = (id: string) =>
  /^[\w-]{1,64}$/.test(id) ? id : `${id.replace(/[^\w-]/g, "_").slice(0, 40)}_${createHash("sha256").update(id).digest("hex").slice(0, 12)}`;

async function* read(events: AsyncIterable<any>): AsyncGenerator<Delta> {
  for await (const event of events) {
    if (event.type === "error") throw new Error(`${event.error?.type}: ${event.error?.message}`);
    if (event.type === "message_start") yield { type: "usage", usage: { input: event.message.usage.input_tokens ?? 0 } };
    else if (event.type === "content_block_start" && event.content_block.type === "tool_use") {
      yield { type: "call", key: event.index, id: event.content_block.id, name: event.content_block.name, json: "" };
    } else if (event.type === "content_block_delta") {
      if (event.delta.type === "text_delta") yield { type: "text", text: event.delta.text };
      if (event.delta.type === "input_json_delta") yield { type: "call", key: event.index, json: event.delta.partial_json };
    } else if (event.type === "message_delta") {
      if (event.usage) yield { type: "usage", usage: { output: event.usage.output_tokens ?? 0 } };
      if (event.delta.stop_reason) yield stop(event.delta.stop_reason);
    }
  }
}

const REASONS: Record<string, StopReason> = { end_turn: "stop", stop_sequence: "stop", pause_turn: "stop", max_tokens: "length", model_context_window_exceeded: "length", tool_use: "toolUse" };
const stop = (reason: string): Delta =>
  REASONS[reason] ? { type: "stop", reason: REASONS[reason] } : { type: "stop", reason: "error", error: `模型停下的原因：${reason}` };
