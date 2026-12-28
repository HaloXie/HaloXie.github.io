// 第 16 课：计划是一份数据。每做完一步，只允许改还没做的部分。
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";
import { arr, bool, obj, str } from "@earendil-works/pi-schema";
import { askJson, askText } from "../src/ask.ts";
import { searchDocs } from "../src/corpus.ts";
import { lessonModel } from "../src/model.ts";

// 每一步交什么要写死：没有这份约定时，真实模型交回来的“答案”只有一个文档 id
const Finding = obj({ found: bool(), answer: str({ description: "一句完整的中文结论；没找到就写缺什么" }), docId: str({ description: "没找到就留空字符串" }) });
const Step = obj({ question: str({ description: "一个能靠文档回答的中文问题" }), keywords: str({ description: "English search keywords" }) });
const Plan = arr(Step, { minItems: 1, maxItems: 4 });
const Remaining = arr(Step, { maxItems: 4 });
const submit = (result: unknown) => fauxAssistantMessage(fauxToolCall("submit", { result: result as never }), { stopReason: "toolUse" });

const goal = "三台机器现在共享一块网络盘放 SQLite（WAL 模式）。判断要不要换方案，给出依据。";
const caller = lessonModel([
  submit([
    { question: "WAL 能不能放网络盘？", keywords: "WAL network filesystem" },
    { question: "网络盘上 checkpoint 怎么调？", keywords: "WAL checkpoint" },
  ]),
  submit({ found: true, answer: "不能，WAL 不能跨网络文件系统使用。", docId: "wal-overview" }),
  submit([{ question: "多台机器写同一个库，官方建议用什么？", keywords: "client/server database network many computers" }]), // 第一步的结果让原来的第二步失去意义
  submit({ found: true, answer: "官方建议改用客户端/服务器数据库。", docId: "client-server" }),
  submit([]),
  fauxAssistantMessage("要换。WAL 不能放网络盘（wal-overview）；多机访问同一个库，官方建议用客户端/服务器数据库（client-server）。"),
]);

let remaining = await askJson(caller, "把目标拆成最多 4 个能靠查 SQLite 文档回答的问题。只拆问题，不回答。", goal, Plan);
const done: { question: string; found: boolean; answer: string; docId: string }[] = [];
const maxSteps = 5;
console.log("最初的计划：", remaining.map((step) => step.question));

while (remaining.length > 0 && done.length < maxSteps) {
  const [step, ...rest] = remaining;
  if (!step) break;
  const docs = searchDocs(step.keywords, 2).map((doc) => `<doc id="${doc.id}">\n${doc.body}\n</doc>`).join("\n");
  const finding = await askJson(caller, "只根据 <doc> 回答问题。资料里没有就把 found 设为 false，不要猜。", `${docs}\n\n${step.question}`, Finding);
  done.push({ question: step.question, ...finding });
  console.log(`\n第 ${done.length} 步  ${step.question}\n  ${finding.found ? `${finding.answer}（${finding.docId}）` : `没找到：${finding.answer}`}`);

  const before = rest.map((entry) => entry.question);
  remaining = await askJson(
    caller,
    "根据已经得到的答案，更新剩下的问题：删掉已经没意义的，补上判断目标还缺的。够下结论了就交空数组。不要重复已完成的问题。",
    JSON.stringify({ goal, done, remaining: rest }),
    Remaining,
  );
  const after = remaining.map((entry) => entry.question);
  if (JSON.stringify(before) !== JSON.stringify(after)) console.log("  计划改为：", after);
}
console.log(`\n结论  ${await askText(caller, "只根据 done 里的答案，用两句以内的中文给出结论，写出 id。", JSON.stringify({ goal, done }))}`);
if (remaining.length > 0) console.log(`（到了 ${maxSteps} 步上限，还有 ${remaining.length} 个问题没查）`);
