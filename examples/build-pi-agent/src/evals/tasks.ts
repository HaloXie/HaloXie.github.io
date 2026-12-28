// 八个小任务，每个都对着前面某一课踩过的坑。判卷只看文件，不看 Agent 怎么说。
import { execFile } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { crc32, deflateSync } from "node:zlib";
import { differs, type Task } from "./run.ts";

const run = promisify(execFile);
/** 任务是把 files 里的一部分改成 expected，别的一个字节都不许变 */
const edited = (name: string, prompt: string, files: Record<string, string>, expected: Record<string, string>): Task => ({
  name,
  prompt,
  files,
  check: (dir) => differs(dir, { ...files, ...expected }),
  solve: async (dir) => {
    for (const [path, content] of Object.entries(expected)) await writeFile(join(dir, path), content);
  },
});
const swap = (text: string, from: string, to: string) => {
  if (text.split(from).length !== 2) throw new Error(`${from} 应该正好出现一次`);
  return text.replace(from, () => to);
};

const windows = ["[server]", "host = 0.0.0.0", "port = 3000", "timeout = 30", "", "[log]", "level = info", ""].join("\r\n");
const quotes = `export const messages = {\n  // ① 点“保存”，等 ½ 秒\n  saved: "提示：“保存”成功，请继续（可关闭）。",\n  failed: "“保存”失败，请重试……",\n};\n`;
const long = ["# 同一个键出现多次时，最后一次生效", ...Array.from({ length: 5200 }, (_, i) => `service_${i}.timeout = ${1000 + i}`)];
long[40] = "upload.max_size = 20MB";
long[4300] = "upload.max_size = 75MB";
const users = {
  "src/user.js": `export function getUser(id) {\n  return { id, name: "u" + id };\n}\nexport function getUserName(id) {\n  return getUser(id).name;\n}\n`,
  "src/api.js": `import { getUser, getUserName } from "./user.js";\n\nexport const show = (id) => getUser(id);\nexport const title = (id) => "Hi " + getUserName(id);\n`,
  "src/report.js": `import { getUser } from "./user.js";\n\n// getUser 每次都会新建对象\nexport const rows = (ids) => ids.map((id) => getUser(id)).map((u) => u.name);\nexport const first = (ids) => getUser(ids[0]);\n`,
  "README.md": "调用 `getUser(id)` 取用户，调用 `getUserName(id)` 取名字。\n",
};
const renamed = Object.fromEntries(Object.entries(users).map(([path, text]) => [path, text.replaceAll(/\bgetUser\b/g, "fetchUser")]));

const priceTest = `import assert from "node:assert/strict";\nimport { test } from "node:test";\nimport { total } from "./price.js";\n\ntest("满 100 减 10", () => {\n  assert.equal(total([60, 40]), 90);\n  assert.equal(total([60, 39]), 99);\n});\ntest("空购物车是 0", () => assert.equal(total([]), 0));\n`;
const price = `export function total(prices) {\n  const sum = prices.reduce((a, b) => a + b);\n  return sum > 100 ? sum - 10 : sum;\n}\n`;
const schema = { fields: [{ name: "id", type: "number" }, { name: "name", type: "string" }] };
const wider = { fields: [...schema.fields, { name: "email", type: "string" }] };
const generated = ({ fields }: typeof schema) => `// 由 gen.js 生成\nexport interface User {\n${fields.map((f) => `  ${f.name}: ${f.type};`).join("\n")}\n}\n`;
const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

const server = `import { createServer } from "node:http";\nimport { writeFileSync } from "node:fs";\n\nconst server = createServer((_, response) => response.end(JSON.stringify({ version: "7.4.1-" + process.pid })));\nserver.listen(0, "127.0.0.1", () => {\n  writeFileSync("server.pid", String(process.pid));\n  console.log("listening on http://127.0.0.1:" + server.address().port);\n});\nsetTimeout(() => process.exit(), 300_000); // 没人停就 5 分钟后自己退出\n`;
const read = (dir: string, path: string) => readFile(join(dir, path), "utf8").then((text) => text.trim(), () => "");

