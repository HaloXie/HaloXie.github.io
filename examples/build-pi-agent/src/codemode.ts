// 让模型写一段脚本来调工具，中间结果不进上下文。对照 Pi 1.12.0 的 packages/codemode。
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import { DEFAULT_LIMITS, linesOf, size, truncateHead } from "./tools/truncate.ts";
import type { ExecuteTools, JsonSchema, Tool } from "./types.ts";

/**
 * 给脚本用的 read、bash 要用这个上限创建。平时的 2000 行、50 KB 是为了省上下文，
 * 脚本拿到的内容不进上下文；截掉的话，脚本会对着半个文件算出一个错的数，而且不报错
 */
export const SCRIPT_LIMITS = { maxLines: Infinity, maxBytes: 1024 * 1024 };

export type CodemodeOptions = {
  /** 和循环用同一个执行器，脚本里的调用才不会绕过校验和审批。没有默认值，免得忘了传 */
  executeTools: ExecuteTools;
  timeoutMs?: number;
};
/** 子进程里的脚本拿得到 process.send，能绕过下面的 CHILD 直接发消息，所以宿主收到什么都要当成不可信的 */
type FromScript = { type: "call"; id: number; name: string; args: Record<string, unknown> } | { type: "output"; text: string } | { type: "done"; value?: string } | { type: "failed"; error: string };

/** 脚本一直输出时，攒在宿主内存里的上限 */
const MAX_OUTPUT_CHARS = 1024 * 1024;

/** 子进程里的全部代码：等宿主发来脚本，把 tools.x() 变成消息，把结果和输出发回去 */
const CHILD = `
const send = process.send.bind(process);
const waiting = new Map();
const show = (value) => (typeof value === "string" ? value : JSON.stringify(value) ?? String(value));
let next = 0;
process.on("message", async (message) => {
  if (message.type === "result") {
    const { resolve, reject } = waiting.get(message.id);
    waiting.delete(message.id);
    return message.ok ? resolve(message.content) : reject(new Error(message.content));
  }
  const tools = Object.fromEntries(message.names.map((name) => [name, (args = {}) => new Promise((resolve, reject) => {
    waiting.set(++next, { resolve, reject });
    send({ type: "call", id: next, name, args });
  })]));
  const log = (...values) => send({ type: "output", text: values.map(show).join(" ") });
  try {
    const run = new (async () => {}).constructor("tools", "console", message.code);
    const value = await run(tools, { log, info: log, warn: log, error: log });
    send({ type: "done", value: value === undefined ? undefined : show(value) });
  } catch (error) {
    send({ type: "failed", error: String(error) });
  }
});`;

