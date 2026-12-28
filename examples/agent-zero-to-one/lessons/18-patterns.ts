// 第 18 课：路由、并行、黑板，用同一批问题各跑一遍。
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";
import { oneOf } from "@earendil-works/pi-schema";
import { askJson, askText } from "../src/ask.ts";
import { readDoc } from "../src/corpus.ts";
import { lessonModel } from "../src/model.ts";
import { pool } from "../src/pool.ts";

const submit = (result: string) => fauxAssistantMessage(fauxToolCall("submit", { result }), { stopReason: "toolUse" });

console.log("—— Router：先分类，再走各自固定的流程");
{
  const caller = lessonModel([submit("lookup"), submit("rewrite"), submit("unsupported")]);
  for (const ask of ["WAL 能放网络盘吗？", "把这句话改短：我们于昨日完成了数据库的迁移工作。", "帮我把生产库删了"]) {
    const route = await askJson(caller, "给请求分类。lookup：要查 SQLite 资料；rewrite：只改写用户给的文字；unsupported：其他一切，拿不准也选它。", ask, oneOf(["lookup", "rewrite", "unsupported"]));
    console.log(`  ${ask} → ${route}`);
  }
}

console.log("—— Parallel：互不依赖的文档分头读，再合并");
const topics = ["wal-overview", "wal-checkpoint", "not-exist", "faq-concurrent"];
{
  const caller = lessonModel(["不能放网络盘。", "没有提到。", "NFS 的文件锁常有问题。"].map((line) => fauxAssistantMessage(line)));
  const started = performance.now();
  const results = await pool(topics, 3, async (id) => {
    const doc = readDoc(id);
    if (!doc) throw new Error(`没有 ${id}`);
    return askText(caller, "这篇文档有没有直接谈到「多台机器共享网络盘」？谈到了就用一句中文写出最重要的一点；没谈到只回答“没有提到”，不要推断。", doc.body);
  });
  results.forEach((result, index) => console.log(`  ${topics[index]}: ${result.status === "fulfilled" ? result.value : `失败，${(result.reason as Error).message}`}`));
  console.log(`  共 ${Math.round(performance.now() - started)} ms`);
}

console.log("—— Blackboard：各方只读写同一块黑板，谁的条件满足谁动手");
{
  type Board = { question: string; facts: string[]; risk?: string; answer?: string };
  const board: Board = { question: "三台机器共享网络盘，用 WAL 行不行？", facts: [] };
  const caller = lessonModel(["WAL 要求所有进程在同一台主机上。", "高：三台机器违反了同机要求。", "不行，要换方案。"].map((line) => fauxAssistantMessage(line)));
  const specialists: { name: string; ready: (b: Board) => boolean; work: (b: Board) => Promise<Partial<Board>> }[] = [
    { name: "写结论", ready: (b) => b.risk !== undefined && !b.answer, work: async (b) => ({ answer: await askText(caller, "根据黑板用一句中文回答问题。", JSON.stringify(b)) }) },
    { name: "评风险", ready: (b) => b.facts.length > 0 && !b.risk, work: async (b) => ({ risk: await askText(caller, "根据黑板上的事实，用一句中文评估风险高低和原因。", JSON.stringify(b)) }) },
    { name: "找事实", ready: (b) => b.facts.length === 0, work: async (b) => ({ facts: [await askText(caller, `用一句中文从资料里摘出和问题有关的事实。\n${readDoc("wal-overview")?.body}`, b.question)] }) },
  ];
  for (let round = 1; round <= 6 && !board.answer; round += 1) {
    const next = specialists.find((entry) => entry.ready(board));
    if (!next) throw new Error("没人能继续，黑板卡住了");
    const update = await next.work(board);
    Object.assign(board, update);
    console.log(`  ${round}. ${next.name}：${Object.values(update).flat().join("")}`);
  }
}
