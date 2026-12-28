// Skill：先只告诉模型有哪些，用到了再让它自己去读。对照 Pi 1.12.0 的 core/skills.ts。
import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";

export type Skill = { name: string; description: string; path: string };

/** 读目录下每个子目录里的 SKILL.md。目录不存在就是没有 */
export async function loadSkills(dir: string): Promise<Skill[]> {
  if (!existsSync(dir)) return [];
  const names = (await readdir(dir)).sort();
  const files = names.map((name) => resolve(join(dir, name, "SKILL.md"))).filter((path) => existsSync(path));
  return Promise.all(
    files.map(async (path) => {
      const meta = frontmatter(await readFile(path, "utf8"));
      const name = meta.name ?? basename(join(path, ".."));
      // 没有描述，模型就没有依据决定要不要读，留着只会占地方
      if (!meta.description) throw new Error(`${path} 缺少 description`);
      return { name, description: meta.description, path };
    }),
  );
}

/** 只认 `键: 值` 和用 > 或 | 开头的多行文字，不是完整的 YAML */
function frontmatter(text: string): Record<string, string | undefined> {
  const block = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] ?? "";
  const meta: Record<string, string> = {};
  for (const [, key, value] of block.matchAll(/^([\w-]+):[ \t]*((?:[>|][+-]?[ \t]*(?:\r?\n[ \t]+.*)+)|.*)$/gm)) {
    meta[key!] = value!.replace(/^[>|][+-]?/, "").replace(/\s*\r?\n\s*/g, " ").trim().replace(/^(["'])(.*)\1$/, "$2");
  }
  return meta;
}

export function formatSkills(skills: Skill[]): string {
  const items = skills.map(({ name, description, path }) => `<skill name="${escape(name)}" path="${escape(path)}">${escape(description)}</skill>`);
  return `下面是可用的 Skill，这里只有简介。任务符合某个简介时，先用 read 读它的 path，再照里面的步骤做。\n${items.join("\n")}`;
}
const escape = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll('"', "&quot;");
