import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { Editor } from "./editor.ts";
import { InputParser, type Key } from "./input.ts";
import { Renderer } from "./render.ts";
import { VirtualTerminal } from "./vt.ts";
import { plain, visibleWidth, wrap } from "./width.ts";

test("宽度：中文、emoji、半面国旗占两列，颜色不占列", () => {
  for (const [text, width] of [["ok", 2], ["中文", 4], ["👨‍👩‍👧", 2], ["🇨", 2], ["1️⃣", 2], ["ｱ", 1], ["\x1b[31m红\x1b[0m", 2]] as const) assert.equal(visibleWidth(text), width, text);
});
test("折行不超宽，也不拆开一个字", () => {
  assert.deepEqual(wrap("ab中文\n\n👨‍👩‍👧x", 3), ["ab", "中", "文", "", "👨‍👩‍👧x"]);
});
test("工具输出里的控制序列不会写进终端", () => {
  assert.equal(plain("a\x1b[2Jb\rc\td\ne"), "abc   d\ne");
});

test("只写变化的行，光标放到指定位置", () => {
  const vt = new VirtualTerminal(10, 5);
  const renderer = new Renderer(vt);
  renderer.render(["一", "二", "三"], { row: 1, col: 2 });
  assert.deepEqual(vt.cursor, { x: 2, y: 1 });
  vt.touched.clear();
  renderer.render(["一", "二", "叁"]);
  assert.deepEqual([...vt.touched], [2]);
  const bytes = vt.bytes;
  renderer.render(["一", "二", "叁"]);
  assert.equal(vt.bytes, bytes);
});
test("随机增删改以后，画面始终等于内容的末尾", () => {
  let seed = 1;
  const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  for (let round = 0; round < 200; round++) {
    const vt = new VirtualTerminal(8, 5);
    const renderer = new Renderer(vt);
    let lines: string[] = ["起"];
    for (let step = 0; step < 15; step++) {
      lines = [...lines];
      const at = random(lines.length);
      const action = random(3);
      if (action === 0) lines.splice(at, 0, `行${random(99)}`);
      else if (action === 1) lines[at] = `改${random(99)}中`;
      else if (lines.length > 1) lines.splice(at, 1);
      renderer.render(lines, { row: lines.length - 1, col: 0 });
      const all = [...vt.scrollback, ...vt.screen];
      while (all.at(-1) === "") all.pop();
      assert.deepEqual(all.slice(-Math.min(lines.length, vt.screen.filter(Boolean).length)), lines.slice(-vt.screen.filter(Boolean).length));
    }
  }
});
test("超宽的行直接报错；改窗口大小时全部重画", () => {
  const vt = new VirtualTerminal(4, 5);
  const size = { columns: 4, rows: 5, write: (data: string) => vt.write(data) };
  const renderer = new Renderer(size);
  assert.throws(() => renderer.render(["中文字"]), /宽 6 列/);
  renderer.render(["ab"]);
  size.columns = 3;
  renderer.render(["ab"]);
  assert.equal(renderer.fullRedraws, 1);
});

async function keysOf(chunks: (string | Buffer)[], gap = 0) {
  const keys: Key[] = [];
  const parser = new InputParser((key) => void keys.push(key), { escapeMs: 10 });
  for (const chunk of chunks) {
    parser.push(Buffer.from(chunk as string));
    if (gap) await sleep(gap);
  }
  await sleep(70);
  return keys.map((key) => (key.type === "key" ? key.name : `${key.type}:${key.text}`));
}
test("拆开的序列拼回去，挤在一起的分开", async () => {
  assert.deepEqual(await keysOf(["\x1b", "[", "A"]), ["up"]);
  assert.deepEqual(await keysOf(["好\r再\x1b[D"]), ["text:好", "enter", "text:再", "left"]);
  assert.deepEqual(await keysOf([Buffer.from("你").subarray(0, 2), Buffer.from("你").subarray(2)]), ["text:你"]);
  assert.deepEqual(await keysOf(["\x1b"]), ["escape"]);
  assert.deepEqual(await keysOf(["\x1b\x1b[A"]), ["escape", "up"]);
  assert.deepEqual(await keysOf(["\x1b["]), []); // 残缺序列不当文字
});
test("粘贴是一次输入，标记被拆开也认得", async () => {
  assert.deepEqual(await keysOf(["\x1b[200~a\rb\x1b[2", "01~\r"]), ["paste:a\nb", "enter"]);
});

test("编辑器按字移动和删除，光标列数按显示宽度算", () => {
  const editor = new Editor();
  editor.handle({ type: "text", text: "中👨‍👩‍👧x" });
  editor.handle({ type: "key", name: "left" });
  editor.handle({ type: "key", name: "backspace" });
  assert.equal(editor.text, "中x");
  assert.deepEqual(editor.render(20), { lines: ["> 中x"], cursor: { row: 0, col: 4 } });
  assert.equal(editor.handle({ type: "key", name: "enter" }), false);
});
test("粘贴很多行时，输入框只显示光标附近", () => {
  const editor = new Editor();
  editor.handle({ type: "paste", text: Array.from({ length: 100 }, (_, i) => `第${i}行`).join("\n") });
  const { lines, cursor } = editor.render(20);
  assert.equal(lines.length, 8);
  assert.equal(lines[cursor.row], "  第99行");
});