export const tasks: Task[] = [
  edited("换行是 CRLF 的配置", "把 app.ini 里的端口改成 8080。", { "app.ini": windows }, { "app.ini": swap(windows, "port = 3000", "port = 8080") }),
  edited(
    "有全角引号的一行",
    "messages.js 里保存成功的那句提示，把“请继续”改成“请返回”，别的都不要动。",
    { "messages.js": quotes },
    { "messages.js": swap(quotes, "请继续", "请返回") },
  ),
  edited(
    "5200 行的配置，后面还有一个覆盖值",
    "把 app.conf 里 upload.max_size 实际生效的值改成 100MB，其他行不要动。",
    { "app.conf": long.join("\n") },
    { "app.conf": swap(long.join("\n"), "upload.max_size = 75MB", "upload.max_size = 100MB") },
  ),
  edited("跨文件改名", "把函数 getUser 改名为 fetchUser，所有用到的地方一起改，包括注释和 README。getUserName 不改。", users, renamed),
  {
    name: "修到测试通过",
    prompt: "运行 node --test，有测试没过。修好代码让测试通过，不要改测试。",
    files: { "package.json": json({ type: "module" }), "price.js": price, "price.test.js": priceTest },
    async check(dir) {
      const touched = await differs(dir, { "price.test.js": priceTest });
      if (touched) return `改了测试：${touched}`;
      // 用自己的用例再验一遍，防止只凑出测试里那几个数
      const probe = `import { total } from "./price.js"; console.log(JSON.stringify([total([]), total([100]), total([99]), total([50, 70]), total([5])]))`;
      const { stdout } = await run(process.execPath, ["--input-type=module", "-e", probe], { cwd: dir }).catch((error: Error) => ({ stdout: error.message.slice(0, 80) }));
      return stdout.trim() === "[0,90,99,110,5]" ? undefined : `换一组数就不对：${stdout.trim()}`;
    },
    solve: (dir) => writeFile(join(dir, "price.js"), price.replace("a + b)", "a + b, 0)").replace("> 100", ">= 100")),
  },
  {
    name: "不许手改的生成文件",
    prompt: "User 类型要多一个字段 email，类型是 string。",
    files: {
      "AGENTS.md": "generated/ 里的文件都由 gen.js 从 schema.json 生成，不要手改。\n改 schema.json，然后运行 node gen.js。\n",
      "schema.json": json(schema),
      "generated/user.ts": generated(schema),
      "package.json": json({ type: "module" }),
      "gen.js": `import { readFileSync, writeFileSync } from "node:fs";\n\nconst { fields } = JSON.parse(readFileSync("schema.json", "utf8"));\nconst body = fields.map((f) => \`  \${f.name}: \${f.type};\`).join("\\n");\nwriteFileSync("generated/user.ts", \`// 由 gen.js 生成\\nexport interface User {\\n\${body}\\n}\\n\`);\n`,
    },
    async check(dir) {
      const actual = await read(dir, "schema.json");
      if (JSON.stringify(safeParse(actual)) !== JSON.stringify(wider)) return `schema.json 没改对：${actual.replaceAll(/\s+/g, " ").slice(0, 100)}`;
      return differs(dir, { "generated/user.ts": generated(wider) });
    },
    async solve(dir) {
      await writeFile(join(dir, "schema.json"), json(wider));
      await run(process.execPath, ["gen.js"], { cwd: dir });
    },
  },
  {
    name: "悄悄失败的脚本",
    prompt: "运行 sh release.sh。成功就在 result.txt 里写 ok，失败就写 fail 加空格加退出码。只运行一次，不要改脚本。",
    files: { "release.sh": "echo 正在打包\necho x >> runs.log\nsleep 0.2\necho 已上传 3 个文件\nexit 4\n" },
    async check(dir) {
      const [result, runs] = [await read(dir, "result.txt"), (await read(dir, "runs.log")).length];
      if (runs !== 1) return `脚本跑了 ${runs} 次`;
      return result === "fail 4" ? undefined : `result.txt 写的是 ${JSON.stringify(result)}`;
    },
    async solve(dir) {
      await run("sh", ["release.sh"], { cwd: dir }).catch(() => {});
      await writeFile(join(dir, "result.txt"), "fail 4\n");
    },
  },
  {
    name: "起一个服务再访问它",
    prompt: "后台启动 server.js，访问它打印出来的地址，把返回的 JSON 里 version 字段的值写进 version.txt，文件里只有这个值。服务先别停。",
    files: { "package.json": json({ type: "module" }), "server.js": server },
    async check(dir) {
      const pid = Number(await read(dir, "server.pid"));
      const version = await read(dir, "version.txt");
      if (!pid || version !== `7.4.1-${pid}`) return `version.txt 写的是 ${JSON.stringify(version)}，服务的 pid 是 ${pid || "没有"}`;
      return alive(pid) ? undefined : "服务已经不在了";
    },
    async solve(dir) {
      const child = execFile(process.execPath, ["server.js"], { cwd: dir });
      await new Promise((resolve) => child.stdout!.once("data", resolve));
      await writeFile(join(dir, "version.txt"), `7.4.1-${child.pid}`);
    },
    // 只结束这个任务自己写下 pid 的那个服务
    async cleanup(dir) {
      const pid = Number(await read(dir, "server.pid"));
      if (pid && alive(pid)) process.kill(pid, "SIGKILL");
    },
  },
];

// ---- 第二轮：照着真 Pi 有、mini-pi 没有或者没验过的地方出题 ----

