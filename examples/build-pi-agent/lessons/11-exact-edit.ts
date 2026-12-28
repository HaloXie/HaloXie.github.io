// 第 11 课：精确替换，以及同一个文件的改动为什么要排队。
//   node lessons/11-exact-edit.ts               不需要模型
//   PI_DIR=… node lessons/11-exact-edit.ts      加上和真 Pi 的对照，PI_DIR 是装了 pi-coding-agent 的目录
//   LLM_BASE_URL=… LLM_API_KEY=… LLM_MODELS=a,b node lessons/11-exact-edit.ts 10    加测模型给的 oldText 对不对得上
import { rmSync } from "node:fs";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createExecutor } from "../src/execute.ts";
import { call } from "../src/faux.ts";
import { runLoop } from "../src/loop.ts";
import { applyEdits, type Edit, editTool } from "../src/tools/edit.ts";
import { readTool } from "../src/tools/read.ts";
import type { Tool } from "../src/types.ts";

const dir = await mkdtemp(join(tmpdir(), "lesson-11-"));
process.on("exit", () => rmSync(dir, { recursive: true, force: true }));
const file = (name: string) => join(dir, name);

// 第一版：读、替换、写，看起来没什么问题
const naiveEdit: Tool = {
  ...editTool(dir),
  async execute({ path, edits }: { path: string; edits: Edit[] }) {
    let text = await readFile(file(path), "utf8");
    for (const { oldText, newText } of edits) text = text.replace(oldText, newText);
    await writeFile(file(path), text);
    return { content: `已修改 ${path}` };
  },
};
const attempt = async (tool: Tool, path: string, oldText: string, newText: string) => {
  try {
    return (await tool.execute({ path, edits: [{ oldText, newText }] }, { toolCallId: "t" })).content;
  } catch (error) {
    return `失败：${(error as Error).message}`;
  }
};

console.log("一、String.replace 版：四种坏法");
const cases: [string, string, string, string][] = [
  ["找不到", "const port = 80;\n", "const port = 8080;", "const port = 9090;"],
  ["有两处", "timeout: 30\nretry: 3\ntimeout: 30\n", "timeout: 30", "timeout: 60"],
  ["CRLF", "if (ok) {\r\n  run();\r\n}\r\n", "if (ok) {\n  run();", "if (ok) {\n  await run();"],
  ["新文本里有 $&", "price = cost\n", "cost", "'$&'"],
];
for (const [name, original, oldText, newText] of cases) {
  for (const [label, tool] of [["第一版", naiveEdit], ["改好的", editTool(dir)]] as const) {
    await writeFile(file("f"), original);
    console.log(`  ${name}  ${label}：${await attempt(tool, "f", oldText, newText)} → ${JSON.stringify(await readFile(file("f"), "utf8"))}`);
  }
}

console.log("\n二、一条回复里对同一个文件改两处，并行执行，各跑 200 轮");
const executeTools = createExecutor();
for (const [label, tool] of [["不排队", naiveEdit], ["排队", editTool(dir)]] as const) {
  let lost = 0;
  let errors = 0;
  for (let i = 0; i < 200; i++) {
    await writeFile(file("two.ts"), "const a = 1;\nconst b = 1;\n");
    const edit = (name: string) => call("edit", { path: "two.ts", edits: [{ oldText: `const ${name} = 1;`, newText: `const ${name} = 2;` }] });
    const { results } = await executeTools([edit("a"), edit("b")], [tool], () => {});
    errors += results.filter((r) => r.isError).length;
    if ((await readFile(file("two.ts"), "utf8")) !== "const a = 2;\nconst b = 2;\n") lost++;
  }
  console.log(`  ${label}：${lost} 轮丢了改动，工具报错 ${errors} 次`);
}

