// 用工具声明的 JSON Schema 检查参数。返回的每一句都会原样给模型看。
import type { JsonSchema } from "./types.ts";

export function validate(schema: JsonSchema, value: unknown, path = ""): string[] {
  const at = path || "参数";
  const actual = value === null ? "null" : Array.isArray(value) ? "array" : typeof value;
  const matches = schema.type === "integer" ? Number.isInteger(value) : schema.type === actual;
  if (!matches) return [`${at}：需要 ${schema.type}，收到 ${show(value)}`];
  if (schema.enum && !schema.enum.includes(value as string | number)) {
    return [`${at}：只能是 ${schema.enum.map((item) => JSON.stringify(item)).join("、")}，收到 ${show(value)}`];
  }
  if (Array.isArray(value)) return schema.items ? value.flatMap((item, i) => validate(schema.items!, item, `${path}[${i}]`)) : [];
  if (schema.type !== "object") return [];

  const object = value as Record<string, unknown>;
  const child = (key: string) => (path ? `${path}.${key}` : key);
  const missing = (schema.required ?? []).filter((key) => !Object.hasOwn(object, key)).map((key) => `${child(key)}：必填，没有收到`);
  const wrong = Object.entries(schema.properties ?? {}).flatMap(([key, rule]) => (Object.hasOwn(object, key) ? validate(rule, object[key], child(key)) : []));
  return [...missing, ...wrong];
}

/** 收到的值可能是一整个文件，只留开头 */
function show(value: unknown): string {
  const text = JSON.stringify(value) ?? String(value);
  return text.length > 80 ? `${text.slice(0, 80)}…` : text;
}
