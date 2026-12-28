import assert from "node:assert/strict";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import type { Message } from "../types.ts";
import { Session } from "./store.ts";

const dir = fs.mkdtempSync(join(tmpdir(), "pi-store-"));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const user = (content: string): Message => ({ role: "user", content });
const texts = (session: Session) => session.messages().map((m) => (typeof m.content === "string" ? m.content : ""));
let n = 0;
const newFile = () => join(dir, `${++n}.jsonl`);

test("只打开不留文件；第一条用户消息就落盘；重新打开接着聊", async () => {
  const file = newFile();
  const session = await Session.open(file);
  assert.equal(fs.existsSync(file), false);
  await session.append(user("a"));
  const again = await Session.open(file);
  assert.equal(again.id, session.id);
  await again.append(user("b"));
  assert.deepEqual(texts(await Session.open(file)), ["a", "b"]);
});

test("末尾半行：跳过它，后面写的不受影响", async () => {
  const file = newFile();
  const session = await Session.open(file);
  for (const t of ["a", "b", "c"]) await session.append(user(t));
  fs.truncateSync(file, fs.statSync(file).size - 10);
  const again = await Session.open(file);
  await again.append(user("d"));
  await again.append(user("e"));
  assert.deepEqual(texts(await Session.open(file)), ["a", "b", "d", "e"]);
});

test("写到一半失败：文件退回原样，内存也不算数", async () => {
  const file = newFile();
  const session = await Session.open(file);
  const first = await session.append(user("a"));
  const before = fs.readFileSync(file, "utf8");
  const real = fs.appendFileSync;
  fs.appendFileSync = ((path: string, data: string) => {
    real(path, data.slice(0, 20));
    throw new Error("ENOSPC");
  }) as typeof real;
  syncBuiltinESMExports();
  try {
    await assert.rejects(session.append(user("b")), /ENOSPC/);
  } finally {
    fs.appendFileSync = real;
    syncBuiltinESMExports();
  }
  assert.equal(fs.readFileSync(file, "utf8"), before);
  assert.equal(session.leaf, first);
  await session.append(user("c"));
  assert.deepEqual(texts(await Session.open(file)), ["a", "c"]);
});

test("回到过去再说一句：旧的那支还在文件里，模型看不到", async () => {
  const session = await Session.open(newFile());
  const a = await session.append(user("a"));
  await session.append(user("b"));
  session.branch(a);
  await session.append(user("c"));
  assert.deepEqual(texts(session), ["a", "c"]);
  assert.equal(session.entries().length, 3);
  assert.throws(() => session.branch("nope"), /没有/);
  // 离开时带上摘要
  await session.branchWithSummary(a, "试过 c，不行");
  assert.match(texts(session)[1]!, /试过 c，不行/);
  assert.equal(session.messages().length, 2);
});

test("压缩：摘要加上保留的原文；更早的压缩记录不再出现", async () => {
  const session = await Session.open(newFile());
  await session.append(user("a"));
  const b = await session.append(user("b"));
  await session.appendCompaction("一", b);
  const c = await session.append(user("c"));
  assert.deepEqual(texts(session).slice(1), ["b", "c"]);
  await session.appendCompaction("二", c);
  await session.append(user("d"));
  assert.match(texts(session)[0]!, /二/);
  assert.deepEqual(texts(session).slice(1), ["c", "d"]);
});

test("不是会话文件就报错，不去改它", async () => {
  const file = newFile();
  fs.writeFileSync(file, "hello");
  await assert.rejects(Session.open(file), /不是会话文件/);
  assert.equal(fs.readFileSync(file, "utf8"), "hello");
});