const { LLM_BASE_URL, LLM_API_KEY, LLM_MODELS, PI_DIR } = process.env;
const pi = PI_DIR && (await import(new URL("node_modules/@earendil-works/pi-coding-agent/dist/index.js", `file://${PI_DIR}/`).href));
if (pi) {
  console.log("\n三、oldText 里的引号写成了直引号，看没提到的地方变没变");
  const samples: [string, string, string][] = [
    ["提示：“保存”成功，请继续（可关闭）。\n", '"保存"成功', '"已保存"成功'],
    ["// ① 点“启动”，耗时 ½ 秒 ™\n", '点"启动"', '点"开始"'],
    ['say("hi")\nsay(“hi”)\n', 'say("hi")', 'say("bye")'],
  ];
  for (const [original, oldText, newText] of samples) {
    console.log(`  原文     ${JSON.stringify(original)}`);
    await writeFile(file("q"), original);
    let result: string;
    try {
      const output = await pi.createEditToolDefinition(dir).execute("id", { path: "q", edits: [{ oldText, newText }] });
      result = output.content[0].text;
    } catch (error) {
      result = (error as Error).message;
    }
    console.log(`  真 Pi    ${JSON.stringify(await readFile(file("q"), "utf8"))}  ${result}`);
    await writeFile(file("q"), original);
    result = await attempt(editTool(dir), "q", oldText, newText);
    console.log(`  mini-pi  ${JSON.stringify(await readFile(file("q"), "utf8"))}  ${result}`);
  }
}

if (LLM_BASE_URL && LLM_MODELS) {
  const { openaiModel } = await import("../src/model/openai.ts");
  await import("./05-served-model.ts"); // 退出时打印响应里的 model 字段
  const runs = Number(process.argv[2] ?? 10);
  const tasks = {
    "中文弯引号": ["# 帮助\n\n点击“保存”后，页面会提示“已保存”（约 2 秒）。\n如果没有提示，请刷新。\n", "把 help.md 里的“约 2 秒”改成“约 3 秒”，同一行的“已保存”改成“保存成功”。"],
    "英文弯引号": ["# FAQ\n\nDon’t close the page while it says “Saving…” – it’s still working.\nIt takes about 2 seconds.\n", "In help.md, change “Saving…” to “Uploading…”, and 2 seconds to 3 seconds."],
    "行尾两个空格": ["地址：上海  \n电话：1234  \n邮编：200000  \n", "help.md 里电话改成 5678，邮编改成 200001。"],
    "CRLF 和 Tab": ["function run() {\r\n\tif (ready) {\r\n\t\tstart();\r\n\t}\r\n}\r\n", "help.md 里是一段代码，把 start() 改成先 prepare() 再 start()，各占一行。"],
  };
  console.log(`\n四、真模型给的 oldText，每组 ${runs} 次`);
  for (const model of LLM_MODELS.split(",")) {
    for (const [name, [original, ask]] of Object.entries(tasks) as [string, [string, string]][]) {
      const tally = { edits: 0, exact: 0, loose: 0, failed: 0, together: 0 };
      await pool(4, Array.from({ length: runs }, (_, n) => async () => {
        const cwd = await mkdtemp(join(dir, "run-"));
        await writeFile(join(cwd, "help.md"), original);
        const edit = editTool(cwd);
        const watched: Tool = {
          ...edit,
          async execute(args: { path: string; edits: Edit[] }, context) {
            tally.edits += args.edits.length;
            try {
              const { loose } = applyEdits(await readFile(join(cwd, "help.md"), "utf8"), args.edits);
              tally.loose += loose.length;
              tally.exact += args.edits.length - loose.length;
            } catch {
              tally.failed += args.edits.length;
            }
            return edit.execute(args, context);
          },
        };
        let requests = 0;
        const added = await runLoop([], [{ role: "user", content: ask }], {
          model: openaiModel({ baseUrl: LLM_BASE_URL, model, ...(LLM_API_KEY && { apiKey: LLM_API_KEY }) }),
          system: "你是编程助手。用工具完成修改，改完用一句话说明。",
          tools: [readTool(cwd), watched],
          executeTools,
          signal: AbortSignal.timeout(60_000),
          shouldStop: () => ++requests >= 10,
        });
        if (added.some((m) => m.role === "assistant" && m.content.filter((b) => b.type === "toolCall" && b.name === "edit").length > 1)) tally.together++;
      }));
      console.log(`  ${model.split("/").at(-1)}  ${name}：共 ${tally.edits} 处替换，一字不差 ${tally.exact}，放宽才找到 ${tally.loose}，没找到或出错 ${tally.failed}；${tally.together} 次在一条回复里发了多个 edit`);
    }
  }
}

