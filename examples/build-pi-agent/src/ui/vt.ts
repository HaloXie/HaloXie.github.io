// 极小的虚拟终端，只认 render.ts 会写出的那几种序列。给测试和第 19 课用，不占用真实终端。
import type { Screen } from "./render.ts";
import { graphemes, graphemeWidth } from "./width.ts";

export class VirtualTerminal implements Screen {
  bytes = 0;
  /** 滚出屏幕的行。真实终端里它们只能看，不能改 */
  scrollback: string[] = [];
  /** 这段时间里被写过或清过的屏幕行 */
  touched = new Set<number>();
  #cells: string[][];
  #x = 0;
  #y = 0;
  readonly columns: number;
  readonly rows: number;

  constructor(columns = 80, rows = 24) {
    this.columns = columns;
    this.rows = rows;
    this.#cells = Array.from({ length: rows }, () => this.#blank());
  }
  #blank = () => Array<string>(this.columns).fill(" ");

  get screen(): string[] {
    return this.#cells.map((row) => row.join("").trimEnd());
  }
  get cursor() {
    return { x: Math.min(this.#x, this.columns - 1), y: this.#y };
  }

  write(data: string) {
    this.bytes += Buffer.byteLength(data);
    // 要么是一条控制序列，要么是回车换行，要么是一段普通文字
    for (const [token, params, final] of data.matchAll(/\x1b\[([?\d;]*)([A-Za-z])|[\r\n]|[^\x1b\r\n]+/g)) {
      if (token === "\r") this.#x = 0;
      else if (token === "\n") this.#down();
      else if (final) this.#control(final, params!);
      else for (const grapheme of graphemes(token)) this.#put(grapheme);
    }
  }

  #put(grapheme: string) {
    const width = graphemeWidth(grapheme);
    if (width === 0) return;
    if (this.#x + width > this.columns) {
      this.#x = 0;
      this.#down();
    }
    this.#cells[this.#y]![this.#x] = grapheme;
    if (width === 2) this.#cells[this.#y]![this.#x + 1] = "";
    this.#x += width;
    this.touched.add(this.#y);
  }
  #down() {
    if (this.#y < this.rows - 1) return void this.#y++;
    this.scrollback.push(this.#cells.shift()!.join("").trimEnd());
    this.#cells.push(this.#blank());
  }
  #clearRow(y: number) {
    this.#cells[y] = this.#blank();
    this.touched.add(y);
  }
  #control(final: string, params: string) {
    const n = Number(params) || 1;
    if (final === "A") this.#y = Math.max(0, this.#y - n); // 顶到第一行就停，上不去回滚区
    else if (final === "B") this.#y = Math.min(this.rows - 1, this.#y + n);
    else if (final === "G") this.#x = n - 1;
    else if (final === "H") this.#x = this.#y = 0;
    else if (final === "K") this.#clearRow(this.#y);
    else if (final === "J" && params === "3") this.scrollback = [];
    else if (final === "J") for (let y = params === "2" ? 0 : this.#y; y < this.rows; y++) this.#clearRow(y);
  }
}
