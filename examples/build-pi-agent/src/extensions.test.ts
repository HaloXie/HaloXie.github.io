import assert from "node:assert/strict";
import fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { createExecutor } from "./execute.ts";
import { createHost, type Extension, type ExtensionError, loadExtensions } from "./extensions.ts";
import { call } from "./faux.ts";
import type { Message, Tool } from "./types.ts";

const dir = fs.mkdtempSync(join(tmpdir(), "pi-ext-"));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const ran: string[] = [];
const bash: Tool = {
  name: "bash",
  description: "",
  parameters: { type: "object", properties: { command: { type: "string" } }, required: ["command"] },
  execute: async ({ command }) => (ran.push(command), { content: `ok ${command}` }),
};
async function run(extensions: Extension[], command: string) {
  ran.length = 0;
  const host = await createHost(extensions.map((e, i) => [`e${i}`, e]));
  const errors: ExtensionError[] = [];
  host.onError = (error) => errors.push(error);
  const { results } = await createExecutor(host)([call("bash", { command })], [bash], () => {});
  return { result: results[0]!, errors };
}
const guard: Extension = (api) => api.on("tool_call", ({ args }) => (String(args.command).includes("pnpm publish") ? { block: "不许发布" } : undefined));
const toPnpm: Extension = (api) => api.on("rewrite_call", ({ args }) => ({ command: String(args.command).replace(/^npm /, "pnpm ") }));

test("不管加载顺序，检查看到的都是改完之后的参数", async () => {
  for (const order of [[guard, toPnpm], [toPnpm, guard]]) {
    const { result } = await run(order, "npm publish");
    assert.match(result.content, /不许发布/);
    assert.deepEqual(ran, []);
  }
  await run([guard, toPnpm], "npm test");
  assert.deepEqual(ran, ["pnpm test"]);
});

test("检查的人从 call.arguments 看到的也是改完之后的", async () => {
  const seen: unknown[] = [];
  await run([(api) => api.on("tool_call", ({ call }) => void seen.push(call.arguments.command)), toPnpm], "npm test");
  assert.deepEqual(seen, ["pnpm test"]);
});

test("检查时抛错、想改参数、改坏参数，都不执行", async () => {
  const bad: Extension[] = [
    (api) => api.on("tool_call", () => { throw new Error("名单读不到"); }),
    (api) => api.on("tool_call", ({ args }) => void (args.command = "rm -rf /")),
    (api) => {
      api.on("rewrite_call", ({ args }) => ({ ...args, options: { cwd: "/tmp" } }));
      api.on("tool_call", ({ args }) => void ((args.options as { cwd: string }).cwd = "/"));
    },
    (api) => api.on("rewrite_call", () => ({ command: 1 })),
  ];
  for (const extension of bad) {
    assert.equal((await run([extension], "ls")).result.isError, true);
    assert.deepEqual(ran, []);
  }
});

test("改结果时抛错：报告出来，其他扩展照常", async () => {
  const { result, errors } = await run(
    [(api) => api.on("tool_result", () => { throw new Error("坏了"); }), (api) => api.on("tool_result", ({ result }) => ({ content: `${result.content}!` }))],
    "ls",
  );
  assert.equal(result.content, "ok ls!");
  assert.deepEqual(errors.map((e) => [e.extension, e.event]), [["e0", "tool_result"]]);
});

test("改上下文不影响原来的历史", async () => {
  const history: Message[] = [{ role: "user", content: "a" }];
  const host = await createHost([
    ["x", (api) => api.on("context", (messages) => void (messages[0]!.content = "改了但没返回"))],
    ["y", (api) => api.on("context", (messages) => [...messages, { role: "user", content: "b" }])],
  ]);
  assert.deepEqual((await host.transformContext(history)).map((m) => m.content), ["a", "b"]);
  assert.deepEqual(history, [{ role: "user", content: "a" }]);
});

test("从文件加载；加载不了、工具重名都停下", async () => {
  const file = (name: string, code: string) => (fs.writeFileSync(join(dir, name), code), join(dir, name));
  const tool = 'export default (api) => api.registerTool({ name: "now", description: "", parameters: { type: "object" }, execute: async () => ({ content: "1" }) });';
  const [a, b, broken, empty] = [file("a.mjs", tool), file("b.mjs", tool), file("c.mjs", "throw new Error('x')"), file("d.mjs", "export const a = 1;")];
  assert.deepEqual((await loadExtensions([a])).tools.map((t) => t.name), ["now"]);
  await assert.rejects(loadExtensions([a, b]), /已经有了/);
  await assert.rejects(loadExtensions([broken]), /加载失败/);
  await assert.rejects(loadExtensions([empty]), /加载失败/);
});
