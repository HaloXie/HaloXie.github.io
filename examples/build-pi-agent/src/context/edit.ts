// 让模型看不到某一条，或者换一种说法；存档里的原话不动。对照 Pi 1.12.0 的 context_edit。
import { toolCallsOf } from "../loop.ts";
import type { Entry, Session, VisibleEntry } from "../session/store.ts";
import type { Message } from "../types.ts";

/** 追加一条修改。text 为 null 就隐藏。改的是模型的调用时，配对的结果一起隐藏，写在同一行里，不会只生效一半 */
export async function editContext(session: Session, targetId: string, text: string | null): Promise<string> {
  const path = session.path();
  const target = path.find((entry) => entry.id === targetId);
  if (target?.type !== "message") throw new Error(`当前这条路上没有 ${targetId} 这条消息`);
  if (target.message.role === "toolResult" && text === null) throw new Error("结果不能单独隐藏，请隐藏发起调用的那一条");
  const calls = new Set(target.message.role === "assistant" ? toolCallsOf(target.message).map((call) => call.id) : []);
  const results = path.filter((entry) => entry.type === "message" && entry.message.role === "toolResult" && calls.has(entry.message.toolCallId));
  return session.appendContextEdit([targetId, ...results.map((entry) => entry.id)], text);
}

/** 原始路径换算成模型看到的路径 */
export function project(path: Entry[]): VisibleEntry[] {
  const edits = new Map<string, string | null>();
  for (const entry of path) if (entry.type === "context_edit") entry.ids.forEach((id, i) => edits.set(id, i === 0 ? entry.text : null));
  const shown = path.flatMap((entry): VisibleEntry[] => {
    if (entry.type === "context_edit") return []; // 这条记录自己不发给模型
    const text = edits.get(entry.id);
    if (text === undefined || entry.type !== "message") return [entry];
    return text === null ? [] : [{ ...entry, message: say(entry.message, text) }]; // null 是隐藏，有文字就替换
  });
  // 压缩记录指着的那一条被隐藏了，就改指它后面第一条还看得见的，否则留下的原文会全部丢掉
  const visible = new Set(shown.map((entry) => entry.id));
  return shown.map((entry) => {
    if (entry.type !== "compaction" || visible.has(entry.firstKeptId)) return entry;
    const at = path.findIndex((other) => other.id === entry.firstKeptId);
    const next = at < 0 ? undefined : path.slice(at).find((other) => visible.has(other.id));
    return { ...entry, firstKeptId: next?.id ?? entry.id };
  });
}

const say = (message: Message, text: string): Message =>
  message.role === "assistant" ? { ...message, content: [{ type: "text", text }], stopReason: "stop" } : { ...message, content: text };
