import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { readTool } from "./read.ts";
import { bytes, linesOf, truncateHead, truncateTail } from "./truncate.ts";

const dir = await mkdtemp(join(tmpdir(), "mini-pi-read-"));
after(() => rm(dir, { recursive: true }));
const limits = { maxLines: 3, maxBytes: 20 };
const read = async (text: string, args: object = {}) => {
  await writeFile(join(dir, "f"), text);
  return (await readTool(dir, limits).execute({ path: "f", ...args }, { toolCallId: "t" })).content;
};

test("两种上限，先到为准；只给整行", () => {
  assert.deepEqual(truncateHead(["a", "b", "c", "d"], limits), { content: "a\nb\nc", by: "lines", shownLines: 3, totalLines: 4 });
  assert.deepEqual(truncateHead(["0123456789", "0123456789"], limits), { content: "0123456789", by: "bytes", shownLines: 1, totalLines: 2 });
  assert.deepEqual(truncateTail(["a", "b", "c", "d"], limits), { content: "b\nc\nd", by: "lines", shownLines: 3, totalLines: 4 });
  assert.equal(truncateHead(["a", "b", "c"], limits).by, undefined, "刚好等于上限不算截断");
});

test("取尾时最后一行就超限：留下末尾，不切坏汉字", () => {
  const cut = truncateTail(["前面", "一二三四五六七八九十"], limits);
  assert.deepEqual([cut.content, cut.partial], ["五六七八九十", true]);
  assert.ok(bytes(cut.content) <= limits.maxBytes);
  assert.equal(truncateTail(["x".repeat(99), ""], limits).content.trim(), "x".repeat(19), "后面跟着空行也一样");
});

test("末尾的换行不多算一行", () => {
  assert.deepEqual(linesOf("a\nb\n"), ["a", "b"]);
  assert.deepEqual(linesOf(""), []);
});

test("照着提示里的 offset 一直读，能拼回原文", async () => {
  const text = Array.from({ length: 11 }, (_, i) => `第${i + 1}行`).join("\n");
  const parts: string[] = [];
  let offset: number | undefined = 1;
  while (offset !== undefined) {
    const [body = "", notice]: string[] = (await read(text, { offset })).split("\n\n[");
    parts.push(body);
    offset = notice ? Number(notice.match(/offset=(\d+)/)![1]) : undefined;
  }
  assert.equal(parts.join("\n"), text);
});

test("limit、越界、超长行、空文件", async () => {
  assert.equal(await read("a\nb\nc\n", { offset: 2, limit: 1 }), "b\n\n[显示第 2-2 行，共 3 行。接着读用 offset=3]");
  await assert.rejects(read("a\n", { offset: 9 }), /一共 1 行/);
  assert.match(await read(`${"x".repeat(50)}\nb`), /第 1 行有 50 B.*sed -n '1p'/);
  assert.equal(await read(""), "");
});
