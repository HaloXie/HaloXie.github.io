// 全系列共用的约定。运行时只用 Node 自带模块，Pi 的包只在对照脚本里出现。

export type TextBlock = { type: "text"; text: string };
export type ToolCall = { type: "toolCall"; id: string; name: string; arguments: Record<string, unknown> };

/** stop：说完了；toolUse：要用工具；length：写到上限被截断；error / aborted：没有正常结束 */
export type StopReason = "stop" | "toolUse" | "length" | "error" | "aborted";
export type Usage = { input: number; output: number };

export type UserMessage = { role: "user"; content: string };
export type AssistantMessage = {
  role: "assistant";
  content: (TextBlock | ToolCall)[];
  stopReason: StopReason;
  errorMessage?: string;
  usage?: Usage;
};
export type ToolResultMessage = {
  role: "toolResult";
  toolCallId: string;
  toolName: string;
  content: string;
  isError: boolean;
  /** 给界面和存档用的结构化数据，不发给模型 */
  details?: unknown;
};
export type Message = UserMessage | AssistantMessage | ToolResultMessage;

// ---- 模型 ----

/** partial 是到目前为止拼好的消息，每次都是新对象 */
export type StreamEvent =
  | { type: "start"; partial: AssistantMessage }
  | { type: "text_delta"; index: number; delta: string; partial: AssistantMessage }
  | { type: "toolcall_start"; index: number; partial: AssistantMessage }
  | { type: "toolcall_delta"; index: number; delta: string; partial: AssistantMessage }
  | { type: "done"; message: AssistantMessage };

export type ModelRequest = { system: string; messages: Message[]; tools: ToolSpec[] };

/** 约定：不抛错。网络断了、被取消了，都以 done 收尾，原因写在 stopReason 里 */
export type ModelStream = (request: ModelRequest, signal?: AbortSignal) => AsyncIterable<StreamEvent>;

// ---- 工具 ----

/** 参数约束用 JSON Schema 的一个子集 */
export type JsonSchema = {
  type: "object" | "string" | "number" | "integer" | "boolean" | "array";
  description?: string;
  properties?: Record<string, JsonSchema>;
  required?: string[];
  items?: JsonSchema;
  enum?: (string | number)[];
};
export type ToolSpec = { name: string; description: string; parameters: JsonSchema };
export type ToolOutput = { content: string; details?: unknown; terminate?: boolean };
export type ToolContext = {
  toolCallId: string;
  signal?: AbortSignal;
  onUpdate?: (partial: ToolOutput) => void;
};
export type Tool = ToolSpec & {
  /** 同一批里只要有一个 sequential，整批按顺序执行。默认 parallel */
  mode?: "sequential" | "parallel";
  /** 失败就抛错，由执行器转成 isError 的结果 */
  execute: (args: any, context: ToolContext) => Promise<ToolOutput>;
};

// ---- 事件 ----

export type AgentEvent =
  | { type: "agent_start" }
  | { type: "agent_end"; messages: Message[] }
  | { type: "turn_start" }
  | { type: "turn_end"; message: AssistantMessage; toolResults: ToolResultMessage[] }
  | { type: "message_start"; message: Message }
  | { type: "message_update"; message: AssistantMessage; event: StreamEvent }
  | { type: "message_end"; message: Message }
  | { type: "tool_start"; toolCallId: string; toolName: string; args: Record<string, unknown> }
  | { type: "tool_update"; toolCallId: string; toolName: string; partial: ToolOutput }
  | { type: "tool_end"; toolCallId: string; toolName: string; result: ToolResultMessage };
export type Emit = (event: AgentEvent) => void | Promise<void>;

// ---- 循环 ----

/** 返回的结果必须和 calls 一一对应、顺序一致 */
export type ExecuteTools = (
  calls: ToolCall[],
  tools: Tool[],
  emit: Emit,
  signal?: AbortSignal,
) => Promise<{ results: ToolResultMessage[]; terminate: boolean }>;

export type LoopConfig = {
  model: ModelStream;
  system: string;
  tools: Tool[];
  emit?: Emit;
  signal?: AbortSignal;
  /** 默认用 loop.ts 里最简单的顺序执行；第 07 课起换成 execute.ts */
  executeTools?: ExecuteTools;
  /** 插话：这一轮工具跑完就送进去 */
  getSteering?: () => Message[] | Promise<Message[]>;
  /** 排队：等模型不再要工具，本来要停下时才送进去 */
  getFollowUp?: () => Message[] | Promise<Message[]>;
  /** 每次请求前改写要发给模型的消息，不影响存下来的历史 */
  transformContext?: (messages: Message[]) => Message[] | Promise<Message[]>;
  /** 一轮结束后调用，返回 true 就结束整次运行 */
  shouldStop?: (messages: Message[]) => boolean | Promise<boolean>;
};
