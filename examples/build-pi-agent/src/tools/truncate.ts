// 输出上限。对照 Pi 1.12.0 的 packages/coding-agent/src/core/tools/truncate.ts。

export type Limits = { maxLines: number; maxBytes: number };
/** 2000 行管住“行很多”，50 KB 管住“行很长”，先碰到哪个算哪个 */
export const DEFAULT_LIMITS: Limits = { maxLines: 2000, maxBytes: 50 * 1024 };

export type Truncated = {
  content: string;
  /** 没截断时是 undefined */
  by?: "lines" | "bytes";
  shownLines: number;
  totalLines: number;
  /** 只在取尾时出现：最后一行自己就超限，只留下了它的末尾 */
  partial?: boolean;
};

export const bytes = (text: string) => Buffer.byteLength(text, "utf8");
export const size = (n: number) => (n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

/** 末尾的换行不算多出来一行 */
export function linesOf(text: string): string[] {
  const lines = text.split("\n");
  if (lines.at(-1) === "") lines.pop();
  return lines;
}

/** 从 lines 的一头开始收整行，直到碰到上限 */
function take(lines: string[], { maxLines, maxBytes }: Limits, from: "head" | "tail"): { kept: string[]; by?: "lines" | "bytes" } {
  const kept: string[] = [];
  let used = 0;
  for (let n = 0; n < lines.length; n++) {
    if (n === maxLines) return { kept, by: "lines" };
    const line = lines[from === "head" ? n : lines.length - 1 - n]!;
    used += bytes(line) + (n > 0 ? 1 : 0);
    if (used > maxBytes) return { kept, by: "bytes" };
    kept.push(line);
  }
  return { kept };
}

/** 取头：读文件用。只给整行；第一行就超限时返回 0 行，由调用方告诉模型换个办法 */
export function truncateHead(lines: string[], limits = DEFAULT_LIMITS): Truncated {
  const { kept, by } = take(lines, limits, "head");
  return { content: kept.join("\n"), shownLines: kept.length, totalLines: lines.length, ...(by && { by }) };
}

/** 取尾：命令输出用。报错和汇总通常在最后 */
export function truncateTail(lines: string[], limits = DEFAULT_LIMITS): Truncated {
  const { kept, by } = take(lines, limits, "tail");
  // 超长的一行后面只跟着空行时，也要留下那一行的末尾，不然模型只看到几个空行
  if (by === "bytes" && kept.every((line) => line.trim() === "")) {
    const content = lastBytes(lines.slice(-kept.length - 1).join("\n"), limits.maxBytes);
    return { content, by, shownLines: kept.length + 1, totalLines: lines.length, partial: true };
  }
  return { content: kept.reverse().join("\n"), shownLines: kept.length, totalLines: lines.length, ...(by && { by }) };
}

/** 取末尾若干字节，跳过被切成两半的 UTF-8 字符 */
export function lastBytes(text: string, max: number): string {
  const buffer = Buffer.from(text, "utf8");
  let start = Math.max(0, buffer.length - max);
  while (start < buffer.length && (buffer[start]! & 0xc0) === 0x80) start++;
  return buffer.toString("utf8", start);
}
