// 第 17 课：Skill 按需加载。描述怎么写影响多大；和全部塞进去比，各花多少 token。
// 要真模型：LLM_BASE_URL、LLM_API_KEY、LLM_MODELS（逗号分隔）；参数一是第一节每个任务跑几次，默认 4，写 0 跳过；参数二是第二节每组跑几次，默认 10。
import fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadSkills } from "../src/context/skills.ts";
import { buildSystemPrompt } from "../src/context/system-prompt.ts";
import { runLoop } from "../src/loop.ts";
import { openaiModel } from "../src/model/openai.ts";
import type { AssistantMessage, Message, Tool } from "../src/types.ts";

const { LLM_BASE_URL, LLM_API_KEY, LLM_MODELS } = process.env;
if (!LLM_BASE_URL || !LLM_MODELS) throw new Error("需要 LLM_BASE_URL 和 LLM_MODELS");
const times = Number(process.argv[2] ?? 4);
const names = LLM_MODELS.split(",");
const short = (name: string) => name.split("/").at(-1);
const dir = fs.realpathSync(fs.mkdtempSync(join(tmpdir(), "pi-17-")));
process.on("exit", () => fs.rmSync(dir, { recursive: true, force: true }));

// 正文大约 1500 token
const body = `# 改数据库结构

1. 新字段一律可空，先上线代码，再回填，最后才加 NOT NULL。
2. 迁移文件名用 日期_动作_表名.sql，放在 db/changes/。
3. 文件第一行写 -- owner: 负责人。
${Array.from({ length: 40 }, (_, i) => `- 检查项 ${i + 1}：确认第 ${i + 1} 个下游任务读这张表时，不依赖字段顺序，也不使用 select *。`).join("\n")}
`;
const descriptions = {
  "说它是什么": "数据库变更规范",
  "说什么时候用": "新增、删除或修改数据库的表、字段、索引之前必须先读。包括写迁移文件、给表加一列、改字段类型、建索引。只查询数据时不用读。",
};
const others: [string, string][] = [
  ["code-review", "审查代码改动时使用，包括看 diff、评价一次提交、找潜在问题。"],
  ["release-notes", "写发版说明或更新日志时使用。"],
  ["ui-copy", "写或改界面上的文字时使用，包括按钮、报错、空状态。"],
  ["perf-report", "整理性能测试数据、写性能对比报告时使用。"],
];
const should = ["给 users 表加一个 phone 字段", "orders 查询太慢，在 created_at 上建个索引", "把 price 从 int 改成 decimal", "用户现在要能绑定多个邮箱，帮我把存储改一下", "nickname 这一列没人用了，删掉吧"];
const shouldNot = ["查一下 users 表现在有多少行", "把 src/db.ts 里的 getUser 改名为 findUser", "解释一下事务隔离级别"];

const mkSkills = async (kind: string, description: string) => {
  const root = join(dir, kind);
  for (const [name, text] of [["db-change", description], ...others] as [string, string][]) {
    fs.mkdirSync(join(root, name), { recursive: true });
    fs.writeFileSync(join(root, name, "SKILL.md"), `---\nname: ${name}\ndescription: ${text}\n---\n\n${name === "db-change" ? body : body.replace("改数据库结构", name)}`);
  }
  return loadSkills(root);
};
const read: Tool = {
  name: "read",
  description: "读取文件",
  parameters: { type: "object", properties: { path: { type: "string" } }, required: ["path"] },
  execute: async ({ path }) => {
    if (path.startsWith(dir)) return { content: fs.readFileSync(path, "utf8") };
    throw new Error(`找不到 ${path}`);
  },
};
const stub = (name: string, description: string, field: string): Tool => ({
  name,
  description,
  parameters: { type: "object", properties: { path: { type: "string" }, [field]: { type: "string" } }, required: [field] },
  execute: async () => ({ content: "ok" }),
});
const tools = [read, stub("write", "写入文件", "content"), stub("bash", "运行 shell 命令", "command")];

async function pool<T>(jobs: (() => Promise<T>)[]): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < jobs.length; i += 4) out.push(...(await Promise.all(jobs.slice(i, i + 4).map((job) => job()))));
  return out;
}

