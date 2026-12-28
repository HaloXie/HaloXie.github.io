// 工具太多时先不告诉模型，只给两个工具：tool_search 查定义，call_tool 去调用。
// 发给接口的 tools 列表从头到尾不变，前面的提示词缓存就一直有效。对照 Pi 1.12.0 的 extensions/tool-search。
import type { ExecuteTools, JsonSchema, Tool } from "./types.ts";
import { validate } from "./validate.ts";

export type ToolSearchOptions = {
  /** 和循环用同一个执行器，call_tool 才不会绕过校验和审批。没有默认值，免得忘了传 */
  executeTools: ExecuteTools;
  /** 一次最多返回几个 */
  limit?: number;
};

export function toolSearch(tools: Tool[], { executeTools, limit = 5 }: ToolSearchOptions): Tool[] {
  const definition = ({ name, description, parameters }: Tool) => JSON.stringify({ name, description, parameters });
  return [
    {
      name: "tool_search",
      description: "还有很多工具没有列出来，比如各种外部服务的。需要时先用它按关键词查，返回工具的名字、说明和参数，再用 call_tool 调用。工具的说明大多是英文，用英文关键词，写上服务名、对象和动作，例如 github create issue。",
      parameters: { type: "object", properties: { query: { type: "string", description: "关键词，用空格隔开" } }, required: ["query"] },
      execute: async ({ query }) => {
        const found = searchTools(tools, query, limit);
        if (found.length === 0) return { content: "没有找到。换几个词再查，用英文，少写几个。" };
        return { content: found.map(definition).join("\n"), details: { found: found.map((tool) => tool.name) } };
      },
    },
    {
      name: "call_tool",
      description: "调用 tool_search 查到的工具。arguments 照查到的 parameters 填。",
      parameters: {
        type: "object",
        properties: { name: { type: "string", description: "工具的完整名字" }, arguments: { type: "object", description: "传给这个工具的参数" } },
        required: ["name", "arguments"],
      },
      // 循环只看得见 call_tool，看不见里面是谁。只要有一个工具不能并行，就都按顺序来
      mode: tools.some((tool) => tool.mode === "sequential") ? "sequential" : "parallel",
      execute: async ({ name, arguments: args }, { toolCallId, signal, onUpdate }) => {
        // 正常的调用由接口去掉 functions. 这个前缀，包在参数里它就不管了，gpt-5.4-mini 时常带着
        const tool = tools.find((candidate) => candidate.name === name.replace(/^functions\./, ""));
        if (!tool) throw new Error(`没有 ${name} 这个工具。先用 tool_search 查到完整的名字`);
        // 接口不认识这些参数，不会替我们约束。填错时把定义一起给回去，模型不用再查一次
        const problems = validate(tool.parameters, args);
        if (problems.length > 0) throw new Error(`${tool.name} 没有执行，arguments 不对：\n${problems.join("\n")}\n它的定义：${definition(tool)}`);
        const { results, terminate } = await executeTools([{ type: "toolCall", id: toolCallId, name: tool.name, arguments: args }], tools, (event) => {
          if (event.type === "tool_update") onUpdate?.(event.partial);
        }, signal);
        const { content, details, isError } = results[0]!;
        if (isError) throw new Error(content);
        return { content, details, terminate };
      },
    },
  ];
}

/** 命中的词越多越靠前；一样多时，越少见的词分越高，出现在名字里的词算四倍 */
export function searchTools(tools: Tool[], query: string, limit: number): Tool[] {
  const wanted = new Set(words(query));
  const indexed = tools.map((tool) => ({ tool, name: new Set(words(tool.name)), text: new Set(words(`${tool.name} ${tool.description} ${schemaText(tool.parameters)}`)) }));
  const rarity = new Map([...wanted].map((word) => [word, Math.log(1 + tools.length / (1 + indexed.filter(({ text }) => text.has(word)).length))]));
  return indexed
    .map(({ tool, name, text }) => {
      const hits = [...wanted].filter((word) => text.has(word));
      return { tool, hits: hits.length, score: hits.reduce((sum, word) => sum + rarity.get(word)! * (name.has(word) ? 4 : 1), 0) };
    })
    .filter(({ hits }) => hits > 0)
    .sort((a, b) => b.hits - a.hits || b.score - a.score)
    .slice(0, limit)
    .map(({ tool }) => tool);
}

const segmenter = new Intl.Segmenter("zh", { granularity: "word" });
/** 中文没有空格，要靠分词；github__list_issues、listIssues 要拆开；issues 和 issue 算同一个词 */
export function words(text: string): string[] {
  const spaced = text.replaceAll("_", " ").replaceAll(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase();
  return Array.from(segmenter.segment(spaced)).flatMap(({ segment, isWordLike }) => (isWordLike ? [segment.replace(/(?<=[a-z]{2}(ch|sh|x|ss))es$|(?<=[a-z]{2}[^s])s$/, "")] : []));
}

/** 参数的名字、说明和可选值也参与搜索 */
function schemaText(schema: JsonSchema): string {
  const children = Object.entries(schema.properties ?? {}).map(([name, child]) => `${name} ${schemaText(child)}`);
  return [schema.description, ...(schema.enum ?? []), ...children, schema.items && schemaText(schema.items)].filter(Boolean).join(" ");
}
