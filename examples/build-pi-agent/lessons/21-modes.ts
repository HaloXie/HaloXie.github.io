// 第 21 课：同一个 Agent 接打印、JSON 事件流、RPC。每个场景都另起一个真的子进程，用真的管道。
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { PassThrough } from "node:stream";
import { setTimeout as sleep } from "node:timers/promises";
import { Agent } from "../src/agent.ts";
import { call, fauxModel, reply } from "../src/faux.ts";
import { jsonMode, toWire } from "../src/modes/json.ts";
import { readLines, takeOverStdout, type Output } from "../src/modes/jsonl.ts";
import { rpcMode } from "../src/modes/rpc.ts";
import type { AgentEvent, Tool } from "../src/types.ts";

const [, self, role, scene] = process.argv;

// ================= 子进程：被别的程序启动的 mini-pi =================
if (role === "child") {
  const chatty: Tool = {
    name: "run_tests",
    description: "跑测试",
    parameters: { type: "object" },
    execute: async () => {
      console.log("debug: 正在跑测试"); // 工具或扩展里随手留下的一行
      await sleep(20);
      return { content: "3 个失败" };
    },
  };
  const steps = scene === "rpc" ? [reply("看到了。"), reply("总结好了。")] : [...Array.from({ length: 5 }, () => reply("再跑一次。", call("run_tests"))), reply("修好了。")];
  const model = fauxModel(steps, { delay: 2 });
  const agent = new Agent({ model: model.stream, system: "", tools: [chatty] });
  const report = () => process.stderr.write(`模型被请求 ${model.requests.length} 次`);

  if (scene === "exit" || scene === "flush") {
    const big = `${"x".repeat(1024 * 1024)}\n`;
    if (scene === "flush") await new Promise((done) => process.stdout.write(big, done));
    else process.stdout.write(big);
    process.exit(0);
  }
  if (scene === "rpc") process.exit(await rpcMode(agent, process.stdin, takeOverStdout(() => process.exit(1))));
  if (scene === "guarded") process.exit(await jsonMode(agent, "修好测试", takeOverStdout(() => agent.abort())));

  // 下面几个是坏版本：直接往标准输出写
  const bare: Output = { text: async (text) => void process.stdout.write(text), line: async (value) => void process.stdout.write(`${JSON.stringify(value)}\n`) };
  if (scene === "ignore") process.stdout.on("error", () => {}); // “管道断了？忽略就好”
  const code = await jsonMode(agent, "修好测试", scene === "stop" ? takeOverStdout(() => agent.abort()) : bare);
  report();
  process.exit(code);
}

// ================= 父进程：使用 mini-pi 的程序 =================
const start = (name: string) => spawn(process.execPath, [self!, "child", name], { stdio: ["pipe", "pipe", "pipe"] });
const collect = async (stream: NodeJS.ReadableStream) => {
  let text = "";
  for await (const chunk of stream) text += chunk;
  return text;
};
const parses = (line: string) => {
  try {
    return JSON.parse(line), true;
  } catch {
    return false;
  }
};

console.log("1. 工具里有一行 console.log，读 JSON 事件流的程序看到：");
for (const [name, title] of [["bare", "直接写标准输出"], ["guarded", "标准输出留给协议"]] as const) {
  const child = start(name);
  const [out, err] = await Promise.all([collect(child.stdout), collect(child.stderr)]);
  const lines = out.split("\n").filter(Boolean);
  const broken = lines.filter((line) => !parses(line));
  console.log(`  ${title}：${lines.length} 行，解析失败 ${broken.length} 行${broken[0] ? `，第一处是“${broken[0]}”` : ""}；标准错误里有 debug ${err.split("debug").length - 1} 行`);
}

