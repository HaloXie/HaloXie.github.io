// 第 17 课：先用代码查引文，再让评审模型判断「原句能不能推出结论」。评审看不到作者的推理。
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";
import { obj, oneOf, str } from "@earendil-works/pi-schema";
import { askJson } from "../src/ask.ts";
import { lessonModel } from "../src/model.ts";
import { checkQuote, type Claim } from "../src/quotes.ts";

const claims: Claim[] = [
  { claim: "WAL 不能跨网络文件系统使用。", docId: "wal-overview", quote: "WAL does not work over a network filesystem." },
  { claim: "WAL 默认 1000 页触发 checkpoint。", docId: "wal-checkpoint", quote: "SQLite checkpoints the log every 1000 pages by default." },
  {
    // 真实模型写出过的错误：引文是真的，但讲的是只读打开，和网络盘无关
    claim: "从 3.22.0 起，满足条件时 WAL 数据库可以放在网络盘上只读使用。",
    docId: "wal-overview",
    quote: "Beginning with version 3.22.0 (2018-01-22), a read-only WAL-mode database file can be opened if the -shm and -wal files already exist or those files can be created or the database is immutable.",
  },
];

const Verdict = obj({ verdict: oneOf(["supported", "not_supported"]), reason: str() });
const verdict = (value: string, reason: string) => fauxAssistantMessage(fauxToolCall("submit", { result: { verdict: value, reason } }), { stopReason: "toolUse" });
const caller = lessonModel([verdict("supported", "原句直接说明。"), verdict("not_supported", "原句讲的是只读打开的条件，没有提到网络文件系统。")]);

for (const item of claims) {
  const problem = checkQuote(item);
  if (problem) {
    console.log(`✗ ${item.claim}\n  代码检查：${problem}`);
    continue; // 引文都对不上，不必再花一次模型调用
  }
  const { verdict: result, reason } = await askJson(
    caller,
    "判断引文本身能不能推出结论。只看引文写了什么，不要用你自己的知识补全。结论里每个条件都要在引文里找到依据，否则判 not_supported。reason 用一句中文。",
    JSON.stringify({ claim: item.claim, quote: item.quote }),
    Verdict,
  );
  console.log(`${result === "supported" ? "✓" : "✗"} ${item.claim}\n  评审：${reason}`);
}
