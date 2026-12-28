// 一行一条 JSON 的收和发。对照 Pi 1.12.0 的 core/output-guard.ts 和 modes/rpc/jsonl.ts。
import { StringDecoder } from "node:string_decoder";

export type Output = {
  /** 写完才算完成：对方读得慢，这里就等着 */
  text(text: string): Promise<void>;
  line(value: unknown): Promise<void>;
};

/**
 * 把标准输出留给协议：之后任何 console.log 都改道去标准错误，只有返回的 Output 能写进标准输出。
 * 对方关掉管道时调用 onClosed，只调一次。
 */
export function takeOverStdout(onClosed: () => void): Output {
  const { stdout, stderr } = process;
  const raw = stdout.write.bind(stdout) as (text: string, done: (error?: Error | null) => void) => boolean;
  stdout.write = ((...args: Parameters<typeof stderr.write>) => stderr.write(...args)) as typeof stdout.write;
  // 不监听 error，管道一断整个进程就带着堆栈崩掉
  let open = true;
  stdout.on("error", () => {
    if (open) onClosed();
    open = false;
  });
  const text = (value: string) => new Promise<void>((resolve) => (open ? raw(value, () => resolve()) : resolve()));
  return { text, line: (value) => text(`${JSON.stringify(value)}\n`) };
}

/** 只按 \n 切行。node:readline 还会按 U+2028、U+2029 切，而它们可以原样出现在 JSON 字符串里 */
export async function* readLines(stream: AsyncIterable<Buffer>): AsyncGenerator<string> {
  const decoder = new StringDecoder("utf8");
  let rest = "";
  for await (const chunk of stream) {
    const lines = (rest + decoder.write(chunk)).split("\n");
    rest = lines.pop()!;
    yield* lines;
  }
  rest += decoder.end();
  if (rest) yield rest;
}
