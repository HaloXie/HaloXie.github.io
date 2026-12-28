import assert from "node:assert/strict";
import fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { call, fauxModel, reply } from "../faux.ts";
import { resultOf } from "../loop.ts";
import { switchBranch } from "../session/branch.ts";
import { compact } from "../session/compact.ts";
import { Session } from "../session/store.ts";
import type { Message } from "../types.ts";
import { editContext } from "./edit.ts";

const dir = fs.mkdtempSync(join(tmpdir(), "pi-edit-"));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
let n = 0;
const user = (content: string): Message => ({ role: "user", content });
const sessionOf = async (messages: Message[]) => {
  const session = await Session.open(join(dir, `${++n}.jsonl`));
  const ids: string[] = [];
  for (const message of messages) ids.push(await session.append(message));
  return { session, ids };
};
const seen = (session: Session) =>
  session
    .messages()
    .map((m) => (typeof m.content === "string" ? m.content : m.content.map((b) => (b.type === "text" ? b.text : b.name)).join("")));

test("隐藏和替换：最后一次说了算；重新打开还在；原话留在文件里", async () => {
  const { session, ids } = await sessionOf([user("问"), reply("错话"), user("再问")]);
  await editContext(session, ids[1]!, null);
  assert.deepEqual(seen(session), ["问", "再问"]);
  await editContext(session, ids[1]!, "更正");
  assert.deepEqual(seen(session), ["问", "更正", "再问"]);
  assert.deepEqual(seen(await Session.open(session.file)), ["问", "更正", "再问"]);
  assert.match(fs.readFileSync(session.file, "utf8"), /错话/);
});

test("跟着分支走：回到修改之前，原话又看得见", async () => {
  const { session, ids } = await sessionOf([user("问"), reply("错话")]);
  await editContext(session, ids[1]!, null);
  session.branch(ids[1]!);
  assert.deepEqual(seen(session), ["问", "错话"]);
});

test("隐藏或替换一次调用，配对的结果一起隐藏；结果只能替换", async () => {
  const [a, b] = [call("read", { path: "a" }), call("read", { path: "b" })];
  const { session, ids } = await sessionOf([user("看"), reply(a, b), resultOf(a, "A"), resultOf(b, "B"), reply("好")]);
  await assert.rejects(editContext(session, ids[2]!, null), /不能单独隐藏/);
  await editContext(session, ids[2]!, "A 太长，已省略");
  assert.deepEqual(seen(session), ["看", "readread", "A 太长，已省略", "B", "好"]);
  await editContext(session, ids[1]!, null);
  assert.deepEqual(seen(session), ["看", "好"]);
  await editContext(session, ids[1]!, "读过 a 和 b");
  assert.deepEqual(seen(session), ["看", "读过 a 和 b", "好"]);
});

test("只能改当前这条路上的消息", async () => {
  const { session, ids } = await sessionOf([user("问"), reply("旧路")]);
  session.branch(ids[0]!);
  await assert.rejects(editContext(session, ids[1]!, null), /当前这条路上没有/);
  const edit = await editContext(session, ids[0]!, "改");
  await assert.rejects(editContext(session, edit, null), /当前这条路上没有/);
});

test("压缩：写摘要的模型看不到隐藏的那句；压缩以后再隐藏，摘要不变", async () => {
  const { session, ids } = await sessionOf([user("问"), reply("错话"), user("再问"), reply("好")]);
  await editContext(session, ids[1]!, null);
  const model = fauxModel([reply("摘要")]);
  assert.equal(await compact(session, { model: model.stream, keepTokens: 1 }), true);
  assert.doesNotMatch(model.requests[0]!.messages[0]!.content as string, /错话/);

  const late = await sessionOf([user("问"), reply("错话"), user("再问"), reply("好")]);
  await compact(late.session, { model: fauxModel([reply("摘要里有错话")]).stream, keepTokens: 1 });
  const before = seen(late.session);
  await editContext(late.session, late.ids[1]!, null);
  assert.deepEqual(seen(late.session), before);
  // 退回压缩之前，隐藏了再压，才来得及
  late.session.branch(late.ids[3]!);
  await editContext(late.session, late.ids[1]!, null);
  const again = fauxModel([reply("干净的摘要")]);
  await compact(late.session, { model: again.stream, keepTokens: 1 });
  assert.doesNotMatch(again.requests[0]!.messages[0]!.content as string, /错话/);
  assert.match(seen(late.session)[0]!, /干净的摘要/);
});

test("隐藏写文件的调用，压缩时数出来的文件清单也会少它", async () => {
  const write = call("write", { path: "a.ts" });
  const { session, ids } = await sessionOf([user("改"), reply(write), resultOf(write, "ok"), user("再问"), reply("好")]);
  await editContext(session, ids[1]!, null);
  await compact(session, { model: fauxModel([reply("摘要")]).stream, keepTokens: 1 });
  assert.doesNotMatch(seen(session)[0]!, /a\.ts/);
});

test("换分支：摘要看不到隐藏的那句；隐藏了写文件的调用，提醒里仍有那个文件", async () => {
  const write = call("write", { path: "a.ts" });
  const { session, ids } = await sessionOf([user("开始"), reply("好"), user("改"), reply(write), resultOf(write, "ok"), reply("错话")]);
  await editContext(session, ids[3]!, null);
  await editContext(session, ids[5]!, null);
  const model = fauxModel([reply("摘要")]);
  const { files } = await switchBranch(session, ids[1]!, { model: model.stream });
  assert.doesNotMatch(model.requests[0]!.messages[0]!.content as string, /错话|a\.ts/);
  assert.deepEqual(files, ["a.ts"]);
});

test("压缩后隐藏保留下来的第一条，后面的原文不会跟着丢", async () => {
  const { session, ids } = await sessionOf([user("一"), user("二"), user("三")]);
  await session.appendCompaction("摘要", ids[1]!);
  await editContext(session, ids[1]!, null);
  assert.equal(seen(session).length, 2);
  assert.equal(seen(session)[1], "三");
  await editContext(session, ids[2]!, null);
  assert.equal(seen(session).length, 1);
});
