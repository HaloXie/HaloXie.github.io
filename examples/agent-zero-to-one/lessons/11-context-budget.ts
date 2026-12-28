// 第 11 课：同一个问题，规则不变，只换放进上下文的资料，看输入 token 和回答。
import { fauxAssistantMessage } from "@earendil-works/pi-ai";
import { corpus, type Doc, searchDocs } from "../src/corpus.ts";
import { inputTokens, lessonModel } from "../src/model.ts";

const rules = "只根据 <doc> 里的内容回答；资料里没有就说没有。用一句中文回答，末尾写出处 id。"; // Prompt：长期不变
const question = "WAL 文件长到多大时，SQLite 默认会自动做 checkpoint？";

const render = (docs: Doc[]) => docs.map((doc) => `<doc id="${doc.id}" source="${doc.url}">\n${doc.body}\n</doc>`).join("\n");
const variants: [string, Doc[]][] = [
  ["不给资料", []],
  ["给错资料", corpus.filter((doc) => doc.id === "client-server")],
  ["只给搜到的第一篇", searchDocs("WAL automatic checkpoint default pages size", 1)],
  ["六篇全给", corpus],
];
const { models, model } = lessonModel(variants.map(([label]) => fauxAssistantMessage(`（离线回放：${label}）`)));

for (const [label, docs] of variants) {
  const reply = await models.complete(model, {
    systemPrompt: rules,
    messages: [{ role: "user", content: `${render(docs)}\n\n${question}`, timestamp: Date.now() }],
  });
  const answer = reply.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("");
  console.log(`${label}（${docs.map((doc) => doc.id).join(", ") || "无"}）\n  输入 ${inputTokens(reply.usage)} token：${answer}`);
}
