import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { type Ask, Approvals, lockSession, runSession, type RunOptions } from "./approval.ts";
import { call, fauxModel, reply } from "./faux.ts";
import { Session } from "./session/store.ts";
import type { Tool } from "./types.ts";

const dir = mkdtempSync(join(tmpdir(), "mini-pi-approval-"));
after(() => rmSync(dir, { recursive: true }));
let n = 0;
const setup = (mode: Tool["mode"] = "parallel") => {
  const ran: string[] = [];
  const file = join(dir, `${++n}.jsonl`);
  const tool = (name: string): Tool => ({
    name,
    description: "",
    parameters: { type: "object", properties: { path: { type: "string" } } },
    mode,
    execute: async (args) => (ran.push(`${name} ${args.path}`), { content: `${name} 做完了` }),
  });
  const tools = [tool("read"), tool("rm")];
  const ask: Ask = (name, args) => (name === "rm" ? `rm ${args.path}` : undefined);
  const run = (script: Parameters<typeof fauxModel>[0], more: Partial<RunOptions> = {}) => {
    const model = fauxModel(script);
    return { requests: model.requests, done: runSession({ file, model: model.stream, system: "", tools, ask, ...more }) };
  };
  const approvals = () => new Approvals(`${file}.approvals`);
  const history = async () => (await Session.open(file)).messages().map((m) => (m.role === "assistant" ? "assistant" : `${m.role} ${m.content}`));
  return { ran, run, approvals, history };
};
const batch = () => reply(call("read", { path: "a" }), call("rm", { path: "b" }), call("read", { path: "c" }));

test("停下来等人：同批其他工具照常做完，批准后只补缺的那个，结果按原来的顺序", async () => {
  const { ran, run, approvals, history } = setup();
  const [question] = await run([batch()], { prompt: "清理" }).done;
  assert.equal(question!.shown, "rm b");
  assert.deepEqual(ran, ["read a", "read c"]);
  assert.deepEqual(await history(), ["user 清理", "assistant"]);

  assert.equal((await run([]).done).length, 1, "没有答复就起来，还是接着等，也不请求模型");
  assert.equal(approvals().answer(question!.key, true), "accepted");
  assert.deepEqual(await run([reply("好了")]).done, []);
  assert.deepEqual(ran, ["read a", "read c", "rm b"]);
  assert.deepEqual(await history(), ["user 清理", "assistant", "toolResult read 做完了", "toolResult rm 做完了", "toolResult read 做完了", "assistant"]);
  assert.deepEqual(await run([]).done, [], "已经说完，再起一次什么都不做");
});

test("按顺序执行的一批：排在后面的跟着等", async () => {
  const { ran, run, approvals } = setup("sequential");
  const [question] = await run([batch()], { prompt: "清理" }).done;
  assert.deepEqual(ran, ["read a"]);
  approvals().answer(question!.key, true);
  await run([reply("好了")]).done;
  assert.deepEqual(ran, ["read a", "rm b", "read c"]);
});

test("第一个答复算数；拒绝的理由交给模型", async () => {
  const { ran, run, approvals } = setup();
  const [question] = await run([reply(call("rm", { path: "b" }))], { prompt: "清理" }).done;
  assert.equal(approvals().answer(question!.key, false, "留着排查"), "accepted");
  assert.equal(approvals().answer(question!.key, true), "duplicate");
  assert.equal(approvals().answer("没有这个问题", true), "closed");
  const { requests, done } = run([reply("好的")]);
  await done;
  assert.match(JSON.stringify(requests[0]!.messages.at(-1)), /用户不同意。留着排查/);
  assert.deepEqual(ran, []);
});

test("给人看的内容变了，之前的批准不算，重新问", async () => {
  const { ran, run, approvals } = setup();
  const [before] = await run([reply(call("rm", { path: "b" }))], { prompt: "清理" }).done;
  approvals().answer(before!.key, true);
  const ask: Ask = (name) => (name === "rm" ? "rm b，里面有 9 个文件" : undefined);
  const [again] = await run([], { ask }).done;
  assert.equal(again!.shown, "rm b，里面有 9 个文件");
  assert.equal(approvals().pending().length, 1);
  assert.equal(approvals().answer(before!.key, true), "closed");
  assert.deepEqual(ran, []);
});

