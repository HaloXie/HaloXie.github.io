import { readdirSync, readFileSync } from "node:fs";

export interface Doc {
  id: string;
  title: string;
  url: string;
  body: string;
}

const DIR = new URL("../corpus/", import.meta.url);

/** 语料是 SQLite 官方文档的节选（公有领域），格式：title、url、空行、正文。 */
export const corpus: Doc[] = readdirSync(DIR)
  .filter((name) => name.endsWith(".md"))
  .sort()
  .map((name) => {
    const [head = "", ...rest] = readFileSync(new URL(name, DIR), "utf8").split("\n\n");
    const field = (key: string) => head.split("\n").find((line) => line.startsWith(`${key}: `))?.slice(key.length + 2) ?? "";
    return { id: name.slice(0, -3), title: field("title"), url: field("url"), body: rest.join("\n\n") };
  });

const words = (text: string) => new Set(text.toLowerCase().match(/[a-z0-9]{3,}/g) ?? []);

// shortcut: 只按英文词重合数排序，语料超过几十篇时换成 BM25 或向量检索
export function searchDocs(query: string, limit = 3): Doc[] {
  const wanted = words(query);
  return corpus
    .map((doc) => {
      const have = words(`${doc.title} ${doc.body}`);
      return { doc, score: [...wanted].filter((word) => have.has(word)).length };
    })
    .filter((hit) => hit.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((hit) => hit.doc);
}

export const readDoc = (id: string) => corpus.find((doc) => doc.id === id);
