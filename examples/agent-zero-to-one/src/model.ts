import {
  createModels,
  createProvider,
  envApiKeyAuth,
  fauxProvider,
  type FauxResponseStep,
  type Model,
  type Usage,
} from "@earendil-works/pi-ai";
import { openAICompletionsApi } from "@earendil-works/pi-ai/api/openai-completions.lazy";

/** 这次调用的输入总长。命中缓存和写入缓存的部分单独计数，`usage.input` 不含它们。 */
export const inputTokens = (usage: Usage) => usage.input + usage.cacheRead + usage.cacheWrite;

/**
 * 没设 LLM_BASE_URL 时按脚本回放，不联网、不要 key；
 * 设了就把同一段代码接到任意 OpenAI 兼容端点上。
 */
export function lessonModel(script: FauxResponseStep[] = [], compat?: Model<"openai-completions">["compat"]) {
  const models = createModels();
  const baseUrl = process.env.LLM_BASE_URL;

  if (!baseUrl) {
    const faux = fauxProvider();
    faux.setResponses(script);
    models.setProvider(faux.provider);
    return { models, model: faux.getModel() as Model<string>, live: false };
  }

  const id = process.env.LLM_MODEL;
  if (!id) throw new Error("设了 LLM_BASE_URL 就要同时设 LLM_MODEL");
  const model: Model<"openai-completions"> = {
    id,
    name: id,
    api: "openai-completions",
    provider: "lesson",
    baseUrl,
    reasoning: false,
    input: ["text"],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 128_000,
    maxTokens: 4_096,
    compat,
  };
  models.setProvider(
    createProvider({
      id: "lesson",
      baseUrl,
      auth: { apiKey: envApiKeyAuth("LLM API key", ["LLM_API_KEY"]) },
      models: [model],
      api: openAICompletionsApi(),
    }),
  );
  return { models, model: model as Model<string>, live: true };
}