console.log("\n2. 一条消息里有 U+2028（从网页或文档里复制的文字可能带着它），按行读：");
{
  const separator = String.fromCodePoint(0x2028);
  const record = `${JSON.stringify({ type: "message_end", text: `第一段${separator}第二段` })}\n`;
  const viaReadline: string[] = [];
  const source = new PassThrough();
  const reader = createInterface({ input: source });
  reader.on("line", (line) => viaReadline.push(line));
  source.end(record);
  await once(reader, "close");
  const strict: string[] = [];
  for await (const line of readLines(PassThrough.from([Buffer.from(record)]))) strict.push(line);
  console.log(`  JSON.stringify 有没有转义它：${record.includes(separator) ? "没有，原样写出" : "转义了"}`);
  console.log(`  node:readline：读出 ${viaReadline.length} 行，能解析 ${viaReadline.filter(parses).length} 行`);
  console.log(`  只按 \\n 切：    读出 ${strict.length} 行，能解析 ${strict.filter(parses).length} 行`);
}
{
  const records = Array.from({ length: 200 }, (_, i) => `${JSON.stringify({ i, text: "中文内容".repeat(20) })}\n`).join("");
  const bytes = Buffer.from(records);
  const chunks = Array.from({ length: Math.ceil(bytes.length / 1000) }, (_, i) => bytes.subarray(i * 1000, (i + 1) * 1000));
  const naive = chunks.flatMap((chunk) => chunk.toString().split("\n").filter(Boolean));
  // 第二种错法：记得拼半行，忘了一个汉字也会被切成两半
  let rest = "";
  const joined: string[] = [];
  for (const chunk of chunks) {
    const lines = (rest + chunk.toString()).split("\n");
    rest = lines.pop()!;
    joined.push(...lines);
  }
  const strict: string[] = [];
  for await (const line of readLines(PassThrough.from(chunks))) strict.push(line);
  const right = (lines: string[]) => lines.filter((line) => parses(line) && JSON.parse(line).text === "中文内容".repeat(20)).length;
  console.log(`  200 条中文记录，每 1000 字节到一段：不拼半行，读对 ${right(naive)} 条；拼半行但逐段转文字，读对 ${right(joined)} 条、另有 ${joined.filter(parses).length - right(joined)} 条能解析但字坏了；readLines 读对 ${right(strict)} 条`);
}

console.log("\n3. 读的一方拿到第一行就走了（相当于 | head -1），任务本来要请求模型 6 次：");
for (const [name, title] of [["bare", "什么都不管"], ["ignore", "忽略写入错误"], ["stop", "停下任务  "]] as const) {
  const child = start(name);
  const err = collect(child.stderr);
  const exited = once(child, "exit");
  await once(child.stdout, "data");
  child.stdout.destroy();
  const [code] = await exited;
  const said = (await err).split("\n").filter((line) => line && !line.startsWith("debug"));
  console.log(`  ${title}：退出码 ${code}，${said.find((line) => line.includes("EPIPE") || line.includes("模型被请求"))}`);
}

console.log("\n4. 写 1 MB 到管道以后马上退出，对方慢慢读：");
for (const [name, title] of [["exit", "写完直接 process.exit()"], ["flush", "等写入回调再退出     "]] as const) {
  const child = start(name);
  await sleep(200);
  const fromNode = (await collect(child.stdout)).length;
  const shell = spawn("sh", ["-c", '"$0" "$1" child "$2" | (sleep 0.3; wc -c)', process.execPath, self!, name]);
  console.log(`  ${title}：由 Node 启动，收到 ${fromNode} 字节；在命令行里用 | 接，收到 ${(await collect(shell.stdout)).trim()} 字节`);
}

console.log("\n5. 事件流有多大：");
for (const size of [500, 2000, 8000]) {
  const events: AgentEvent[] = [];
  const agent = new Agent({ model: fauxModel([reply("字".repeat(size))]).stream, system: "", tools: [] });
  agent.subscribe((event) => void events.push(event));
  await agent.prompt("写");
  const total = (f: (e: AgentEvent) => object) => `${(events.reduce((sum, e) => sum + Buffer.byteLength(JSON.stringify(f(e))) + 1, 0) / 1024).toFixed(0)} KB`;
  console.log(`  回复 ${size} 字：带整条消息 ${total((e) => e)}，只发增量 ${total(toWire)}`);
}

console.log("\n6. RPC：");
{
  const child = start("rpc");
  const send = (command: object | string) => child.stdin.write(`${typeof command === "string" ? command : JSON.stringify(command)}\n`);
  send({ id: "a", type: "prompt", message: "看看登录模块" });
  send({ id: "b", type: "follow_up", message: "再写个总结" });
  send({ id: "c", type: "prompt", message: "我也要" });
  send('{"id":"d","type":');
  let previous = "";
  for await (const line of readLines(child.stdout)) {
    const record = JSON.parse(line);
    const text =
      record.type === "response"
        ? `回应 ${record.id ?? "（没有 id）"} ${record.command} ${record.success ? "成功" : `失败：${record.error}`}`
        : `  事件 ${record.type}${record.message ? ` ${record.message.role}` : ""}`;
    if (text !== previous) console.log(`  ${text}`);
    previous = text;
    if (record.type === "agent_settled") child.stdin.end();
  }
  console.log(`  退出码 ${child.exitCode ?? (await once(child, "exit"))[0]}`);
}
{
  const child = start("rpc");
  child.stdin.end(`${JSON.stringify({ id: "a", type: "prompt", message: "看看登录模块" })}\n`);
  const records = (await collect(child.stdout)).trim().split("\n").map((line) => JSON.parse(line));
  const last = records.findLast((r) => r.type === "message_end")?.message;
  console.log(`  写完命令就关掉标准输入：命令${records.find((r) => r.type === "response").success ? "成功" : "失败"}，回答的 stopReason 是 ${last?.stopReason}，内容 ${JSON.stringify(last?.content)}`);
}
