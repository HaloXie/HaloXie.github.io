// 有状态的外壳：记住对话、两条队列、谁在听、能不能取消。循环本身在 loop.ts。
// 对照 Pi 1.12.0 的 packages/agent/src/agent.ts。
import { runLoop } from "./loop.ts";
import type { AgentEvent, Emit, LoopConfig, Message } from "./types.ts";

export type AgentOptions = Omit<LoopConfig, "emit" | "signal" | "getSteering" | "getFollowUp"> & {
  /** 续跑时传入以前的消息 */
  messages?: Message[];
};
type Input = string | Message | Message[];
const toMessages = (input: Input): Message[] =>
  Array.isArray(input) ? input : [typeof input === "string" ? { role: "user", content: input } : input];

export class Agent {
  readonly config: Omit<AgentOptions, "messages">;
  messages: Message[];
  #steering: Message[] = [];
  #followUp: Message[] = [];
  #listeners = new Set<Emit>();
  #controller?: AbortController;
  #idle: Promise<void> = Promise.resolve();

  constructor({ messages = [], ...config }: AgentOptions) {
    this.config = config;
    this.messages = [...messages];
  }

  get running() {
    return this.#controller !== undefined;
  }
  /** 还没送出去的话，按会被送出的顺序 */
  get queued(): { steering: Message[]; followUp: Message[] } {
    return { steering: [...this.#steering], followUp: [...this.#followUp] };
  }

  /** 按订阅顺序逐个等待。返回取消订阅的函数 */
  subscribe(listener: Emit): () => void {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  }

  /** 插话：这一轮工具跑完就送进去 */
  steer(input: Input) {
    this.#steering.push(...toMessages(input));
  }
  /** 排队：本来要停下时才送进去 */
  followUp(input: Input) {
    this.#followUp.push(...toMessages(input));
  }
  /** 取走全部没送出去的话，取消时还给输入框 */
  takeQueued(): Message[] {
    return [...this.#steering.splice(0), ...this.#followUp.splice(0)];
  }

  abort() {
    this.#controller?.abort();
  }
  /** 等这次运行和所有监听者都结束 */
  waitForIdle(): Promise<void> {
    return this.#idle;
  }

  async prompt(input: Input): Promise<void> {
    await this.#run(toMessages(input));
  }
  /** 不加新消息，从现有历史接着跑。最后一条必须是用户消息或工具结果 */
  async continue(): Promise<void> {
    const last = this.messages.at(-1);
    if (!last || last.role === "assistant") throw new Error("没有可以接着跑的消息");
    await this.#run([]);
  }

  async #run(prompts: Message[]) {
    if (this.#controller) throw new Error("Agent 正在运行。用 steer() 插话、followUp() 排队，或等它结束");
    const controller = (this.#controller = new AbortController());
    let settle = () => {};
    this.#idle = new Promise((resolve) => (settle = resolve));
    try {
      let next = prompts;
      do {
        await runLoop(this.messages, next, {
          ...this.config,
          signal: controller.signal,
          emit: (event) => this.#dispatch(event),
          // 一次只取一条，和 Pi 的默认一致：剩下的话用户还来得及取回去
          getSteering: () => this.#steering.splice(0, 1),
          getFollowUp: () => this.#followUp.splice(0, 1),
        });
        // 循环最后一次查队列之后、监听者忙完之前，仍然可能有人插话
        next = this.#steering.length > 0 ? [] : this.#followUp.splice(0, 1);
      } while (!controller.signal.aborted && this.#endedWell() && (next.length > 0 || this.#steering.length > 0));
      this.#followUp.unshift(...next);
    } finally {
      this.#controller = undefined;
      settle();
    }
  }

  #endedWell() {
    const last = this.messages.at(-1);
    return last?.role !== "assistant" || (last.stopReason !== "error" && last.stopReason !== "aborted");
  }

  async #dispatch(event: AgentEvent) {
    if (event.type === "message_end") this.messages.push(event.message);
    for (const listener of this.#listeners) await listener(event);
  }
}
