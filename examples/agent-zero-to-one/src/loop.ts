import type { AgentTool } from "@earendil-works/pi-agent-core";
import { type Message, type Model, type Models, type ToolCall, validateToolArguments } from "@earendil-works/pi-ai";

export type LoopEnd = "done" | "max_turns" | "truncated" | "error" | "aborted";

export interface LoopOptions {
  models: Models;
  model: Model<string>;
  system: string;
  goal: string;
  tools: AgentTool<any>[];
  maxTurns: number;
  signal?: AbortSignal;
  /** 模型想停时由程序查一遍：返回文字就退回去继续，返回 undefined 才真的结束。 */
  onStop?: () => string | undefined;
}

/** 手写的最小 Agent Loop：调用模型 → 执行它要的工具 → 把结果放回去 → 再问一次。 */
export async function runLoop({ models, model, system, goal, tools, maxTurns, signal, onStop }: LoopOptions) {
  const messages: Message[] = [
    { role: "system", content: system, toolsAdded: tools, timestamp: Date.now() },
    { role: "user", content: goal, timestamp: Date.now() },
  ];
  const end = (reason: LoopEnd, turns: number) => ({ reason, turns, messages });

  for (let turn = 1; turn <= maxTurns; turn += 1) {
    const reply = await models.complete(model, { messages }, { signal });
    messages.push(reply);

    if (reply.stopReason === "aborted") return end("aborted", turn);
    if (reply.stopReason === "length") return end("truncated", turn);
    if (reply.stopReason === "error") return end("error", turn);

    const calls = reply.content.filter((block): block is ToolCall => block.type === "toolCall");
    if (calls.length === 0) {
      const objection = onStop?.();
      if (!objection) return end("done", turn);
      messages.push({ role: "user", content: objection, timestamp: Date.now() });
    }

    for (const call of calls) messages.push(await runTool(tools, call, signal));
  }
  return end("max_turns", maxTurns);
}

async function runTool(tools: AgentTool<any>[], call: ToolCall, signal?: AbortSignal): Promise<Message> {
  const result = (text: string, isError: boolean): Message => ({
    role: "toolResult",
    toolCallId: call.id,
    toolName: call.name,
    content: [{ type: "text", text }],
    isError,
    timestamp: Date.now(),
  });
  const tool = tools.find((entry) => entry.name === call.name);
  if (!tool) return result(`Tool ${call.name} not found`, true);
  try {
    const output = await tool.execute(call.id, validateToolArguments(tool, call), signal);
    const text = output.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("\n");
    return result(text, output.isError === true); // 有的工具不抛错，用 isError 说自己失败了
  } catch (error) {
    // 工具失败要告诉模型，让它换参数或换路；不在这里结束整个循环
    return result(error instanceof Error ? error.message : String(error), true);
  }
}

export const lastText = (messages: Message[]) => {
  const last = messages.findLast((message) => message.role === "assistant");
  return last?.role === "assistant" ? last.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("") : "";
};
