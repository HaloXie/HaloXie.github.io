import assert from "node:assert/strict";
import fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import type { Tool } from "../types.ts";
import { loadSkills } from "./skills.ts";
import { buildSystemPrompt, loadContextFiles } from "./system-prompt.ts";

const root = fs.realpathSync(fs.mkdtempSync(join(tmpdir(), "pi-context-")));
after(() => fs.rmSync(root, { recursive: true, force: true }));
const write = (path: string, content: string) => {
  fs.mkdirSync(join(root, path, ".."), { recursive: true });
  fs.writeFileSync(join(root, path), content);
};
const tool = (name: string): Tool => ({ name, description: name, parameters: { type: "object" }, execute: async () => ({ content: "" }) });
const inside = async (cwd: string) => (await loadContextFiles(join(root, cwd))).filter((f) => f.path.startsWith(root));

test("说明文件：从外到里排，每个目录只取一个", async () => {
  write("a/AGENTS.md", "外层");
  write("a/b/c/AGENTS.md", "里层");
  write("a/b/c/CLAUDE.md", "不会读到");
  write("a/b/CLAUDE.md", "中层");
  assert.deepEqual((await inside("a/b/c")).map((f) => f.content), ["外层", "中层", "里层"]);
});

test("提示词：固定部分在前，cwd 在最后；没有 read 就不列 Skill", async () => {
  const skills = [{ name: "release", description: "发版 <v2>", path: "/s/SKILL.md" }];
  const contextFiles = [{ path: "/p/AGENTS.md", content: "用 pnpm" }];
  const full = await buildSystemPrompt({ cwd: root, tools: [tool("read")], skills, contextFiles });
  const order = ["<rules>", "<project_context>", "<skills>", "<cwd>"].map((tag) => full.indexOf(tag));
  assert.deepEqual(order, [...order].sort((a, b) => a - b));
  assert.ok(order[0]! > 0);
  assert.match(full, /发版 &lt;v2>/);
  assert.doesNotMatch(await buildSystemPrompt({ cwd: root, tools: [tool("bash")], skills, contextFiles: [] }), /<skills>|<project_context>/);
});

test("Skill：单行、引号、多行描述都能读；缺描述报错", async () => {
  write("skills/one/SKILL.md", "---\nname: one\ndescription: 发布前: 核对版本\n---\n正文");
  write("skills/two/SKILL.md", '---\ndescription: "带引号"\n---\n');
  write("skills/three/SKILL.md", "---\nname: three\ndescription: >-\n  第一行\n  第二行\nlicense: MIT\n---\n");
  write("skills/README.md", "不是 Skill");
  const skills = await loadSkills(join(root, "skills"));
  assert.deepEqual(skills.map((s) => [s.name, s.description]), [["one", "发布前: 核对版本"], ["three", "第一行 第二行"], ["two", "带引号"]]);
  write("bad/x/SKILL.md", "没有头");
  await assert.rejects(loadSkills(join(root, "bad")), /缺少 description/);
  assert.deepEqual(await loadSkills(join(root, "nope")), []);
});
