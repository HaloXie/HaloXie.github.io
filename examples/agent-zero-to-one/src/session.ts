import { appendFileSync, existsSync, readFileSync } from "node:fs";
import type { Message } from "@earendil-works/pi-ai";

type Entry = { type: "message"; message: Message } | { type: "summary"; upTo: number; text: string };

/** 只追加的会话文件：原始消息永远留着，压缩只多写一行 summary。 */
export class Session {
  readonly path: string;
  readonly #entries: Entry[];

  constructor(path: string) {
    this.path = path;
    this.#entries = existsSync(path)
      ? readFileSync(path, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line) as Entry)
      : [];
  }

  #append(entry: Entry) {
    appendFileSync(this.path, `${JSON.stringify(entry)}\n`);
    this.#entries.push(entry);
  }

  add(message: Message) {
    this.#append({ type: "message", message });
  }

  get messages(): Message[] {
    return this.#entries.flatMap((entry) => (entry.type === "message" ? [entry.message] : []));
  }

  /** 发给模型的副本：最近一次摘要 + 摘要之后的原文。 */
  view(): Message[] {
    const summary = this.#entries.findLast((entry) => entry.type === "summary");
    if (!summary) return this.messages;
    return [
      { role: "user", content: `<earlier_conversation_summary>\n${summary.text}\n</earlier_conversation_summary>`, timestamp: 0 },
      ...this.messages.slice(summary.upTo),
    ];
  }

  /** keep：至少保留最近几条消息。summarize 失败时什么都不写，下一轮再试。 */
  async compact(keep: number, summarize: (old: Message[]) => Promise<string>): Promise<boolean> {
    const cut = safeCut(this.messages, keep);
    if (cut === 0) return false;
    // 每次都从原始消息重新总结，不在旧摘要上再摘要
    const text = await summarize(this.messages.slice(0, cut));
    this.#append({ type: "summary", upTo: cut, text });
    return true;
  }
}

/** 只在用户消息前面切：工具调用和它的结果一定落在同一侧。 */
export function safeCut(messages: Message[], keep: number): number {
  for (let index = messages.length - keep; index > 0; index -= 1) if (messages[index]?.role === "user") return index;
  return 0;
}
