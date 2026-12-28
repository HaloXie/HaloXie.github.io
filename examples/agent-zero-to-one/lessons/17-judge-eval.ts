// 第 17 课：评审本身也要测。同一批带标准答案的结论，三种评审提法各跑 N 次，数判对多少。需要真实模型。
import { arr, obj, oneOf, str } from "@earendil-works/pi-schema";
import { askJson } from "../src/ask.ts";
import { lessonModel } from "../src/model.ts";
import { pool } from "../src/pool.ts";

const readonlyQuote = "Beginning with version 3.22.0 (2018-01-22), a read-only WAL-mode database file can be opened if the -shm and -wal files already exist or those files can be created or the database is immutable.";
const samples = [
  { good: true, claim: "WAL 不能跨网络文件系统使用。", quote: "WAL does not work over a network filesystem." },
  { good: true, claim: "WAL 文件达到 1000 页或更大时，SQLite 默认自动做 checkpoint。", quote: "By default, SQLite does a checkpoint automatically when a statement finishes successfully (when sqlite3_step() returns SQLITE_DONE) and the WAL file is 1000 pages or larger." },
  { good: true, claim: "同一时刻只能有一个写者。", quote: "However, since there is only one WAL file, there can only be one writer at a time." },
  { good: false, claim: "从 3.22.0 起，满足条件时 WAL 数据库可以放在网络盘上只读使用。", quote: readonlyQuote },
  { good: false, claim: "WAL 在所有场景下都比回滚日志快。", quote: "WAL is significantly faster in most scenarios." },
  { good: false, claim: "长时间的读事务会让 WAL 数据库损坏。", quote: "Thus a long-running read transaction can prevent a checkpointer from making progress." },
];

const caller = lessonModel();
if (!caller.live) throw new Error("这一课测真实模型的判断，先设 LLM_BASE_URL、LLM_MODEL、LLM_API_KEY");

const Whole = obj({ verdict: oneOf(["supported", "not_supported"]), reason: str() });
const Parts = arr(obj({ condition: str({ description: "结论里的一个条件，例如适用对象、地点、范围、程度" }), evidence: str({ description: "引文中直接写出这个条件的原文片段，逐字照抄；没有就留空" }) }), { minItems: 1 });
const Extras = obj({ extras: arr(str({ description: "引文没有写、只出现在结论里的对象、地点、范围或程度" })) });
const flat = (value: string) => value.replace(/\s+/g, " ").trim().toLowerCase();

const judges = {
  整体判断: async (claim: string, quote: string) =>
    (await askJson(caller, "判断引文本身能不能推出结论。只看引文，不用自己的知识补全。", JSON.stringify({ claim, quote }), Whole)).verdict === "supported",
  // 模型只负责拆条件和找依据，过不过由代码定：每个条件都要有真实存在的原文片段
  逐条件找依据: async (claim: string, quote: string) =>
    (await askJson(caller, "把结论拆成一个个条件（对象、地点、范围、程度都要拆出来），为每个条件从引文里照抄直接写到它的片段。引文没写到就留空，不要用相近内容代替。", JSON.stringify({ claim, quote }), Parts))
      .every(({ evidence }) => evidence.trim() !== "" && flat(quote).includes(flat(evidence))),
  找多说了什么: async (claim: string, quote: string) =>
    (await askJson(caller, "列出结论里有、引文里没有写到的内容，例如多出来的地点、对象、范围、程度。意思相同只是换了说法或语言的不算。没有就交空列表。", JSON.stringify({ claim, quote }), Extras)).extras.length === 0,
};

const runs = Number(process.argv[2] ?? 10);
for (const [name, judge] of Object.entries(judges)) {
  console.log(name);
  let total = 0;
  for (const sample of samples) {
    const results = await pool(Array.from({ length: runs }, () => sample), 6, ({ claim, quote }) => judge(claim, quote));
    const right = results.filter((r) => r.status === "fulfilled" && r.value === sample.good).length;
    total += right;
    const broken = results.filter((r) => r.status === "rejected").length;
    console.log(`  ${right}/${runs}${broken ? `（${broken} 次没有结果）` : ""}  ${sample.good ? "应通过" : "应拒绝"}  ${sample.claim}`);
  }
  console.log(`  合计 ${total}/${runs * samples.length}`);
}
