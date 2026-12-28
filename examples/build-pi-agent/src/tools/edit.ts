// 精确替换。对照 Pi 1.12.0 的 packages/coding-agent/src/core/tools/edit.ts 与 edit-diff.ts。
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import type { Tool } from "../types.ts";
import { inFileOrder } from "./queue.ts";

export type Edit = { oldText: string; newText: string };

export function editTool(cwd: string): Tool {
  return {
    name: "edit",
    description: "用精确替换修改一个文件。每个 oldText 都按修改前的原文去找，必须只出现一次，彼此不能重叠。同一个文件的多处改动放在一次调用里。",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "文件路径，相对路径从工作目录算起" },
        edits: {
          type: "array",
          items: {
            type: "object",
            properties: {
              oldText: { type: "string", description: "要替换的原文，连同缩进一字不差。够短、够唯一就行" },
              newText: { type: "string", description: "替换成什么" },
            },
            required: ["oldText", "newText"],
          },
        },
      },
      required: ["path", "edits"],
    },
    execute({ path, edits }: { path: string; edits: Edit[] }, { signal }) {
      const file = resolve(cwd, path);
      return inFileOrder(file, async () => {
        const { text, loose } = applyEdits(await readFile(file, "utf8"), edits, path);
        signal?.throwIfAborted();
        await writeFile(file, text);
        const note = loose.length > 0 ? `。第 ${loose.join("、")} 处的 oldText 和原文不完全一样，是忽略引号、破折号、空格的写法之后才找到的，请读一遍确认` : "";
        return { content: `已修改 ${path}，替换了 ${edits.length} 处${note}` };
      });
    },
  };
}

/** loose：哪几处（从 1 数）是放宽之后才找到的 */
export function applyEdits(original: string, edits: Edit[], path = "文件"): { text: string; loose: number[] } {
  if (edits.length === 0) throw new Error("edits 是空的，至少要有一处替换");
  const loose: number[] = [];
  const found = edits.map(({ oldText, newText }, i) => {
    const which = edits.length === 1 ? "oldText" : `第 ${i + 1} 处的 oldText`;
    if (oldText === "") throw new Error(`${which} 是空的`);
    let hits = findAll(original, oldText, false);
    if (hits.length === 0) {
      hits = findAll(original, oldText, true);
      if (hits.length > 0) loose.push(i + 1);
    }
    if (hits.length === 0) throw new Error(`${path} 里没有找到${edits.length === 1 ? " " : ""}${which}，文件没有改动。它要和原文一字不差，包括缩进和换行；先用 read 看一遍现在的内容`);
    if (hits.length > 1) throw new Error(`${which} 在 ${path} 里出现了 ${hits.length} 次，文件没有改动。多带几行上下文，让它只对应一处`);
    return { ...hits[0]!, newText: newText.replaceAll("\r\n", "\n"), i };
  }).sort((a, b) => a.start - b.start);

  let text = "";
  let end = 0;
  for (const [n, hit] of found.entries()) {
    if (hit.start < end) throw new Error(`第 ${found[n - 1]!.i + 1} 处和第 ${hit.i + 1} 处重叠了，文件没有改动。合并成一处再改`);
    text += original.slice(end, hit.start) + hit.newText.replaceAll("\n", lineEnding(original, hit.start));
    end = hit.end;
  }
  text += original.slice(end);
  if (text === original) throw new Error(`替换前后一样，${path} 没有改动`);
  return { text, loose };
}

/** 在折叠后的文字里找，返回原文里的位置，所以没碰到的地方一个字节都不会变 */
function findAll(original: string, oldText: string, loose: boolean): { start: number; end: number }[] {
  const { text, at } = fold(original, loose);
  const needle = fold(oldText, loose).text;
  const hits: { start: number; end: number }[] = [];
  if (needle === "") return hits;
  for (let i = text.indexOf(needle); i !== -1; i = text.indexOf(needle, i + 1)) {
    const start = at[i]!;
    // 从换行开始的 oldText，命中的是 \r\n 里的 \n，要把前面的 \r 一起切走
    hits.push({ start: original.startsWith("\r\n", start - 1) ? start - 1 : start, end: at[i + needle.length - 1]! + 1 });
  }
  return hits;
}

const ALIKE: Record<string, string> = Object.fromEntries(
  Object.entries({ "'": "‘’‚‛", '"': "“”„‟", "-": "‐‑‒–—―−", " ": "\u00a0\u2002\u2003\u2009\u202f\u3000" }).flatMap(([plain, variants]) => [...variants].map((v) => [v, plain])),
);

/** 总是把 CRLF 当成 LF；loose 时再统一引号、破折号、空格，去掉行尾空白。at[i] 是第 i 个字符在原文里的位置 */
function fold(original: string, loose: boolean): { text: string; at: number[] } {
  const chars: string[] = [];
  const at: number[] = [];
  const trimEnd = () => {
    while (loose && (chars.at(-1) === " " || chars.at(-1) === "\t")) {
      chars.pop();
      at.pop();
    }
  };
  for (let i = 0; i < original.length; i++) {
    const char = original[i]!;
    if (char === "\r" && original[i + 1] === "\n") continue;
    if (char === "\n") trimEnd();
    chars.push(loose ? (ALIKE[char] ?? char) : char);
    at.push(i);
  }
  trimEnd();
  return { text: chars.join(""), at };
}

/** 替换处所在那一行用什么换行；它是最后一行时看前一行 */
function lineEnding(original: string, offset: number): string {
  let lf = original.indexOf("\n", offset);
  if (lf === -1) lf = original.lastIndexOf("\n", offset);
  return lf > 0 && original[lf - 1] === "\r" ? "\r\n" : "\n";
}
