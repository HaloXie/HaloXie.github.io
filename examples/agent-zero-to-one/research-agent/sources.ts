import { createHash } from "node:crypto";
import { corpus, readDoc, searchDocs } from "../src/corpus.ts";
import { ToolFailure, withPolicy } from "../src/policy.ts";
import type { Source } from "./types.ts";

export interface SourceProvider {
  search(query: string, signal?: AbortSignal): Promise<{ id: string; title: string }[]>;
  read(id: string, signal?: AbortSignal): Promise<Source>;
}

export const normalize = (text: string) => text.normalize("NFC").replace(/[\u200b\ufeff]/g, "").replace(/\s+/g, " ").trim();
const toSource = (id: string, title: string, url: string, body: string): Source => {
  const text = normalize(body);
  return { id, title, url, text, hash: createHash("sha256").update(text).digest("hex").slice(0, 16), readAt: new Date().toISOString() };
};

/** 离线资料：仓库里的 SQLite 文档节选。 */
export const corpusSources: SourceProvider = {
  search: async (query) => searchDocs(query, 4).map(({ id, title }) => ({ id, title })),
  read: async (id) => {
    const doc = readDoc(id);
    if (!doc) throw new ToolFailure("not_found", `No source "${id}". Known ids: ${corpus.map((d) => d.id).join(", ")}`);
    return toSource(doc.id, doc.title, doc.url, doc.body);
  },
};

const MAX_BYTES = 1_000_000;
const entities: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', nbsp: " ", "#39": "'" };
// shortcut: 用正则去标签，只够处理静态文档页；要抽正文或跑脚本渲染时换成专门的解析器
export const htmlToText = (html: string) =>
  html.replace(/<(script|style|noscript)\b[\s\S]*?<\/\1>/gi, " ").replace(/<!--[\s\S]*?-->/g, " ").replace(/<[^>]+>/g, " ").replace(/&(amp|lt|gt|quot|nbsp|#39);/g, (_, name: string) => entities[name] ?? " ");

/** 给了网址就只读这些网址，没给就用仓库里的离线资料。 */
export const sourcesFor = (urls?: string[]): SourceProvider => (urls?.length ? webSources(urls) : corpusSources);

/** 网页资料：只读用户给出的网址，不跟着页面里的链接走，也不跳到别的网站。 */
export function webSources(urls: string[], fetcher: typeof fetch = fetch): SourceProvider {
  const pages = new Map(urls.map((url, index) => [`web-${index + 1}`, new URL(url)]));
  for (const { protocol, href } of pages.values()) if (protocol !== "https:") throw new Error(`只接受 https 网址：${href}`);
  const cache = new Map<string, Source>();

  const read = async (id: string, signal?: AbortSignal): Promise<Source> => {
    const cached = cache.get(id);
    if (cached) return cached;
    const url = pages.get(id);
    if (!url) throw new ToolFailure("not_found", `No source "${id}". Known ids: ${[...pages.keys()].join(", ")}`);
    const source = await withPolicy({ effect: "read", timeoutMs: 10_000, retries: 2 }, async (inner) => {
      const response = await fetcher(url, { signal: inner, redirect: "manual", headers: { "user-agent": "research-agent-lesson/1.0" } });
      if (response.status >= 300 && response.status < 400) throw new ToolFailure("invalid", `${url.href} redirects to ${response.headers.get("location")}; pass the final URL instead`);
      if (response.status === 429 || response.status >= 500) throw new Error(`HTTP ${response.status}`); // 临时故障，交给策略重试
      if (!response.ok) throw new ToolFailure("not_found", `HTTP ${response.status} for ${url.href}`);
      const type = response.headers.get("content-type") ?? "";
      if (!/^text\/(html|plain|markdown)/.test(type)) throw new ToolFailure("invalid", `Unsupported content type ${type}`);
      const html = await readLimited(response);
      const title = normalize(htmlToText(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? url.pathname));
      return toSource(id, title, url.href, type.startsWith("text/html") ? htmlToText(html) : html);
    }, signal);
    cache.set(id, source);
    return source;
  };

  return {
    read,
    search: async (query, signal) => {
      const words = query.toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) ?? [];
      const settled = await Promise.allSettled([...pages.keys()].map((id) => read(id, signal)));
      return settled
        .flatMap((result) => (result.status === "fulfilled" ? [result.value] : []))
        .map((source) => ({ source, score: words.filter((word) => source.text.toLowerCase().includes(word)).length }))
        .filter((hit) => hit.score > 0)
        .sort((a, b) => b.score - a.score)
        .map(({ source }) => ({ id: source.id, title: source.title }));
    },
  };
}

async function readLimited(response: Response): Promise<string> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body ?? []) {
    size += chunk.byteLength;
    if (size > MAX_BYTES) throw new ToolFailure("invalid", `Page is larger than ${MAX_BYTES} bytes`);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}
