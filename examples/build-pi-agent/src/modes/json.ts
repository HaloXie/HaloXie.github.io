// mini-pi --mode json "…"：把每个事件写成一行 JSON。对照 Pi 1.12.0 的 modes/json-event.ts。
import type { Agent } from "../agent.ts";
import type { AgentEvent } from "../types.ts";
import type { Output } from "./jsonl.ts";

/** 流式事件里带着“到目前为止的整条消息”，原样写出去，总量会按长度的平方涨。只留增量 */
export function toWire(event: AgentEvent): object {
  if (event.type !== "message_update" || !("partial" in event.event)) return event;
  const { partial, ...delta } = event.event;
  const block = delta.type === "toolcall_start" ? partial.content[delta.index] : undefined;
  return { type: event.type, event: block?.type === "toolCall" ? { ...delta, id: block.id, name: block.name } : delta };
}

export async function jsonMode(agent: Agent, prompt: string, output: Output): Promise<number> {
  agent.subscribe((event) => output.line(toWire(event)));
  await agent.prompt(prompt);
  await output.line({ type: "agent_settled" });
  const last = agent.messages.at(-1);
  return last?.role === "assistant" && last.stopReason === "stop" ? 0 : 1;
}
