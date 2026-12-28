// 发请求，把 text/event-stream 拆成一个个 JSON 对象。两家接口共用。
export async function* postEvents(url: string, headers: Record<string, string>, body: unknown, signal?: AbortSignal): AsyncGenerator<any> {
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
    signal,
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}: ${(await response.text()).slice(0, 500)}`);
  if (!response.body) throw new Error("响应没有正文");

  let buffer = "";
  // stream: true 会留住被切成两半的汉字，等下一段到了再解码
  const decoder = new TextDecoder();
  for await (const bytes of response.body) {
    buffer += decoder.decode(bytes, { stream: true });
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop()!;
    for (const line of lines) {
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (data === "[DONE]") return;
      if (data) yield JSON.parse(data);
    }
  }
}
