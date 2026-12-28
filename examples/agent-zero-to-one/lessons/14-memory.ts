// 第 14 课：四类记忆各写一次，再看新任务开始时取出什么。
import { Memory } from "../src/memory.ts";

const memory = new Memory();
memory.working.push("候选文档：wal-overview、faq-concurrent");
memory.learnFact({ key: "deploy.machines", value: "1 台", source: "2026-03 部署记录", at: "2026-03-02" });
memory.learnFact({ key: "deploy.machines", value: "3 台，共享网络盘", source: "2026-12 部署记录", at: "2026-12-01" });
memory.recordEpisode({ at: "2026-05-10", task: "research", outcome: "failed", lesson: "搜索词用了中文，什么都没搜到" });
memory.recordEpisode({ at: "2026-12-20", task: "research", outcome: "failed", lesson: "只看标题就下结论，引用对不上原文" });
memory.setProcedure("research", "先搜索，再读原文；每条结论附原句和 id", "Lin");
memory.finishTask();

console.log("新任务开始时取出：", memory.recall({ name: "research", factKeys: ["deploy.machines"], now: "2026-12-27" }));
console.log("工作记忆：", memory.working);
console.log("事实的历史：", memory.history("deploy.machines").map((fact) => `${fact.value}${fact.supersededBy ? `（${fact.supersededBy} 起被取代）` : ""}`));
try {
  memory.learnFact({ key: "wal.nfs", value: "可以", source: "", at: "2026-12-27" });
} catch (error) {
  console.log("拒绝写入：", (error as Error).message);
}
