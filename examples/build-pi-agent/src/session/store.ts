// 会话存档：一个 JSONL 文件存一棵对话树。对照 Pi 1.12.0 的 core/session-manager.ts。
import { randomUUID } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync, truncateSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { project } from "../context/edit.ts";
import type { Message } from "../types.ts";

type Base = { id: string; parentId: string | null; timestamp: string };
export type MessageEntry = Base & { type: "message"; message: Message };
/** 从 firstKeptId 起保留原文，更早的用 summary 代替 */
export type CompactionEntry = Base & { type: "compaction"; summary: string; firstKeptId: string };
/** 离开 fromId 那一支时留下的摘要 */
export type BranchSummaryEntry = Base & { type: "branch_summary"; summary: string; fromId: string };
/** 改前面某一条给模型看的样子：第一个 id 换成 text（null 表示隐藏），其余的都隐藏 */
export type ContextEditEntry = Base & { type: "context_edit"; ids: string[]; text: string | null };
export type VisibleEntry = MessageEntry | CompactionEntry | BranchSummaryEntry;
export type Entry = VisibleEntry | ContextEditEntry;
type NewEntry = Entry extends infer E ? (E extends Entry ? Omit<E, keyof Base> : never) : never;
type Header = { type: "session"; version: 1; id: string; timestamp: string; cwd: string };

export class Session {
  readonly file: string;
  #header: Header;
  #entries: Entry[] = [];
  #byId = new Map<string, Entry>();
  #leaf: string | null = null;
  #onDisk = false;

  private constructor(file: string) {
    this.file = file;
    this.#header = { type: "session", version: 1, id: randomUUID(), timestamp: new Date().toISOString(), cwd: process.cwd() };
  }

  static async open(file: string): Promise<Session> {
    const session = new Session(file);
    // 不存在就先不建：只打开没说话，不该留下空文件
    if (!existsSync(file) || statSync(file).size === 0) return session;
    const text = readFileSync(file, "utf8");
    const [header, ...entries] = text.split("\n").flatMap(parseLine);
    if (header?.type !== "session") throw new Error(`${file} 不是会话文件`);
    session.#header = header;
    session.#onDisk = true;
    for (const entry of entries as Entry[]) session.#remember(entry);
    // 上次写到一半：补一个换行，免得下一条接在半行后面，一起作废
    if (!text.endsWith("\n")) appendFileSync(file, "\n");
    return session;
  }

  get id() {
    return this.#header.id;
  }
  /** 当前位置，下一条会接在它后面。null 表示还没有任何条目 */
  get leaf() {
    return this.#leaf;
  }
  entries(): Entry[] {
    return [...this.#entries];
  }

  async append(message: Message): Promise<string> {
    return this.#write({ type: "message", message });
  }
  async appendCompaction(summary: string, firstKeptId: string): Promise<string> {
    return this.#write({ type: "compaction", summary, firstKeptId });
  }
  /** 只管写。校验和配对在 context/edit.ts 的 editContext */
  async appendContextEdit(ids: string[], text: string | null): Promise<string> {
    return this.#write({ type: "context_edit", ids, text });
  }

  /** 回到某一条。只动指针，不写文件，也不删任何东西 */
  branch(entryId: string | null): void {
    if (entryId !== null && !this.#byId.has(entryId)) throw new Error(`没有 ${entryId} 这一条`);
    this.#leaf = entryId;
  }
  /** 回去，并把离开的那一支写成摘要带上 */
  async branchWithSummary(entryId: string | null, summary: string): Promise<string> {
    const fromId = this.#leaf;
    if (fromId === null) throw new Error("还没有内容，没有可以离开的分支");
    this.branch(entryId);
    try {
      return this.#write({ type: "branch_summary", summary, fromId });
    } catch (error) {
      this.#leaf = fromId;
      throw error;
    }
  }

  /** 从根走到某一条，默认走到当前位置 */
  path(to: string | null = this.#leaf): Entry[] {
    const path: Entry[] = [];
    for (let at = to; at !== null; ) {
      const entry = this.#byId.get(at);
      if (!entry) break;
      path.push(entry);
      at = entry.parentId;
    }
    return path.reverse();
  }

  /** 当前这条路径在模型眼里的样子：隐藏的拿掉，替换的换好 */
  visiblePath(): VisibleEntry[] {
    return project(this.path());
  }

  /** 发给模型的消息：当前这条路径，压缩过的部分换成摘要 */
  messages(): Message[] {
    const path = this.visiblePath();
    const last = path.findLastIndex((entry) => entry.type === "compaction");
    const compaction = path[last];
    if (compaction?.type !== "compaction") return path.flatMap(toMessage);
    const firstKept = path.findIndex((entry) => entry.id === compaction.firstKeptId);
    return [
      note("之前的对话已压缩，摘要如下", compaction.summary),
      ...path.slice(firstKept < 0 ? last : firstKept, last).flatMap(toMessage),
      ...path.slice(last + 1).flatMap(toMessage),
    ];
  }

  #write(body: NewEntry): string {
    const entry = { ...body, id: this.#newId(), parentId: this.#leaf, timestamp: new Date().toISOString() } as Entry;
    const line = `${JSON.stringify(entry)}\n`;
    if (!this.#onDisk) {
      mkdirSync(dirname(this.file), { recursive: true });
      writeFileSync(this.file, `${JSON.stringify(this.#header)}\n${line}`);
      this.#onDisk = true;
    } else {
      const size = statSync(this.file).size;
      try {
        appendFileSync(this.file, line);
      } catch (error) {
        // 磁盘满时可能已经写进去半行，退回原来的长度
        truncateSync(this.file, size);
        throw error;
      }
    }
    // 写成功了才算数，否则后面的条目会指向一个文件里没有的上级
    this.#remember(entry);
    return entry.id;
  }

  #remember(entry: Entry) {
    this.#entries.push(entry);
    this.#byId.set(entry.id, entry);
    this.#leaf = entry.id;
  }
  #newId(): string {
    const id = randomUUID().slice(0, 8);
    return this.#byId.has(id) ? this.#newId() : id;
  }
}

function parseLine(line: string): any[] {
  try {
    return line.trim() ? [JSON.parse(line)] : [];
  } catch {
    return []; // 只可能是没写完的半行，跳过它，其余照读
  }
}

const note = (title: string, summary: string): Message => ({ role: "user", content: `${title}：\n<summary>\n${summary}\n</summary>` });

function toMessage(entry: VisibleEntry): Message[] {
  if (entry.type === "message") return [entry.message];
  if (entry.type === "branch_summary") return [note("刚才试过另一条路，又回到了这里。那条路的摘要", entry.summary)];
  return []; // 更早的压缩记录：内容已经并进最新一次的摘要
}