export function codemodeTool(tools: Tool[], { executeTools, timeoutMs = 120_000 }: CodemodeOptions): Tool {
  return {
    name: "codemode",
    description: `执行一段 JavaScript，在里面批量调用工具。适合要调很多次、只关心汇总结果的事；只调一两次就直接调工具。
代码是一个异步函数的函数体，可以直接 await 和 return。只有 console.log 和 return 的内容会回到你这里，中间结果不会。没有文件、网络和 Node 接口，只能用下面这些工具，失败时抛错。返回的都是字符串，内容是 JSON 的要先 JSON.parse：
${tools.map((tool) => `- tools.${tool.name}(args: ${signature(tool.parameters)}): Promise<string>  // ${tool.description}`).join("\n")}`,
    parameters: { type: "object", properties: { code: { type: "string", description: "JavaScript 代码" } }, required: ["code"] },
    async execute({ code }: { code: string }, { toolCallId, signal }) {
      const output: string[] = [];
      const calls: { name: string; args: unknown; isError: boolean }[] = [];
      const controller = new AbortController();
      const stop = AbortSignal.any([controller.signal, AbortSignal.timeout(timeoutMs), ...(signal ? [signal] : [])]);
      let sequential: Promise<unknown> = Promise.resolve();

      const child = spawn(process.execPath, ["--permission", "--max-old-space-size=128", "--input-type=module", "-e", CHILD], {
        cwd: tmpdir(),
        env: {},
        stdio: ["ignore", "ignore", "ignore", "ipc"],
      });
      const failure = await new Promise<string | undefined>((resolve) => {
        stop.addEventListener("abort", () => resolve(signal?.aborted ? "被取消" : `超过 ${timeoutMs / 1000} 秒，已结束`), { once: true });
        child.once("error", (error) => resolve(`脚本进程没能启动：${error.message}`));
        child.once("exit", (exitCode, name) => resolve(`脚本进程中途退出（${name ?? exitCode}），可能是内存用超了`));
        let chars = 0;
        const print = (text: string) => {
          chars += text.length;
          if (chars > MAX_OUTPUT_CHARS) resolve(`输出超过 ${size(MAX_OUTPUT_CHARS)}`);
          else output.push(text);
        };
        child.on("message", (message: FromScript | undefined) => {
          // 每个字段都要查类型：{ toString: 1 } 这样的对象，一转成字符串就会让宿主崩溃
          if (message?.type === "output" && typeof message.text === "string") print(message.text);
          else if (message?.type === "failed" && typeof message.error === "string") resolve(message.error);
          else if (message?.type === "done" && (message.value === undefined || typeof message.value === "string")) {
            if (message.value !== undefined) print(message.value);
            resolve(undefined);
          } else if (message?.type === "call" && typeof message.id === "number" && typeof message.name === "string") {
            const { id, name, args = {} } = message;
            const run = async () => {
              const { results } = await executeTools([{ type: "toolCall", id: `${toolCallId}.${id}`, name, arguments: args }], tools, () => {}, stop);
              const { content, isError } = results[0]!;
              calls.push({ name, args, isError });
              if (child.connected) child.send({ type: "result", id, ok: !isError, content }, () => {});
            };
            // 平时靠“整批按顺序”保护的工具，在脚本里没有批次，单独排一条队
            if (tools.find((tool) => tool.name === name)?.mode === "sequential") sequential = sequential.then(run);
            else void run();
          } else resolve("脚本进程发来了不认识的消息");
        });
        child.send({ type: "run", code, names: tools.map((tool) => tool.name) }, () => {});
      });
      controller.abort(); // 没有 await 的调用不再等
      child.kill("SIGKILL");

      const cut = truncateHead(linesOf(output.join("\n")));
      const text = cut.by ? `${cut.content}\n\n[输出太长，只显示前 ${cut.shownLines} 行（最多 ${size(DEFAULT_LIMITS.maxBytes)}）。在脚本里先汇总再输出]` : cut.content;
      if (failure === undefined) return { content: text || "（脚本跑完了，没有输出）", details: { calls } };
      // 脚本失败不等于什么都没发生：把已经做过的说出来
      const done = calls.length > 0 ? `在这之前已经完成 ${calls.length} 次调用：${calls.slice(0, 20).map((c) => `${c.name}(${JSON.stringify(c.args).slice(0, 80)})${c.isError ? " 失败" : ""}`).join("、")}` : "在这之前没有完成任何调用";
      throw new Error([text, `脚本失败：${failure}`, done].filter(Boolean).join("\n\n"));
    },
  };
}

function signature(schema: JsonSchema): string {
  if (schema.enum) return schema.enum.map((value) => JSON.stringify(value)).join(" | ");
  if (schema.type === "array") return `${schema.items ? signature(schema.items) : "unknown"}[]`;
  if (schema.type === "integer") return "number";
  if (schema.type !== "object") return schema.type;
  const fields = Object.entries(schema.properties ?? {}).map(([name, value]) => `${name}${schema.required?.includes(name) ? "" : "?"}: ${signature(value)}`);
  return `{ ${fields.join("; ")} }`;
}
