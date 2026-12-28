// 网关可能把请求转给别的模型。第 05–09 课的真模型实验引入这个文件，退出时打印响应里的 model 字段。
const { LLM_BASE_URL } = process.env;
const served = new Map<string, number>();
const original = globalThis.fetch;

if (LLM_BASE_URL) {
  globalThis.fetch = async (input, init) => {
    const response = await original(input, init);
    if (String(input).startsWith(LLM_BASE_URL) && response.ok) {
      const asked = String(JSON.parse(String(init?.body)).model).split("/").at(-1);
      const record = (body: string) => {
        const line = `请求 ${asked}，响应 model：${/"model":\s*"([^"]+)"/.exec(body)?.[1] ?? "没有这个字段"}`;
        served.set(line, (served.get(line) ?? 0) + 1);
      };
      // 中途取消的请求读不完，不计入
      response.clone().text().then(record, () => {});
    }
    return response;
  };
  process.on("exit", () => {
    console.log("\n实际由谁回答");
    for (const [line, count] of served) console.log(`  ${line} ×${count}`);
  });
}
