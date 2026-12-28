import assert from "node:assert/strict";
import { test } from "node:test";
import { codemodeTool } from "./codemode.ts";
import { createExecutor } from "./execute.ts";
import type { Tool } from "./types.ts";

const seen: string[] = [];
let running = 0;
let most = 0;
const tool = (name: string, mode?: "sequential"): Tool => ({
  name,
  description: "",
  ...(mode && { mode }),
  parameters: { type: "object", properties: { n: { type: "integer" } }, required: ["n"] },
  execute: async ({ n }) => {
    most = Math.max(most, ++running);
    await new Promise((resolve) => setTimeout(resolve, 20));
    running--;
    seen.push(`${name}${n}`);
    return { content: String(n * 2) };
  },
});
const tools = [tool("double"), tool("write", "sequential")];
const run = (code: string, options = {}, signal?: AbortSignal) =>
  codemodeTool(tools, { executeTools: createExecutor(), ...options })
    .execute({ code }, { toolCallId: "t", ...(signal && { signal }) })
    .then((o) => o.content, (e: Error) => `失败 ${e.message}`);

test("只有输出和返回值回来", async () => {
  assert.equal(await run("let sum = 0; for (let n = 1; n <= 3; n++) sum += Number(await tools.double({ n })); console.log('合计', sum); return { sum }"), '合计 12\n{"sum":12}');
  assert.equal(await run("await tools.double({ n: 1 })"), "（脚本跑完了，没有输出）");
});

test("并行的照样并行，sequential 的逐个来", async () => {
  most = 0;
  await run("await Promise.all([1, 2, 3].map((n) => tools.double({ n })))");
  assert.equal(most, 3);
  most = 0;
  await run("await Promise.all([1, 2, 3].map((n) => tools.write({ n })))");
  assert.equal(most, 1);
});

test("脚本里的调用照样要过校验和审批；错误能在脚本里接住", async () => {
  assert.match(await run("await tools.double({ n: 'x' })"), /需要 integer/);
  const executeTools = createExecutor({ before: ({ call }) => (call.name === "write" ? { block: "用户不同意" } : undefined) });
  assert.match(await run("try { await tools.write({ n: 1 }) } catch (e) { return '接住：' + e.message }", { executeTools }), /^接住：.*用户不同意/);
});

test("失败时说清已经做过什么", async () => {
  assert.match(await run("await tools.write({ n: 7 }); console.log('走到这里'); null.x"), /走到这里[^]*脚本失败：TypeError[^]*已经完成 1 次调用：write\({"n":7}\)/);
  assert.match(await run("return ("), /SyntaxError/);
});

test("死循环、内存、取消，都停得下来", async () => {
  assert.match(await run("while (true) {}", { timeoutMs: 500 }), /超过 0.5 秒/);
  assert.match(await run("const a = []; while (true) a.push(new Array(1e5).fill(1.5))"), /中途退出/);
  assert.match(await run("await new Promise(() => {})", {}, AbortSignal.timeout(300)), /被取消/);
});

test("脚本绕过 console 直接发消息，也弄不垮宿主", async () => {
  assert.match(await run("process.send(null); await new Promise(() => {})"), /不认识的消息/);
  const bad = "{ toString: 1, valueOf: 1 }"; // 转成字符串会抛错的对象
  for (const message of [`{ type: 'output', text: ${bad} }`, `{ type: 'failed', error: ${bad} }`, `{ type: 'done', value: ${bad} }`, `{ type: 'call', id: ${bad}, name: 'rm', args: {} }`]) {
    assert.match(await run(`process.send(${message}); await new Promise(() => {})`), /不认识的消息/, message);
  }
  assert.match(await run("process.send({ type: 'call', id: 1, name: 'rm' }); await new Promise(() => {})", { timeoutMs: 300 }), /rm\({}\) 失败/, "没带 args");
  assert.match(await run("process.send({ type: 'call', id: 1, name: 'rm', args: {} }); await new Promise(() => {})", { timeoutMs: 300 }), /rm\({}\) 失败/);
  assert.match(await run("for (;;) { console.log('x'.repeat(1e5)); await new Promise(setImmediate) }"), /输出超过 1.0 MB/);
});

test("碰不到文件、网络、子进程和环境变量", async () => {
  for (const code of ["(await import('node:fs')).readFileSync('/etc/hosts')", "(await import('node:child_process')).execSync('ls')", "await fetch('http://127.0.0.1:9')"]) {
    assert.match(await run(code), /ERR_ACCESS_DENIED|Access to this API|fetch failed/, code);
  }
  assert.equal(await run("return Object.keys(process.env).filter((k) => !k.startsWith('__CF') && k !== 'NODE_CHANNEL_FD' && k !== 'NODE_CHANNEL_SERIALIZATION_MODE').length"), "0");
});
