// 回到过去的某一条。对照 Pi 1.12.0 的 core/compaction/branch-summarization.ts。
import { project } from "../context/edit.ts";
import type { ModelStream } from "../types.ts";
import type { Entry, Session } from "./store.ts";
import { modifiedFiles, serialize, summarize } from "./summarize.ts";

const INSTRUCTIONS = `用户试过上面这条路，现在回到更早的位置重新开始。写一份摘要，让后面的对话知道这条路上发生过什么：
- 想达到什么
- 试了什么，结果怎样
- 为什么可能没有继续
每项一两句。原样保留文件路径、函数名和报错。`;

/** 离开的那一支：现在这条路径上有、目标路径上没有的条目 */
export function leftBehind(session: Session, targetId: string | null): Entry[] {
  const kept = new Set(session.path(targetId).map((entry) => entry.id));
  return session.path().filter((entry) => !kept.has(entry.id));
}

/**
 * 选中一条用户消息时，回到它前面，并把原话还回来放进输入框；选中别的，就停在那一条。
 * 传了 model 就先总结离开的那一支；总结失败会抛错，位置不变。
 */
export async function switchBranch(session: Session, targetId: string, options: { model?: ModelStream; signal?: AbortSignal } = {}) {
  const target = session.entries().find((entry) => entry.id === targetId);
  if (!target) throw new Error(`没有 ${targetId} 这一条`);
  const asked = target.type === "message" && target.message.role === "user" ? target.message.content : undefined;
  const goto = asked === undefined ? targetId : target.parentId;

  const left = leftBehind(session, goto);
  const messages = messagesIn(project(left));
  const files = modifiedFiles(messagesIn(left)); // 数原始记录：藏掉一次写入，磁盘照样改过
  const parts = options.model && messages.length > 0 ? [await summarize(options.model, serialize(messages), INSTRUCTIONS, options.signal)] : [];
  // 文件不会跟着对话回退，这句话不管要不要摘要都得说
  if (files.length > 0) parts.push(`磁盘上的文件没有跟着对话回退，仍是那条路改过的样子。动它们之前先重新读：\n${files.join("\n")}`);
  if (parts.length > 0) await session.branchWithSummary(goto, parts.join("\n\n"));
  else session.branch(goto);
  return { draft: asked, files };
}

const messagesIn = (entries: Entry[]) => entries.flatMap((entry) => (entry.type === "message" ? [entry.message] : []));
