// 读文件。对照 Pi 1.12.0 的 packages/coding-agent/src/core/tools/read.ts。
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import type { Tool } from "../types.ts";
import { bytes, DEFAULT_LIMITS, linesOf, size, truncateHead } from "./truncate.ts";

export function readTool(cwd: string, limits = DEFAULT_LIMITS): Tool {
  return {
    name: "read",
    description: `读取文本文件。一次最多返回 ${limits.maxLines === Infinity ? size(limits.maxBytes) : `${limits.maxLines} 行或 ${size(limits.maxBytes)}，先到为准`}。大文件用 offset 和 limit 分段读；需要全文时，按提示里的 offset 接着读，直到读完。`,
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "文件路径，相对路径从工作目录算起" },
        offset: { type: "integer", description: "从第几行开始，第一行是 1" },
        limit: { type: "integer", description: "最多读几行" },
      },
      required: ["path"],
    },
    async execute({ path, offset = 1, limit }: { path: string; offset?: number; limit?: number }, { signal }) {
      // shortcut: 整个文件读进内存，几百 MB 的日志会占同样多的内存；要支持时像 Pi 那样流式数行
      const all = linesOf(await readFile(resolve(cwd, path), { encoding: "utf8", signal }));
      const start = Math.max(1, offset);
      if (start > Math.max(1, all.length)) throw new Error(`offset ${offset} 超出了文件末尾，${path} 一共 ${all.length} 行`);

      const wanted = all.slice(start - 1, limit === undefined ? undefined : start - 1 + limit);
      const cut = truncateHead(wanted, limits);
      if (cut.by === "bytes" && cut.shownLines === 0) {
        const command = `sed -n '${start}p' '${path}' | head -c ${limits.maxBytes}`;
        return { content: `[第 ${start} 行有 ${size(bytes(wanted[0]!))}，超过一次 ${size(limits.maxBytes)} 的上限。用 bash 读其中一段：${command}]` };
      }
      const end = start + cut.shownLines - 1;
      if (end >= all.length) return { content: cut.content };
      const why = cut.by === "bytes" ? `，到了 ${size(limits.maxBytes)} 上限` : "";
      return { content: `${cut.content}\n\n[显示第 ${start}-${end} 行，共 ${all.length} 行${why}。接着读用 offset=${end + 1}]` };
    },
  };
}
