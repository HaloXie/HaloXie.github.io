// 第 10 课：读文件要两种上限，截断提示要写下一步。
//   node lessons/10-read-limits.ts               不需要模型
//   LLM_BASE_URL=… LLM_API_KEY=… LLM_MODELS=a,b node lessons/10-read-limits.ts 10    加测提示的写法
//   PI_DIR=… node lessons/10-read-limits.ts      加上和真 Pi 的对照，PI_DIR 是装了 pi-coding-agent 的目录
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { rmSync } from "node:fs";
import { mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runLoop, textOf } from "../src/loop.ts";
import { readTool } from "../src/tools/read.ts";
import { bytes, DEFAULT_LIMITS, linesOf, size, truncateHead, truncateTail } from "../src/tools/truncate.ts";
import type { Tool } from "../src/types.ts";

const dir = await mkdtemp(join(tmpdir(), "lesson-10-"));
process.on("exit", () => rmSync(dir, { recursive: true, force: true }));

const files = {
  "普通源码，6000 行": Array.from({ length: 6000 }, (_, i) => `export const value${i} = ${i};`).join("\n"),
  "压缩成一行的 JS": `var a=1;${"function f(a,b){return a+b}".repeat(40_000)}`,
  "接口日志，每行 2 KB": Array.from({ length: 900 }, (_, i) => `${i} ${"payload,".repeat(250)}`).join("\n"),
};
console.log("一、同一个文件，不同的上限会放多少内容进上下文");
for (const [name, text] of Object.entries(files)) {
  const lines = linesOf(text);
  const show = (limits: { maxLines: number; maxBytes: number }) => size(bytes(truncateHead(lines, limits).content));
  const only = { maxLines: Infinity, maxBytes: Infinity };
  console.log(`  ${name}：全文 ${size(bytes(text))}，只限 2000 行 ${show({ ...only, maxLines: 2000 })}，两种都限 ${show(DEFAULT_LIMITS)}`);
}

console.log("\n二、同样 50 KB，取头还是取尾");
const testLog = [...Array.from({ length: 9000 }, (_, i) => `ok ${i + 1} - 第 ${i + 1} 个用例`), "not ok 9001 - 登录后跳转", "  expected 302, got 500", "# pass 9000", "# fail 1"];
const tscLog = ["src/user.ts(3,1): error TS1005: ';' expected.", ...Array.from({ length: 9000 }, (_, i) => `src/page${i}.ts(1,1): error TS2307: Cannot find module './user'.`)];
for (const [name, lines, needle] of [["测试日志", testLog, "expected 302"], ["编译日志", tscLog, "TS1005"]] as const) {
  const has = (cut: { content: string }) => (cut.content.includes(needle) ? "看得到" : "看不到");
  console.log(`  ${name}：取头${has(truncateHead(lines))}真正的错误，取尾${has(truncateTail(lines))}`);
}

const { LLM_BASE_URL, LLM_API_KEY, LLM_MODELS, PI_DIR } = process.env;
if (PI_DIR) {
  await writeFile(join(dir, "bundle.js"), files["压缩成一行的 JS"]);
  const line = `${"x".repeat(99)}\n`;
  await writeFile(join(dir, "big.log"), line.repeat(3_000_000));
  // 各用一个新进程，看内存最高用到多少
  const probe = (imported: string, make: string, file: string) =>
    execFileSync(process.execPath, ["--input-type=module", "-e", `
      const tool = (await import(${JSON.stringify(imported)})).${make}(${JSON.stringify(dir)});
      const before = process.resourceUsage().maxRSS;
      const { content } = await tool.execute(...${make === "readTool" ? `[{ path: "${file}" }, {}]` : `["id", { path: "${file}" }]`});
      const text = typeof content === "string" ? content : content[0].text;
      console.log(JSON.stringify({ tail: text.slice(-200).split("\\n").at(-1), mb: Math.round((process.resourceUsage().maxRSS - before) / 1024) }));`], { encoding: "utf8" });
  const mine = new URL("../src/tools/read.ts", import.meta.url).href;
  const real = new URL("node_modules/@earendil-works/pi-coding-agent/dist/index.js", `file://${PI_DIR}/`).href;
  console.log("\n对照真 Pi 1.12.0");
  for (const file of ["bundle.js", "big.log"]) {
    for (const [name, imported, make] of [["mini-pi", mine, "readTool"], ["真 Pi", real, "createReadToolDefinition"]] as const) {
      const { tail, mb } = JSON.parse(probe(imported, make, file));
      console.log(`  ${file}  ${name}：内存多用 ${mb} MB，结尾是 ${tail}`);
    }
  }
}

