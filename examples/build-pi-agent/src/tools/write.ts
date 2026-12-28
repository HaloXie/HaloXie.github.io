// 新建或整个覆盖。对照 Pi 1.12.0 的 packages/coding-agent/src/core/tools/write.ts。
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import type { Tool } from "../types.ts";
import { inFileOrder } from "./queue.ts";

export function writeTool(cwd: string): Tool {
  return {
    name: "write",
    description: "新建文件，或者整个覆盖已有文件，缺的目录会一起建。只改一部分时用 edit。",
    parameters: {
      type: "object",
      properties: { path: { type: "string", description: "文件路径，相对路径从工作目录算起" }, content: { type: "string", description: "完整内容" } },
      required: ["path", "content"],
    },
    execute({ path, content }: { path: string; content: string }, { signal }) {
      const file = resolve(cwd, path);
      return inFileOrder(file, async () => {
        signal?.throwIfAborted();
        await mkdir(dirname(file), { recursive: true });
        await writeFile(file, content);
        return { content: `已写入 ${path}` };
      });
    },
  };
}
