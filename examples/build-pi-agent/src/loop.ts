// 循环内核。对照 Pi 1.12.0 的 packages/agent/src/agent-loop.ts。
import type { AssistantMessage, Emit, ExecuteTools, LoopConfig, Message, ToolCall, ToolResultMessage } from "./types.ts";

export const toolCallsOf = (message: AssistantMessage) => message.content.filter((b): b is ToolCall => b.type === "toolCall");
export const textOf = (message: AssistantMessage) => message.content.map((b) => (b.type === "text" ? b.text : "")).join("");

/** 从 history 接着往下跑，返回这次新增的消息。history 本身不改 */
export async function runLoop(history: Message[], prompts: Message[], config: LoopConfig): Promise<Message[]> {
  const { emit = () => {}, signal, executeTools = executeInOrder } = config;
  const messages = [...history];
  const added: Message[] = [];
  const append = async (message: Message) => {
    messages.push(message);
    added.push(message);
    await emit({ type: "message_start", message });
    await emit({ type: "message_end", message });
  };
  const end = async () => {
    await emit({ type: "agent_end", messages: added });
    return added;
  };

  await emit({ type: "agent_start" });
  let pending = [...prompts, ...((await config.getSteering?.()) ?? [])];

  // 外层：本来要停了，看看有没有排队的消息
  while (true) {
    let needsReply = true;
    // 内层：还有工具结果要给模型看，或者有人插话
    while (needsReply || pending.length > 0) {
      await emit({ type: "turn_start" });
      for (const message of pending) await append(message);
      pending = [];

      const sent = (await config.transformContext?.(messages)) ?? messages;
      const reply = await streamReply(sent, config, emit);
      messages.push(reply);
      added.push(reply);
      if (reply.stopReason === "error" || reply.stopReason === "aborted") {
        await emit({ type: "turn_end", message: reply, toolResults: [] });
        return end();
      }

      const calls = toolCallsOf(reply);
      let toolResults: ToolResultMessage[] = [];
      needsReply = false;
      if (calls.length > 0) {
        // 写到上限被截断时，参数可能不完整，一个都不执行。第 06 课展开
        const batch = reply.stopReason === "length" ? rejectTruncated(calls) : await executeTools(calls, config.tools, emit, signal);
        toolResults = batch.results;
        needsReply = !batch.terminate;
        for (const result of toolResults) await append(result);
      }
      await emit({ type: "turn_end", message: reply, toolResults });
      if (await config.shouldStop?.(messages)) return end();
      pending = (await config.getSteering?.()) ?? [];
    }

    pending = (await config.getFollowUp?.()) ?? [];
    if (pending.length === 0) return end();
  }
}

async function streamReply(messages: Message[], config: LoopConfig, emit: Emit): Promise<AssistantMessage> {
  const { model, system, tools, signal } = config;
  let started = false;
  for await (const event of model({ system, messages, tools }, signal)) {
    if (event.type === "start") {
      started = true;
      await emit({ type: "message_start", message: event.partial });
    } else if (event.type === "done") {
      if (!started) await emit({ type: "message_start", message: event.message });
      await emit({ type: "message_end", message: event.message });
      return event.message;
    } else {
      await emit({ type: "message_update", message: event.partial, event });
    }
  }
  throw new Error("模型没有以 done 收尾，违反了 ModelStream 的约定");
}

export function resultOf(call: ToolCall, content: string, isError = false, details?: unknown): ToolResultMessage {
  return { role: "toolResult", toolCallId: call.id, toolName: call.name, content, isError, ...(details !== undefined && { details }) };
}

function rejectTruncated(calls: ToolCall[]) {
  const reason = (call: ToolCall) => `${call.name} 没有执行：回复写到了长度上限，参数可能不完整。请重新发起完整的调用。`;
  return { results: calls.map((call) => resultOf(call, reason(call), true)), terminate: false };
}

/** 最简单的执行器：一个接一个，出错就变成 isError 的结果 */
export const executeInOrder: ExecuteTools = async (calls, tools, emit, signal) => {
  const results: ToolResultMessage[] = [];
  let terminate = calls.length > 0;
  for (const call of calls) {
    await emit({ type: "tool_start", toolCallId: call.id, toolName: call.name, args: call.arguments });
    const tool = tools.find((candidate) => candidate.name === call.name);
    let result: ToolResultMessage;
    try {
      if (!tool) throw new Error(`${call.name} 没有执行：没有这个工具`);
      const output = await tool.execute(call.arguments, { toolCallId: call.id, signal });
      result = resultOf(call, output.content, false, output.details);
      terminate &&= output.terminate === true;
    } catch (error) {
      result = resultOf(call, error instanceof Error ? error.message : String(error), true);
      terminate = false;
    }
    await emit({ type: "tool_end", toolCallId: call.id, toolName: call.name, result });
    results.push(result);
  }
  return { results, terminate };
};