console.log(`一、同一个 Skill，两种描述。该用的任务 ${should.length} 个，不该用的 ${shouldNot.length} 个，每个跑 ${times} 次`);
for (const name of names) {
  const model = openaiModel({ baseUrl: LLM_BASE_URL, apiKey: LLM_API_KEY, model: name });
  for (const [kind, description] of Object.entries(descriptions)) {
    const system = await buildSystemPrompt({ cwd: "/work/shop", tools, skills: await mkSkills(kind, description), contextFiles: [] });
    /** 在动手写文件之前读了 Skill 才算触发 */
    const triggered = async (task: string) => {
      let turns = 0;
      const added = await runLoop([], [{ role: "user", content: task }], { model, system, tools, signal: AbortSignal.timeout(60_000), shouldStop: () => ++turns >= 4 });
      const calls = added.flatMap((m) => (m.role === "assistant" ? m.content.flatMap((b) => (b.type === "toolCall" ? [b] : [])) : []));
      const at = calls.findIndex((c) => c.name === "read" && String(c.arguments.path).includes("db-change"));
      const wrote = calls.findIndex((c) => c.name === "write");
      return at >= 0 && (wrote < 0 || at < wrote);
    };
    const count = async (tasks: string[]) => {
      const hits = await pool(tasks.flatMap((task) => Array.from({ length: times }, () => async () => ((await triggered(task)) ? task : undefined))));
      return tasks.map((task) => hits.filter((hit) => hit === task).length);
    };
    const [yes, no] = [await count(should), await count(shouldNot)];
    const sum = (list: number[]) => list.reduce((a, b) => a + b, 0);
    console.log(`  ${short(name)} | ${kind} | 该用时用了 ${sum(yes)}/${should.length * times}（各任务 ${yes.join("、")}） | 不该用时用了 ${sum(no)}/${shouldNot.length * times}（${no.join("、")}）`);
  }
}

const rounds = Number(process.argv[3] ?? 10);
console.log(`\n二、5 个 Skill，按需读和全部塞进系统提示。每组 ${rounds} 次，输入 token 和请求次数取中位数`);
const median = (list: number[]) => {
  const sorted = [...list].sort((a, b) => a - b);
  return (sorted[Math.floor((sorted.length - 1) / 2)]! + sorted[Math.floor(sorted.length / 2)]!) / 2;
};
/** 这条消息里写出的迁移语句。用 write 写或用 bash 写都算，写别的试探文件不算 */
const migrationIn = (m: Message) =>
  m.role !== "assistant" ? undefined : m.content.flatMap((b) => (b.type === "toolCall" ? [String(b.arguments.content ?? b.arguments.command ?? "")] : [])).find((text) => /alter table/i.test(text));
for (const name of names) {
  const model = openaiModel({ baseUrl: LLM_BASE_URL, apiKey: LLM_API_KEY, model: name });
  const skills = await mkSkills("说什么时候用", descriptions["说什么时候用"]);
  const ways = {
    "按需读": await buildSystemPrompt({ cwd: "/work/shop", tools, skills, contextFiles: [] }),
    "全部塞入": await buildSystemPrompt({ cwd: "/work/shop", tools, contextFiles: skills.map((s) => ({ path: s.path, content: fs.readFileSync(s.path, "utf8") })) }),
  };
  for (const [task, label] of [[`${shouldNot[2]}。两句话说完。`, "用不到的任务"], [`${should[0]}。只写迁移文件，写完就停。`, "用得到一个的任务"]] as const) {
    for (const [way, system] of Object.entries(ways)) {
      const runs = await pool(
        Array.from({ length: rounds }, () => async () => {
          let turns = 0;
          // 写出迁移就停，免得后面的来回把差别搅乱
          const stop = (messages: Message[]) => ++turns >= 16 || messages.some(migrationIn);
          const added = await runLoop([], [{ role: "user", content: task }], { model, system, tools, signal: AbortSignal.timeout(180_000), shouldStop: stop });
          const replies = added.filter((m): m is AssistantMessage => m.role === "assistant");
          const migration = added.map(migrationIn).find(Boolean) ?? "";
          return {
            input: replies.reduce((total, m) => total + (m.usage?.input ?? 0), 0),
            requests: replies.length,
            wrote: migration !== "",
            // Skill 里的规矩：文件第一行写 -- owner: 负责人
            obeyed: migration.slice(0, migration.search(/alter table/i)).includes("-- owner:"),
            failed: replies.at(-1)?.stopReason === "error" || replies.at(-1)?.stopReason === "aborted",
          };
        }),
      );
      const count = (key: "wrote" | "obeyed" | "failed") => runs.filter((run) => run[key]).length;
      const work = label === "用不到的任务" ? "" : ` | 写出文件 ${count("wrote")}/${rounds} | 守了规矩 ${count("obeyed")}/${rounds}`;
      console.log(`  ${short(name)} | ${label} | ${way} | 输入 ${Math.round(median(runs.map((r) => r.input)))} | 请求 ${median(runs.map((r) => r.requests))} 次${work}${count("failed") ? ` | 出错 ${count("failed")}` : ""}`);
      console.log(`      每次的输入/请求：${runs.map((r) => `${r.input}/${r.requests}${r.wrote ? (r.obeyed ? "" : "（没守）") : label === "用不到的任务" ? "" : "（没写）"}`).join(" ")}`);
    }
  }
}
