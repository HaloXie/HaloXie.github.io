// 工具执行器：校验、钩子、并行、取消、进度。对照 Pi 1.12.0 的 packages/agent/src/agent-loop.ts。
import { resultOf } from "./loop.ts";
import type { Emit, ExecuteTools, Tool, ToolCall, ToolOutput, ToolResultMessage } from "./types.ts";
import { validate } from "./validate.ts";

export type CallContext = { call: ToolCall; tool: Tool; args: Record<string, unknown>; signal?: AbortSignal };
/** 校验通过后、执行前。返回 block 就不执行；抛错也不执行。可以直接改 args */
export type Before = (context: CallContext) => void | { block: string } | Promise<void | { block: string }>;
/** 执行后。返回的字段会替换原结果 */
export type After = (
  context: CallContext & { result: ToolResultMessage },
) => void | Partial<Pick<ToolResultMessage, "content" | "isError" | "details">> | Promise<void | Partial<Pick<ToolResultMessage, "content" | "isError" | "details">>>;

type Outcome = { result: ToolResultMessage; terminate: boolean };
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

export function createExecutor({ before, after }: { before?: Before; after?: After } = {}): ExecuteTools {
  /** 返回结果就是不执行了，返回上下文就是可以执行 */
  async function prepare(call: ToolCall, tools: Tool[], signal?: AbortSignal): Promise<ToolResultMessage | CallContext> {
    const refuse = (reason: string) => resultOf(call, reason, true);
    if (signal?.aborted) return refuse("没有执行：用户取消了");
    const tool = tools.find((candidate) => candidate.name === call.name);
    if (!tool) return refuse(`${call.name} 没有执行：没有这个工具。可用的有：${tools.map((t) => t.name).join("、")}`);
    // 用副本，钩子和工具怎么改都不会动到历史里的那份
    const args = structuredClone(call.arguments);
    const problems = validate(tool.parameters, args);
    if (problems.length > 0) return refuse(`${call.name} 没有执行，参数不对：\n${problems.map((p) => `- ${p}`).join("\n")}`);
    const context = { call, tool, args, signal };
    try {
      const verdict = await before?.(context);
      if (signal?.aborted) return refuse("没有执行：用户取消了");
      return verdict ? refuse(`没有执行：${verdict.block}`) : context;
    } catch (error) {
      return refuse(`没有执行，执行前的检查出错：${messageOf(error)}`);
    }
  }

  async function run(context: CallContext, emit: Emit): Promise<Outcome> {
    const { call, tool, args, signal } = context;
    if (signal?.aborted) return { result: resultOf(call, "没有执行：用户取消了", true), terminate: false };
    const updates: unknown[] = [];
    let open = true;
    const onUpdate = (partial: ToolOutput) => {
      if (open) updates.push(emit({ type: "tool_update", toolCallId: call.id, toolName: call.name, partial }));
    };
    let outcome: Outcome;
    try {
      const output = await tool.execute(args, { toolCallId: call.id, signal, onUpdate });
      outcome = { result: resultOf(call, output.content, false, output.details), terminate: output.terminate === true };
    } catch (error) {
      const reason = signal?.aborted ? `执行到一半被用户取消，改动可能只做了一部分：${messageOf(error)}` : messageOf(error);
      outcome = { result: resultOf(call, reason, true), terminate: false };
    }
    // 工具已经结束，之后再来的进度不算数；之前的要等监听者处理完
    open = false;
    await Promise.all(updates);
    try {
      const changes = await after?.({ ...context, result: outcome.result });
      if (changes) outcome.result = { ...outcome.result, ...changes };
    } catch (error) {
      // 不能只说失败：工具已经跑过了，模型会以为要重做
      outcome.result = resultOf(call, `${call.name} 已经执行过，但处理结果时出错：${messageOf(error)}`, true);
    }
    return outcome;
  }

  return async (calls, tools, emit, signal) => {
    const finish = async (call: ToolCall, outcome: Outcome) => {
      await emit({ type: "tool_end", toolCallId: call.id, toolName: call.name, result: outcome.result });
      return outcome;
    };
    const start = async (call: ToolCall): Promise<() => Promise<Outcome>> => {
      await emit({ type: "tool_start", toolCallId: call.id, toolName: call.name, args: call.arguments });
      const prepared = await prepare(call, tools, signal);
      if ("role" in prepared) {
        const refused = await finish(call, { result: prepared, terminate: false });
        return async () => refused;
      }
      return async () => finish(call, await run(prepared, emit));
    };

    const outcomes: Outcome[] = [];
    if (calls.some((call) => tools.find((tool) => tool.name === call.name)?.mode === "sequential")) {
      for (const call of calls) outcomes.push(await (await start(call))());
    } else {
      // 先逐个校验、逐个问钩子，全部有了答复再一起开跑
      const runs: (() => Promise<Outcome>)[] = [];
      for (const call of calls) runs.push(await start(call));
      outcomes.push(...(await Promise.all(runs.map((run) => run()))));
    }
    return { results: outcomes.map((o) => o.result), terminate: outcomes.length > 0 && outcomes.every((o) => o.terminate) };
  };
}
