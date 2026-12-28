// 把 stdin 来的字节切成一次次按键。对照 Pi 1.12.0 的 packages/tui/src/stdin-buffer.ts。
import { StringDecoder } from "node:string_decoder";

export type Key = { type: "text" | "paste"; text: string } | { type: "key"; name: string };

const PASTE_START = "\x1b[200~";
const PASTE_END = "\x1b[201~";
/** 一条完整的按键序列：CSI（ESC [ … 字母或 ~）、SS3（ESC O x）、Alt 加一个键 */
const complete = /^\x1b(?:\[[0-?]*[ -/]*[@-~]|O.|[^[O\x1b])/s;
const names: Record<string, string> = {
  "\r": "enter",
  "\n": "newline", // Ctrl+J。Shift+Enter 在很多终端里和 Enter 发的是同一个字节，分不出来
  "\x1b\r": "alt+enter",
  "\x7f": "backspace",
  "\b": "backspace",
  "\x03": "ctrl+c",
  "\x04": "ctrl+d",
  "\x1b[A": "up",
  "\x1b[B": "down",
  "\x1b[C": "right",
  "\x1b[D": "left",
  "\x1b[H": "home",
  "\x1b[F": "end",
  "\x01": "home",
  "\x05": "end",
  "\x1b[3~": "delete",
};

export class InputParser {
  #decoder = new StringDecoder("utf8"); // 一个汉字三个字节，也可能被拆到两次里
  #buffer = "";
  #pasting = false;
  #timer?: NodeJS.Timeout;
  #onKey: (key: Key) => void;
  #escapeMs: number;

  /** escapeMs：单独一个 ESC 等多久才算用户真的按了 Esc */
  constructor(onKey: (key: Key) => void, { escapeMs = process.env.SSH_CONNECTION ? 100 : 10 } = {}) {
    this.#onKey = onKey;
    this.#escapeMs = escapeMs;
  }

  push(chunk: Buffer) {
    clearTimeout(this.#timer);
    this.#buffer += this.#decoder.write(chunk);
    while (this.#step());
    if (this.#buffer && !this.#pasting) {
      this.#timer = setTimeout(() => this.#giveUp(), this.#buffer === "\x1b" ? this.#escapeMs : 50);
    }
  }

  /** 认出一个按键就返回 true；剩下的不够认，返回 false 等下一段 */
  #step(): boolean {
    const buffer = this.#buffer;
    if (this.#pasting) {
      const end = buffer.indexOf(PASTE_END);
      if (end < 0) return false;
      this.#pasting = false;
      this.#buffer = buffer.slice(end + PASTE_END.length);
      // 终端把粘贴内容里的换行发成 \r，和回车键一模一样
      this.#onKey({ type: "paste", text: buffer.slice(0, end).replace(/\r\n?/g, "\n") });
      return true;
    }
    if (!buffer) return false;
    if (buffer[0] !== "\x1b") {
      const text = /^[^\x00-\x1f\x7f]+/.exec(buffer)?.[0];
      if (text) this.#onKey({ type: "text", text });
      else this.#key(buffer[0]!);
      this.#buffer = buffer.slice(text?.length ?? 1);
      return true;
    }
    if (buffer.startsWith(PASTE_START)) {
      this.#pasting = true;
      this.#buffer = buffer.slice(PASTE_START.length);
      return true;
    }
    const sequence = buffer[1] === "\x1b" ? "\x1b" : complete.exec(buffer)?.[0];
    if (!sequence) return false;
    this.#buffer = buffer.slice(sequence.length);
    this.#key(sequence);
    return true;
  }

  #giveUp() {
    const rest = this.#buffer;
    this.#buffer = "";
    if (rest === "\x1b") this.#key(rest); // 等不到下文，就是 Esc 键。其余是残缺序列，丢掉也不当文字输入
  }
  #key(sequence: string) {
    const name = sequence === "\x1b" ? "escape" : names[sequence];
    if (name) this.#onKey({ type: "key", name });
  }
}
