// 压缩：旧的写成摘要，最近的留原文。对照 Pi 1.12.0 的 core/compaction/compaction.ts。
import type { Message, ModelStream } from "../types.ts";
import type { Session, VisibleEntry } from "./store.ts";
import { modifiedFiles, serialize, summarize } from "./summarize.ts";

const INSTRUCTIONS = `写一份交接摘要，让另一个模型能接着做：
## 目标
## 用户提过的要求和限制
## 已完成
## 正在做
## 关键决定和原因
## 接下来
没有内容的小节写“无”。原样保留文件路径、函数名和报错。不要添加对话里没有的内容。`;

/** 估算 token：英文和代码大约 4 个字符一个，汉字按一个字一个算 */
export function estimateTokens(message: Message): number {
  const text =
    message.role === "assistant" ? message.content.map((b) => (b.type === "text" ? b.text : b.name + JSON.stringify(b.arguments))).join("") : message.content;
  const wide = text.match(/[^\x00-\xff]/g)?.length ?? 0;
  return Math.ceil(wide + (text.length - wide) / 4);
}

/** reserve 是留给下一次回复和它带回来的工具结果的，不是留给写摘要的 */
export const shouldCompact = (used: number, window: number, reserve = 16_384) => used > window - reserve;

/**
 * 从后往前数，数够 keepTokens 就在那里下刀。返回第一条保留的下标，0 表示不用切。
 * 不能切在工具结果前面：它要的那次调用会被留在另一边。
 */
export function findCut(messages: Message[], keepTokens: number): number {
  let kept = 0;
  let at = messages.length;
  while (at > 0 && kept < keepTokens) kept += estimateTokens(messages[--at]!);
  // 落在结果上就往后挪；后面全是结果，就退回发起调用的那一条
  let cut = at;
  while (cut < messages.length && messages[cut]!.role === "toolResult") cut++;
  if (cut === messages.length) for (cut = at; cut > 0 && messages[cut]?.role === "toolResult"; ) cut--;
  return cut;
}

export type CompactOptions = { model: ModelStream; keepTokens?: number; signal?: AbortSignal };

/** 压缩一次。没有可压的返回 false；摘要没写成就抛错，会话保持原样 */
export async function compact(session: Session, { model, keepTokens = 20_000, signal }: CompactOptions): Promise<boolean> {
  const path = session.visiblePath();
  const last = path.findLastIndex((entry) => entry.type === "compaction");
  const previous = path[last]?.type === "compaction" ? path[last] : undefined;
  const from = previous ? path.findIndex((entry) => entry.id === previous.firstKeptId) : 0;
  const active = path.slice(from < 0 ? last : from).filter((entry) => entry.type !== "compaction");
  const messages = active.map(asMessage);
  const cut = findCut(messages, keepTokens);
  if (cut === 0) return false;

  const conversation = [...(previous ? [`[更早的摘要]\n${previous.summary}`] : []), serialize(messages.slice(0, cut))].join("\n\n");
  const parts = [await summarize(model, conversation, INSTRUCTIONS, signal)];
  // 由程序从完整历史里数，不经过摘要，压多少次都不会漏
  const before = path.slice(0, path.indexOf(active[cut]!)).flatMap((entry) => (entry.type === "message" ? [entry.message] : []));
  const files = modifiedFiles(before);
  if (files.length > 0) parts.push(`已经改过的文件：\n${files.join("\n")}`);
  await session.appendCompaction(parts.join("\n\n"), active[cut]!.id);
  return true;
}

const asMessage = (entry: VisibleEntry): Message => (entry.type === "message" ? entry.message : { role: "user", content: entry.summary });
