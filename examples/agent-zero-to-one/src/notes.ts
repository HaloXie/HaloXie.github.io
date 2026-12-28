import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export interface Note { key: string; title: string; body: string }

/** 模拟一个外部系统：同一个 key 只会写入一次，重复提交返回第一次的结果。 */
export class NoteBoard {
  readonly dir: string;
  constructor(dir: string) {
    this.dir = dir;
    mkdirSync(dir, { recursive: true });
  }
  publish(note: Note): "created" | "already_exists" {
    const path = join(this.dir, `${note.key}.json`);
    try {
      writeFileSync(path, JSON.stringify(note), { flag: "wx" }); // wx：文件已存在就失败，由文件系统保证只写一次
      return "created";
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "EEXIST") return "already_exists";
      throw error;
    }
  }
  find(key: string): Note | undefined {
    const path = join(this.dir, `${key}.json`);
    return existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as Note) : undefined;
  }
  count = () => readdirSync(this.dir).length;
}

/** 键由程序从「哪次任务、发什么」算出来，不让模型自己编。 */
export const idempotencyKey = (taskId: string, title: string, body: string) =>
  createHash("sha256").update(JSON.stringify([taskId, title, body])).digest("hex").slice(0, 16);