if (LLM_BASE_URL && LLM_MODELS) {
  const { openaiModel } = await import("../src/model/openai.ts");
  const runs = Number(process.argv[2] ?? 10);
  const original = Array.from({ length: 30 }, (_, i) => `export const limit${i} = ${i * 10};`).join("\n") + "\n";
  const expected = original.replace("limit3 = 30;", "limit3 = 31;").replace("limit12 = 120;", "limit12 = 121;").replace("limit25 = 250;", "limit25 = 251;");
  const string = { type: "string" } as const;
  const single: Pick<Tool, "description" | "parameters"> = {
    description: "把文件里的一段原文换成新文本。oldText 要和原文一字不差，并且只出现一次。",
    parameters: { type: "object", properties: { path: string, oldText: string, newText: string }, required: ["path", "oldText", "newText"] },
  };
  console.log(`\n五、一个文件要改三处，每组 ${runs} 次`);
  for (const model of LLM_MODELS.split(",")) {
    for (const [name, make] of Object.entries({
      "一次只能改一处，不排队": (cwd: string): Tool => ({
        ...editTool(cwd),
        ...single,
        async execute({ path, oldText, newText }) {
          const { text } = applyEdits(await readFile(join(cwd, path), "utf8"), [{ oldText, newText }], path);
          await writeFile(join(cwd, path), text);
          return { content: `已修改 ${path}` };
        },
      }),
      "一次只能改一处，排队": (cwd: string): Tool => ({
        ...editTool(cwd),
        ...single,
        execute: ({ path, oldText, newText }, context) => editTool(cwd).execute({ path, edits: [{ oldText, newText }] }, context),
      }),
      "edits 数组，排队": editTool,
    })) {
      let together = 0;
      let right = 0;
      let claimed = 0;
      await pool(4, Array.from({ length: runs }, () => async () => {
        const cwd = await mkdtemp(join(dir, "run-"));
        await writeFile(join(cwd, "limits.ts"), original);
        let requests = 0;
        const added = await runLoop([], [{ role: "user", content: "把 limits.ts 里的 limit3 改成 31，limit12 改成 121，limit25 改成 251。" }], {
          model: openaiModel({ baseUrl: LLM_BASE_URL, model, ...(LLM_API_KEY && { apiKey: LLM_API_KEY }) }),
          system: "你是编程助手。用工具完成修改，改完用一句话说明。",
          tools: [readTool(cwd), make(cwd)],
          executeTools,
          signal: AbortSignal.timeout(60_000),
          shouldStop: () => ++requests >= 10,
        });
        if (added.some((m) => m.role === "assistant" && m.content.filter((b) => b.type === "toolCall" && b.name === "edit").length > 1)) together++;
        if ((await readFile(join(cwd, "limits.ts"), "utf8")) === expected) right++;
        const last = added.at(-1);
        if (last?.role === "assistant" && last.stopReason === "stop") claimed++;
      }));
      console.log(`  ${model.split("/").at(-1)}  ${name}：${together} 次一条回复发多个 edit；正常说完 ${claimed} 次，文件真的改对 ${right} 次`);
    }
  }
}

async function pool<T>(size: number, jobs: (() => Promise<T>)[]): Promise<T[]> {
  const results: T[] = [];
  let next = 0;
  const worker = async () => {
    for (let i = next++; i < jobs.length; i = next++) results[i] = await jobs[i]!();
  };
  await Promise.all(Array.from({ length: size }, worker));
  return results;
}
