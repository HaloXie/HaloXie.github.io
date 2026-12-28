import type { AgentTool } from "@earendil-works/pi-agent-core";
import { obj, str } from "@earendil-works/pi-schema";
import { corpus, readDoc, searchDocs } from "./corpus.ts";

export const text = (value: string) => ({ content: [{ type: "text" as const, text: value }], details: undefined });

const searchParameters = obj({
  query: str({ description: "English keywords, e.g. 'WAL network filesystem'", minLength: 1 }),
});
export const searchTool: AgentTool<typeof searchParameters> = {
  name: "search_docs",
  label: "Search docs",
  description: "Search the local SQLite docs. Returns ids and titles only; call read_doc to see the text.",
  parameters: searchParameters,
  execute: async (_id, { query }) => {
    const hits = searchDocs(query);
    return text(hits.length ? hits.map((doc) => `${doc.id}: ${doc.title}`).join("\n") : `No match for "${query}".`);
  },
};

const readParameters = obj({ id: str({ description: "Document id returned by search_docs" }) });
export const readTool: AgentTool<typeof readParameters> = {
  name: "read_doc",
  label: "Read doc",
  description: "Read the full text of one document by id.",
  parameters: readParameters,
  execute: async (_id, { id }) => {
    const doc = readDoc(id);
    if (!doc) throw new Error(`Unknown id "${id}". Valid ids: ${corpus.map((entry) => entry.id).join(", ")}`);
    return text(`source: ${doc.url}\n\n${doc.body}`);
  },
};
