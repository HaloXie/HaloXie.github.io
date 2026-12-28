// 进程中途被杀，重启后怎么处理没有结果的工具调用。对照 Pi 1.12.0 的 packages/durable/src/harness/tool.ts。
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { resultOf, toolCallsOf } from "./loop.ts";
import type { Emit, ExecuteTools, Message, Tool, ToolCall, ToolResultMessage } from "./types.ts";

type Line = { started: string } | { finished: ToolResultMessage };

/** 会话文件要等一批工具全部结束才写结果，中间这段由它记着 */
export class ToolLog {
  readonly file: string;
  #starts = new Map<string, number>();
  #results = new Map<string, ToolResultMessage>();

  constructor(file: string) {
    this.file = file;
    if (!existsSync(file)) return;
    for (const text of readFileSync(file, "utf8").split("\n")) {
      try {
        if (text) this.#remember(JSON.parse(text));
      } catch {
        // 最后半行：这一条没写完，当作没有
      }
    }
  }

  /** 开始过几次 */
  starts = (id: string) => this.#starts.get(id) ?? 0;
  result = (id: string) => this.#results.get(id);

  /** 必须同步写完才返回：先留下记录，再动手 */
  write(line: Line) {
    // 开头的换行把上次没写完的半行隔开
    appendFileSync(this.file, `\n${JSON.stringify(line)}\n`);
    this.#remember(line);
  }

  /** 接在 Agent 的事件上，要排在存会话的监听者后面 */
  listen: Emit = (event) => {
    if (event.type === "tool_end") this.write({ finished: event.result });
    // 结果都进了会话文件，这一批的记录就没用了
    if (event.type === "turn_end") {
      writeFileSync(this.file, "");
      this.#starts.clear();
      this.#results.clear();
    }
  };

  /** 包住工具，让“开始”记在校验和审批之后、真正动手之前 */
  watch = (tool: Tool): Tool => ({
    ...tool,
    execute: (args, context) => {
      this.write({ started: context.toolCallId });
      return tool.execute(args, context);
    },
  });

  #remember(line: Line) {
    if ("started" in line) this.#starts.set(line.started, this.starts(line.started) + 1);
    else this.#results.set(line.finished.toolCallId, line.finished);
  }
}

export type RecoverOptions = {
  tools: Tool[];
  log: ToolLog;
  executeTools: ExecuteTools;
  /** 重跑一遍也没有副作用的工具。没写在这里的，做到一半就不重跑 */
  replaySafe?: string[];
  emit?: Emit;
  signal?: AbortSignal;
};
/** 同一个调用最多开始几次：能把进程撑爆的那种，重跑多少次都一样 */
const MAX_STARTS = 3;

/** 补齐最后一条回复里缺的结果，顺序和调用一致。调用方把它们存进会话，再接着跑循环 */
export async function recover(messages: Message[], { tools, log, executeTools, replaySafe = ["read"], emit = () => {}, signal }: RecoverOptions): Promise<ToolResultMessage[]> {
  const at = messages.findLastIndex((message) => message.role !== "toolResult");
  const last = messages[at];
  if (last?.role !== "assistant" || last.stopReason !== "toolUse") return [];
  const saved = new Set(messages.slice(at + 1).map((message) => message.role === "toolResult" && message.toolCallId));
  const missing = toolCallsOf(last).filter((call) => !saved.has(call.id));

  const decide = (call: ToolCall): ToolResultMessage | "run" => {
    const starts = log.starts(call.id);
    const done = log.result(call.id);
    if (done) return done;
    if (starts === 0) return "run";
    if (starts >= MAX_STARTS) return resultOf(call, `${call.name} 执行了 ${starts} 次，每次都没等到结束进程就没了。不再重跑，换个办法`, true);
    if (replaySafe.includes(call.name)) return "run";
    return resultOf(call, `${call.name} 执行到一半时程序被强制结束，不知道做完没有，也可能还在后台跑。先查清它做过没有：做过就不要再做，没做过就重新执行`, true);
  };
  const decided = missing.map(decide);
  const again = missing.filter((_, i) => decided[i] === "run");
  const { results } = again.length > 0 ? await executeTools(again, tools, emit, signal) : { results: [] };
  return decided.map((result) => (result === "run" ? results.shift()! : result));
}
