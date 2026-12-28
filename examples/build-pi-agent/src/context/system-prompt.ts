// 系统提示词：固定的放前面，因项目而变的放后面。对照 Pi 1.12.0 的 core/system-prompt.ts。
// 一次会话只拼一次。中途要补充什么，追加成新消息，不回来改这里。
import { readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import type { Tool } from "../types.ts";
import { formatSkills, type Skill } from "./skills.ts";

export type ContextFile = { path: string; content: string };
/** 每个目录只取第一个找到的 */
const NAMES = ["AGENTS.md", "CLAUDE.md"];

/** 从 cwd 一路找到根目录。越靠近 cwd 的排得越后 */
export async function loadContextFiles(cwd: string): Promise<ContextFile[]> {
  const found: ContextFile[] = [];
  for (let dir = resolve(cwd); ; dir = dirname(dir)) {
    for (const path of NAMES.map((name) => join(dir, name))) {
      const content = await readFile(path, "utf8").catch((error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT" || error.code === "EISDIR") return undefined;
        throw error;
      });
      if (content === undefined) continue;
      found.unshift({ path, content });
      break;
    }
    if (dir === dirname(dir)) return found;
  }
}

export type SystemPromptOptions = {
  cwd: string;
  tools: Tool[];
  skills?: Skill[];
  /** 不传就自己找。不信任这个目录时传空数组 */
  contextFiles?: ContextFile[];
};

export async function buildSystemPrompt({ cwd, tools, skills = [], contextFiles }: SystemPromptOptions): Promise<string> {
  const files = contextFiles ?? (await loadContextFiles(cwd));
  const has = (name: string) => tools.some((tool) => tool.name === name);
  const rules = [
    ...(has("read") ? ["改文件之前先读它"] : []),
    ...(has("edit") ? ["小改动用 edit，新建或整个重写才用 write"] : []),
    ...(has("bash") ? ["找文件、搜内容用 bash 里的 ls、rg、find"] : []),
    "回答简短，提到文件时写出路径",
  ];
  const parts = [
    "你是在用户电脑上工作的编程助手，用工具读文件、跑命令、改代码。",
    section("rules", rules.map((rule) => `- ${rule}`).join("\n")),
    ...(files.length > 0
      ? [section("project_context", `项目自带的说明，后面的比前面的更具体：\n${files.map((f) => `<file path="${f.path}">\n${f.content.trim()}\n</file>`).join("\n")}`)]
      : []),
    // 没有 read 就读不了 Skill 正文，列出来也没用
    ...(skills.length > 0 && has("read") ? [section("skills", formatSkills(skills))] : []),
    section("cwd", resolve(cwd)),
  ];
  return parts.join("\n\n");
}
const section = (name: string, content: string) => `<${name}>\n${content}\n</${name}>`;
