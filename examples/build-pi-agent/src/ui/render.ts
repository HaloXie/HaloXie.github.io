// 只重画变化的行。对照 Pi 1.12.0 的 packages/tui/src/tui-main-screen.ts。
import { visibleWidth } from "./width.ts";

export type Screen = { readonly columns: number; readonly rows: number; write(data: string): unknown };

const BEGIN = "\x1b[?2026h"; // 告诉终端：先攒着，别画
const END = "\x1b[?2026l"; // 攒够一帧了，一次画出来
const CLEAR = "\x1b[2J\x1b[H\x1b[3J"; // 清屏、光标回左上角、清掉回滚区

export class Renderer {
  /** 整屏重画了几次。正常使用时只该在改窗口大小时增加 */
  fullRedraws = 0;
  #screen: Screen;
  #lines: string[] = [];
  /** 光标现在停在第几行，按内容的行号数 */
  #row = 0;
  /** 屏幕最上面那行是内容的第几行。比它小的已经滚进回滚区，改不了了 */
  #top = 0;
  #size = "";

  constructor(screen: Screen) {
    this.#screen = screen;
  }

  /** lines：完整内容，每行不超过终端宽度；cursor：光标该停在哪，输入法的候选框跟着它走 */
  render(lines: string[], cursor?: { row: number; col: number }) {
    const { columns, rows } = this.#screen;
    if (lines.length === 0) lines = [""];
    // 超宽的行会被终端自己折成两行，之后每次上移都差一行。宁可当场报错，也不留一个慢慢错位的画面
    const checked = (line: string) => {
      const width = visibleWidth(line);
      if (width > columns) throw new Error(`这一行宽 ${width} 列，终端只有 ${columns} 列：${line}`);
      return line;
    };

    const old = this.#lines;
    const differs = (i: number) => lines[i] !== old[i];
    let first = lines.findIndex((_, i) => differs(i));
    if (first < 0 && old.length > lines.length) first = lines.length - 1; // 只少了几行：从最后一行开始收拾
    const size = `${columns}x${rows}`;
    const resized = this.#size !== "" && this.#size !== size;

    let out = "";
    if (resized || (first >= 0 && first < this.#top)) {
      this.fullRedraws++;
      out = CLEAR + lines.map(checked).join("\r\n");
      this.#row = lines.length - 1;
      this.#top = Math.max(0, lines.length - rows);
    } else if (first >= 0) {
      let last = lines.length - 1;
      while (last > first && !differs(last)) last--;
      // 新增的行还不存在，光标下不去，要从上一行换行过去
      const appending = first > 0 && first === old.length;
      out = this.#moveTo(appending ? first - 1 : first) + (appending ? "\r\n" : "\r");
      out += lines.slice(first, last + 1).map((line) => `\x1b[2K${checked(line)}`).join("\r\n");
      this.#row = last;
      if (old.length > lines.length) out += `${this.#moveTo(lines.length - 1)}\r\n\x1b[J\x1b[1A`;
      this.#top = Math.max(this.#top, this.#row - rows + 1);
    }
    if (cursor) out += `${this.#moveTo(cursor.row)}\x1b[${cursor.col + 1}G`;
    if (out) this.#screen.write(BEGIN + out + END);
    this.#lines = lines;
    this.#size = size;
  }

  /** 退出前把光标放到内容下面，免得 shell 提示符盖住最后几行 */
  finish() {
    this.#screen.write(`${this.#moveTo(this.#lines.length - 1)}\r\n`);
  }

  #moveTo(row: number): string {
    const delta = row - this.#row;
    this.#row = row;
    return delta === 0 ? "" : delta > 0 ? `\x1b[${delta}B` : `\x1b[${-delta}A`;
  }
}

/** 最多每 ms 毫秒画一次，多余的请求合并；now() 用于按键，立刻画 */
export function throttled(draw: () => void, ms = 16) {
  let timer: NodeJS.Timeout | undefined;
  let last = -Infinity;
  const now = () => {
    clearTimeout(timer);
    timer = undefined;
    last = performance.now();
    draw();
  };
  return {
    now,
    request: () => void (timer ??= setTimeout(now, Math.max(0, ms - (performance.now() - last)))),
    stop: () => clearTimeout(timer),
  };
}
