import type { Model, Models, ToolCall } from "@earendil-works/pi-ai";
import { compile, obj, type Schema, type Static } from "@earendil-works/pi-schema";

type Caller = { models: Models; model: Model<string> };

/** 要一段文字。 */
export async function askText({ models, model }: Caller, system: string, content: string): Promise<string> {
  const reply = await models.complete(model, { systemPrompt: system, messages: [{ role: "user", content, timestamp: Date.now() }] });
  if (reply.stopReason !== "stop") throw new Error(reply.errorMessage ?? `模型没有正常结束：${reply.stopReason}`);
  return reply.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("");
}

/** 要一份结构化结果：让模型通过一个 submit 工具交卷，再按 schema 校验；不合格把错误还给它，最多再试一次。 */
export async function askJson<T extends Schema>({ models, model }: Caller, system: string, content: string, schema: T, signal?: AbortSignal): Promise<Static<T>> {
  const wrapped = obj({ result: schema });
  const check = compile(wrapped);
  let feedback = "";
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const reply = await models.complete(model, {
      systemPrompt: `${system}\nCall submit exactly once with the result.`,
      messages: [{ role: "user", content: content + feedback, timestamp: Date.now() }],
      tools: [{ name: "submit", description: "Submit the final structured result.", parameters: wrapped }],
    }, { signal });
    if (reply.stopReason === "error" || reply.stopReason === "aborted") throw new Error(reply.errorMessage ?? reply.stopReason);
    const call = reply.content.find((block): block is ToolCall => block.type === "toolCall" && block.name === "submit");
    if (call && check.check(call.arguments)) return (call.arguments as { result: Static<T> }).result;
    feedback = `\n\nYour previous submission was rejected: ${call ? JSON.stringify(check.errors(call.arguments)) : "submit was not called"}`;
  }
  throw new Error(`结构化结果两次都不合格${feedback}`);
}