test("前面的钩子改了参数，问的是改过的那份", async () => {
  const { run } = setup();
  const [question] = await run([reply(call("rm", { path: "b" }))], { prompt: "清理", before: ({ args }) => void (args.path = `/work/${args.path}`) }).done;
  assert.equal(question!.shown, "rm /work/b");
});

test("等的时候用户又说了话：作废，连已经批准的也不做", async () => {
  const { ran, run, approvals, history } = setup();
  const [question] = await run([reply(call("rm", { path: "b" }))], { prompt: "清理" }).done;
  approvals().answer(question!.key, true);
  await run([reply("好，不删")], { prompt: "算了，别删" }).done;
  assert.deepEqual(ran, []);
  assert.equal(approvals().answer(question!.key, true), "closed");
  assert.match((await history())[2]!, /作废/);
  assert.equal((await history())[3], "user 算了，别删");
});

test("作废时连后面还没问到的一起，用户的话一定送得到", async () => {
  const { ran, run } = setup("sequential");
  await run([reply(call("rm", { path: "b" }), call("rm", { path: "c" }), call("read", { path: "d" }))], { prompt: "清理" }).done;
  const ask: Ask = (name, args) => (name === "rm" ? `rm ${args.path}，内容变了` : undefined);
  const { requests, done } = run([reply("好，不删")], { ask, prompt: "算了，别删" });
  assert.deepEqual(await done, []);
  assert.deepEqual(requests[0]!.messages.at(-1), { role: "user", content: "算了，别删" });
  assert.deepEqual(ran, ["read d"]);
});

test("过期以后批准不收，也不执行", async () => {
  const { ran, run, approvals } = setup();
  const [question] = await run([reply(call("rm", { path: "b" }))], { prompt: "清理" }).done;
  approvals().answer(question!.key, true);
  const { requests, done } = run([reply("好的")], { ttl: -1 });
  await done;
  assert.match(JSON.stringify(requests[0]!.messages.at(-1)), /已经作废/);
  assert.deepEqual(ran, []);
});

test("停下来之前答复刚好到了：不走，接着做完", async () => {
  const { ran, run, approvals } = setup();
  const script = [batch(), reply("好了")];
  const slow: Tool = { name: "read", description: "", parameters: { type: "object" }, execute: async () => (approvals().answer(approvals().pending()[0]!.key, true), { content: "" }) };
  const rm: Tool = { name: "rm", description: "", parameters: { type: "object" }, execute: async () => (ran.push("rm"), { content: "" }) };
  assert.deepEqual(await run(script, { prompt: "清理", tools: [slow, rm] }).done, []);
  assert.deepEqual(ran, ["rm"]);
});

test("重启时检查没装上：问过的继续等，不会因此放行", async () => {
  const { ran, run, approvals } = setup();
  await run([reply(call("rm", { path: "b" }))], { prompt: "清理" }).done;
  const [question] = await run([], { ask: () => undefined }).done;
  assert.equal(question!.shown, "rm b");
  assert.deepEqual(ran, []);
  approvals().answer(question!.key, true);
  await run([reply("好了")], { ask: () => undefined }).done;
  assert.deepEqual(ran, ["rm b"]);
});

test("锁：占着的时候别人进不来，持有的进程被 kill -9 就放开", async () => {
  const file = join(dir, "lock");
  const module = new URL("./approval.ts", import.meta.url).href;
  const child = spawn(process.execPath, ["--input-type=module", "-e", `const { lockSession } = await import(${JSON.stringify(module)}); globalThis.unlock = lockSession(${JSON.stringify(file)}); console.log("locked"); setInterval(() => {}, 1000);`]);
  await new Promise((resolve) => child.stdout.once("data", resolve));
  assert.throws(() => lockSession(file, 50), /另一个进程/);
  child.kill("SIGKILL");
  await new Promise((resolve) => child.once("exit", resolve));
  lockSession(file, 50)();
});
