import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { applyEdits, editTool } from "./edit.ts";
import { writeTool } from "./write.ts";

const dir = await mkdtemp(join(tmpdir(), "mini-pi-edit-"));
after(() => rm(dir, { recursive: true }));
const one = (original: string, oldText: string, newText: string) => applyEdits(original, [{ oldText, newText }]);

test("找不到、找到多处、重叠、没变化，都报错", () => {
  assert.throws(() => one("abc", "x", "y"), /没有找到/);
  assert.throws(() => one("a\na\n", "a", "b"), /出现了 2 次/);
  assert.throws(() => one("abc", "", "b"), /是空的/);
  assert.throws(() => one("abc", "b", "b"), /前后一样/);
  assert.throws(() => applyEdits("abcd", [{ oldText: "abc", newText: "" }, { oldText: "cd", newText: "" }]), /重叠/);
});

test("多处替换都按原文找，不看前一处改完的样子", () => {
  const edits = [{ oldText: "b", newText: "a" }, { oldText: "a", newText: "b" }];
  assert.equal(applyEdits("a b", edits).text, "b a");
});

test("CRLF 文件：模型给 LF 也能找到，写回去还是 CRLF，混用的行不动", () => {
  assert.deepEqual(one("a\r\nb\r\nc\n", "a\nb", "a\nx\nb"), { text: "a\r\nx\r\nb\r\nc\n", loose: [] });
  assert.equal(one("a\r\nfoo\r\nz\r\n", "\nfoo", "\nbar").text, "a\r\nbar\r\nz\r\n", "从换行开始的 oldText");
  assert.equal(one("\r\na", "\na", "b").text, "b", "文件第一个字符就是换行");
  assert.equal(one("\ufeffa\r\n", "a", "b").text, "\ufeffb\r\n", "BOM 还在");
});

test("放宽匹配：只动命中的那一段，并且说出来", () => {
  const { text, loose } = one("提示：“保存”成功，请继续（可关闭）。  \n下一行\n", '"保存"成功', '"已保存"成功');
  assert.equal(text, '提示：“已保存”成功，请继续（可关闭）。  \n下一行\n'.replace("“已保存”", '"已保存"'));
  assert.deepEqual(loose, [1]);
  assert.equal(one("a  \nb\n", "a\nb", "c").text, "c\n", "行尾空白");
});

test("精确匹配只有一处时，长得像的另一处不算重复", () => {
  assert.equal(one('say("hi")\nsay(“hi”)\n', 'say("hi")', "x").text, "x\nsay(“hi”)\n");
});

test("同一个文件的并行改动一个都不丢，经软链接改也一样；前一个失败不影响后一个", async () => {
  await writeFile(join(dir, "a.txt"), Array.from({ length: 20 }, (_, i) => `<${i}>`).join("\n"));
  await symlink(join(dir, "a.txt"), join(dir, "link.txt"));
  const edit = (path: string, oldText: string, newText: string) => editTool(dir).execute({ path, edits: [{ oldText, newText }] }, { toolCallId: "t" });
  const jobs = Array.from({ length: 20 }, (_, i) => edit(i % 2 ? "link.txt" : "a.txt", `<${i}>`, `[${i}]`));
  const failed = edit("a.txt", "没有这一段", "x");
  const last = edit("a.txt", "[0]", "[零]");
  await Promise.all(jobs);
  await assert.rejects(failed, /没有找到/);
  await last;
  assert.doesNotMatch(await readFile(join(dir, "a.txt"), "utf8"), /</);
  await writeTool(dir).execute({ path: "new/deep/b.txt", content: "hi" }, { toolCallId: "t" });
  assert.equal(await readFile(join(dir, "new/deep/b.txt"), "utf8"), "hi");
});