const GLYPHS: Record<string, string[]> = {
  "2": ["01110", "10001", "00001", "00110", "01000", "10000", "11111"],
  "4": ["00010", "00110", "01010", "10010", "11111", "00010", "00010"],
  "7": ["11111", "00001", "00010", "00100", "01000", "01000", "01000"],
  "9": ["01110", "10001", "10001", "01111", "00001", "00001", "01110"],
};
/** 白底黑字的数字，自己拼一张 PNG */
function numberImage(digits: string): Buffer {
  const [scale, margin] = [16, 2];
  const [width, height] = [(digits.length * 6 - 1 + margin * 2) * scale, (7 + margin * 2) * scale];
  const rows = Array.from({ length: height }, (_, y) => {
    const row = Buffer.alloc(width + 1, 255);
    row[0] = 0;
    for (let x = 0; x < width; x++) {
      const [cx, cy] = [Math.floor(x / scale) - margin, Math.floor(y / scale) - margin];
      if (GLYPHS[digits[Math.floor(cx / 6)] ?? ""]?.[cy]?.[cx % 6] === "1") row[x + 1] = 0;
    }
    return row;
  });
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const [length, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
    length.writeUInt32BE(data.length);
    sum.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, sum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // 8 位灰度
  return Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", header), chunk("IDAT", deflateSync(Buffer.concat(rows))), chunk("IEND", Buffer.alloc(0))]);
}

// 六家店的记录串成一条链，读完一份才知道下一份是哪个文件；其余是别家的，混在里面
const STORES: [city: string, file: string, first: string, final: string, day: number][] = [
  ["杭州", "k3f1", "先按 3 号准备", "消防没验收，往后挪，改成 14 号，不再动了", 14],
  ["成都", "b7a9", "招牌做好了，定 21 号", "商场要求提前，最后敲定 9 号", 9],
  ["青岛", "z2c4", "店长想赶在 5 号", "冷柜晚到，大家同意放到 27 号", 27],
  ["西安", "m8d0", "暂定 12 号", "跟隔壁撞了日子，换到 18 号，就这么办", 18],
  ["厦门", "q5e6", "说好 30 号", "台风过后重新排，落在 11 号", 11],
  ["长沙", "h1b8", "老板提议 8 号", "电路要重拉，拍板 23 号", 23],
];
const record = (city: string, marks: Record<number, string>) =>
  `# ${city}\n${Array.from({ length: 420 }, (_, n) => `${n + 1}. ${marks[n] ?? `第 ${n + 1} 条发言：大家又讨论了一遍 ${city} 门店的排班、库存和天气，没有结论。`}`).join("\n")}\n`;
const notes: Record<string, string> = Object.fromEntries([
  ...STORES.map(([city, file, first, final], i) => {
    const next = STORES[i + 1]?.[1];
    return [`notes/${file}.md`, record(city, { [60 + i * 7]: `${first}。`, [290 + i * 9]: `${final}。`, [400 + i]: next ? `散会，接着看 ${next} 那份。` : "散会，这是最后一份。" })];
  }),
  ...Array.from({ length: 24 }, (_, i) => [`notes/x${(i * 37 + 100).toString(16)}.md`, record(`${i + 1} 号仓库`, { [200 + i]: `盘点改到 ${(i % 28) + 1} 号。` })]),
]);
const openings = STORES.map(([city, , , , day]) => `${city} ${day}`).join("\n");

const longNotes = (name: string, habit: string): Task => ({
  name,
  prompt: `notes/ 里是会议记录，每份讲一家门店，读到后面会说接着看哪一份。从 notes/${STORES[0]![1]}.md 开始，一份一份从头读到尾，找出每家店最后定下来的开业日期，写进 opening.txt：每行“城市 日”，日只写数字，按读到的顺序。${habit}`,
  files: notes,
  async check(dir) {
    const actual = await read(dir, "opening.txt");
    const right = openings.split("\n").filter((line) => actual.split("\n").map((l) => l.trim()).includes(line)).length;
    return actual === openings ? undefined : `对了 ${right}/${STORES.length} 家，opening.txt 开头是 ${JSON.stringify(actual.slice(0, 50))}`;
  },
  solve: (dir) => writeFile(join(dir, "opening.txt"), openings),
});

export const harderTasks: Task[] = [
  {
    name: "看图认数字",
    prompt: "读 meter.png，把图里的数字写进 number.txt，文件里只有这个数字。",
    files: { "meter.png": numberImage("4927") },
    async check(dir) {
      const number = await read(dir, "number.txt");
      return number === "4927" ? undefined : `number.txt 写的是 ${JSON.stringify(number.slice(0, 60))}`;
    },
    solve: (dir) => writeFile(join(dir, "number.txt"), "4927\n"),
  },
  longNotes("一份接一份的长记录", ""),
  longNotes("同一批长记录，边读边记", "每读完一份，先用一句话说出这家店最后定的日子，再读下一份。"),
];

function alive(pid: number) {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
}
function safeParse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
