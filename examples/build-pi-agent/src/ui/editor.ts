// 输入框：只管文字和光标，不碰终端。对照 Pi 1.12.0 的 packages/tui/src/components/editor.ts。
import type { Key } from "./input.ts";
import { graphemes, plain, visibleWidth, wrap } from "./width.ts";

const MAX_ROWS = 8; // 粘贴几百行时只显示光标附近，输入框不能把对话挤出屏幕

export class Editor {
  text = "";
  /** 光标前面有多少个 UTF-16 单元，总是落在一个完整的字的边界上 */
  cursor = 0;

  setText(text: string) {
    this.text = text;
    this.cursor = text.length;
  }
  /** 取走全部文字并清空 */
  take(): string {
    const text = this.text;
    this.setText("");
    return text;
  }

  /** 编辑类按键在这里处理并返回 true；回车、Esc 之类交给外面 */
  handle(key: Key): boolean {
    const before = this.text.slice(0, this.cursor);
    const after = this.text.slice(this.cursor);
    const previous = graphemes(before).at(-1)?.length ?? 0;
    const next = graphemes(after)[0]?.length ?? 0;
    if (key.type !== "key") this.#replace(before + plain(key.text), after);
    else if (key.name === "newline") this.#replace(`${before}\n`, after);
    else if (key.name === "backspace") this.#replace(before.slice(0, before.length - previous), after);
    else if (key.name === "delete") this.#replace(before, after.slice(next));
    else if (key.name === "left") this.cursor -= previous;
    else if (key.name === "right") this.cursor += next;
    else if (key.name === "home") this.cursor = before.lastIndexOf("\n") + 1;
    else if (key.name === "end") this.cursor += (after + "\n").indexOf("\n");
    else return false;
    return true;
  }
  #replace(before: string, after: string) {
    this.text = before + after;
    this.cursor = before.length;
  }

  render(width: number): { lines: string[]; cursor: { row: number; col: number } } {
    // 留一列给行尾的光标
    const inner = width - 3;
    const rows = wrap(this.text, inner);
    const upToCursor = wrap(this.text.slice(0, this.cursor), inner);
    const row = upToCursor.length - 1;
    const from = Math.max(0, Math.min(row - MAX_ROWS + 1, rows.length - MAX_ROWS));
    return {
      lines: rows.slice(from, from + MAX_ROWS).map((line, i) => (from + i === 0 ? "> " : "  ") + line),
      cursor: { row: row - from, col: 2 + visibleWidth(upToCursor[row]!) },
    };
  }
}