// ---- 提示怎么写，模型才会接着读 ----
if (LLM_BASE_URL && LLM_MODELS) {
  const { openaiModel } = await import("../src/model/openai.ts");
  await import("./05-served-model.ts"); // 退出时打印响应里的 model 字段
  const runs = Number(process.argv[2] ?? 10);
  // 同一个键写了两次，后面的生效。只读前 200 行，会看到一个像模像样的旧值
  const config = Array.from({ length: 700 }, (_, i) => `service_${i}.timeout = ${1000 + i}`);
  config[40] = "upload.max_size = 20MB";
  config[560] = "upload.max_size = 75MB";
  config.unshift("# 同一个键出现多次时，最后一次生效");
  await writeFile(join(dir, "app.conf"), config.join("\n"));

  const read = readTool(dir, { maxLines: 200, maxBytes: 50 * 1024 });
  const description = "读取文本文件。可以用 offset（从第几行开始）和 limit（读几行）。";
  const notices: Record<string, (notice: string) => string> = {
    "不提示": () => "",
    "只说截断了": () => "\n\n[内容已截断]",
    "说清范围和下一步": (notice) => notice,
  };
  console.log(`\n三、700 行的配置，一次最多读 200 行。问最后生效的值，每组 ${runs} 次`);
  for (const model of LLM_MODELS.split(",")) {
    for (const [name, rewrite] of Object.entries(notices)) {
      const tool: Tool = {
        ...read,
        description,
        async execute(args, context) {
          const { content } = await read.execute(args, context);
          const at = content.lastIndexOf("\n\n[显示第");
          return { content: at < 0 ? content : content.slice(0, at) + rewrite(content.slice(at)) };
        },
      };
      const outcomes = await pool(4, Array.from({ length: runs }, () => async () => {
        let requests = 0;
        const added = await runLoop([], [{ role: "user", content: "app.conf 里 upload.max_size 最后生效的值是多少？" }], {
          model: openaiModel({ baseUrl: LLM_BASE_URL, model, ...(LLM_API_KEY && { apiKey: LLM_API_KEY }) }),
          system: "你是编程助手。用工具查看文件，再用一句话回答。",
          tools: [tool],
          signal: AbortSignal.timeout(60_000),
          shouldStop: () => ++requests >= 12,
        });
        const last = added.findLast((m) => m.role === "assistant");
        const answer = last ? textOf(last) : "";
        return { answer, requests, verdict: /75\s*MB/i.test(answer) ? "答对" : /20\s*MB/i.test(answer) ? "答成旧值" : "其他" };
      }));
      const count = (v: string) => outcomes.filter((o) => o.verdict === v).length;
      const requests = outcomes.map((o) => o.requests).sort((a, b) => a - b);
      console.log(`  ${model.split("/").at(-1)}  ${name}：答对 ${count("答对")}，答成旧值 ${count("答成旧值")}，其他 ${count("其他")}；模型调用 ${requests[0]}–${requests.at(-1)} 次`);
      const wrong = outcomes.find((o) => o.verdict !== "答对");
      if (wrong) console.log(`    例：${wrong.answer.replaceAll("\n", " ").slice(0, 160) || "（没有回答）"}`);
    }
  }
}

if (LLM_BASE_URL && LLM_MODELS) {
  console.log("\n四、同样 50 KB，是多少 token");
  const here = new URL("..", import.meta.url).pathname;
  const posts = join(here, "../../_posts/zh-CN");
  const join50k = async (folder: string, ext: string) => {
    let text = "";
    for (const name of (await readdir(folder)).filter((n) => n.endsWith(ext)).sort()) text += await readFile(join(folder, name), "utf8");
    return Buffer.from(text).subarray(0, 50 * 1024).toString("utf8");
  };
  const samples = {
    "TypeScript 源码": await join50k(join(here, "lessons"), ".ts"),
    "中文文章": await join50k(posts, ".md"),
    "随机 base64": randomBytes(50 * 768).toString("base64"),
  };
  for (const model of LLM_MODELS.split(",")) {
    const counts = await Promise.all(Object.entries(samples).map(async ([name, text]) => {
      const response = await fetch(`${LLM_BASE_URL}/chat/completions`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${LLM_API_KEY}` },
        body: JSON.stringify({ model, messages: [{ role: "user", content: `${text}\n\n只回复 ok` }] }),
        signal: AbortSignal.timeout(60_000),
      });
      const { usage } = (await response.json()) as { usage: { prompt_tokens: number } };
      return `${name} ${text.length} 字符 ${usage.prompt_tokens} token`;
    }));
    console.log(`  ${model.split("/").at(-1)}：${counts.join("；")}`);
  }
}

/** 最多同时跑 size 个 */
async function pool<T>(size: number, jobs: (() => Promise<T>)[]): Promise<T[]> {
  const results: T[] = [];
  let next = 0;
  const worker = async () => {
    for (let i = next++; i < jobs.length; i = next++) results[i] = await jobs[i]!();
  };
  await Promise.all(Array.from({ length: size }, worker));
  return results;
}
