// 跑命令。对照 Pi 1.12.0 的 packages/coding-agent/src/core/tools/bash.ts 与 utils/child-process.ts。
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { closeSync, openSync, writeSync } from "node:fs";
import { constants, tmpdir } from "node:os";
import { join } from "node:path";
import type { Tool } from "../types.ts";
import { DEFAULT_LIMITS, type Limits, linesOf, size, truncateTail } from "./truncate.ts";

/** shell 退出后，管道安静多久就不再等。留在后台的进程会一直占着管道，不能等它关 */
const IDLE_MS = 100;
/** 再大 setTimeout 会溢出，变成立刻触发 */
const MAX_TIMEOUT = 2 ** 31 / 1000 - 1;

export function bashTool(cwd: string, limits = DEFAULT_LIMITS): Tool {
  return {
    name: "bash",
    description: `在工作目录里执行一条 bash 命令，返回标准输出和标准错误。只保留最后 ${limits.maxLines} 行或 ${size(limits.maxBytes)}，完整输出会存成文件。没有默认超时，可能不会自己结束的命令请写 timeout。`,
    parameters: {
      type: "object",
      properties: { command: { type: "string", description: "要执行的命令" }, timeout: { type: "number", description: "最多跑几秒" } },
      required: ["command"],
    },
    async execute({ command, timeout }: { command: string; timeout?: number }, { signal, onUpdate }) {
      if (timeout !== undefined && !(timeout > 0 && timeout <= MAX_TIMEOUT)) throw new Error(`timeout 的单位是秒，要大于 0，不超过 ${Math.floor(MAX_TIMEOUT)}`);
      signal?.throwIfAborted();
      const output = new Output(limits);
      let dirty = false;
      const ticker = onUpdate && setInterval(() => dirty && ((dirty = false), onUpdate({ content: output.render() })), 100);
      try {
        const end = await run(command, cwd, { timeout, signal, onData: (chunk) => (output.add(chunk), (dirty = true)) });
        const text = output.render();
        const say = (status: string) => (text ? `${text}\n\n[${status}]` : `[没有输出。${status}]`);
        if (end.why === "aborted") throw new Error(say("命令被取消，已经结束它和同一组的进程"));
        if (end.why === "timeout") {
          throw new Error(say(end.shellDone ? `到了 ${timeout} 秒的上限。命令本身早就以退出码 ${end.code} 结束，但它留在后台的进程一直在输出，已经一起结束` : `超过 ${timeout} 秒，已经结束这条命令和同一组的进程`));
        }
        if (end.code !== 0) throw new Error(say(`退出码 ${end.code}`));
        return { content: text || "（没有输出）" };
      } finally {
        clearInterval(ticker);
        output.close();
      }
    },
  };
}

type End = { code: number; why?: "timeout" | "aborted"; shellDone?: boolean };

function run(command: string, cwd: string, { timeout, signal, onData }: { timeout?: number; signal?: AbortSignal; onData: (chunk: Buffer) => void }): Promise<End> {
  return new Promise((resolve, reject) => {
    // detached：让 shell 当一个新进程组的组长，它启动的进程默认都在这个组里。只支持 macOS 和 Linux
    const child = spawn("/bin/bash", ["-c", command], { cwd, detached: true, stdio: ["ignore", "pipe", "pipe"] });
    let why: End["why"];
    let shellDone = false;
    let exitCode = 0;
    let idle: NodeJS.Timeout | undefined;

    const stop = (reason: End["why"]) => {
      why ??= reason;
      killGroup(child.pid);
      if (shellDone) finish(true);
    };
    const onAbort = () => stop("aborted");
    const timer = timeout === undefined ? undefined : setTimeout(() => stop("timeout"), timeout * 1000);
    signal?.addEventListener("abort", onAbort, { once: true });

    const cleanup = () => {
      clearTimeout(timer);
      clearTimeout(idle);
      signal?.removeEventListener("abort", onAbort);
      child.stdout.destroy();
      child.stderr.destroy();
    };
    const finish = (afterShell = false) => {
      cleanup();
      resolve({ code: exitCode, ...(why && { why, shellDone: afterShell }) });
    };
    const wait = () => {
      clearTimeout(idle);
      idle = setTimeout(finish, IDLE_MS);
    };
    for (const pipe of [child.stdout, child.stderr]) {
      pipe.on("data", (chunk: Buffer) => {
        onData(chunk);
        // 已经决定结束了就不再续等：逃出进程组的进程可能一直在写
        if (shellDone && !why) wait();
      });
    }
    child.once("error", (error) => {
      cleanup();
      reject(error);
    });
    child.once("exit", (code, name) => {
      shellDone = true;
      exitCode = code ?? 128 + (name ? constants.signals[name] : 0);
      wait();
    });
    // 管道都关了，说明没有别的进程在占用，不用再等
    child.once("close", () => finish());
  });
}

/** 负数的 pid 表示整个进程组 */
function killGroup(pid: number | undefined) {
  if (pid === undefined) return;
  try {
    process.kill(-pid, "SIGKILL");
  } catch {
    // 组里已经没有进程了
  }
}

/** 内存里只留末尾一段；超过上限后，完整输出写进临时文件 */
class Output {
  #limits: Limits;
  #tail = Buffer.alloc(0);
  #total = 0;
  #newlines = 0;
  #file?: { path: string; fd: number };

  constructor(limits: Limits) {
    this.#limits = limits;
  }

  add(chunk: Buffer) {
    this.#total += chunk.length;
    for (const byte of chunk) if (byte === 10) this.#newlines++;
    const { maxBytes, maxLines } = this.#limits;
    if (!this.#file && (this.#total > maxBytes || this.#newlines > maxLines)) {
      const path = join(tmpdir(), `mini-pi-bash-${randomUUID()}.log`);
      this.#file = { path, fd: openSync(path, "wx", 0o600) };
      writeSync(this.#file.fd, this.#tail);
    }
    if (this.#file) writeSync(this.#file.fd, chunk);
    this.#tail = Buffer.concat([this.#tail, chunk]);
    if (this.#tail.length > maxBytes * 4) this.#tail = Buffer.from(this.#tail.subarray(-maxBytes * 2));
  }

  render(): string {
    let text = this.#tail.toString("utf8");
    // 开头那一行被切掉了一半，不要
    if (this.#tail.length < this.#total && text.includes("\n")) text = text.slice(text.indexOf("\n") + 1);
    const cut = truncateTail(linesOf(text), this.#limits);
    if (!this.#file) return cut.content;
    const total = this.#newlines + (this.#tail.at(-1) === 10 ? 0 : 1);
    const shown = cut.partial ? `最后 ${size(this.#limits.maxBytes)}，这一行太长，只留了末尾` : `第 ${total - cut.shownLines + 1}-${total} 行，共 ${total} 行`;
    return `${cut.content}\n\n[显示${shown}。完整输出在 ${this.#file.path}]`;
  }

  close() {
    if (this.#file) closeSync(this.#file.fd);
  }
}
