// 解析还没收完的 JSON，只给界面预览用。要执行工具时，用 JSON.parse 解析完整文本。
const LITERALS: [string, unknown][] = [["true", true], ["false", false], ["null", null]];
const NUMBER = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/;

/** 读到哪算哪：没收完的字符串、对象、数组按已有内容返回；还没有值就返回 undefined。从不抛错 */
export function parsePartialJson(text: string): unknown {
  let at = 0;
  const skip = () => {
    while (at < text.length && " \t\r\n".includes(text[at]!)) at++;
  };

  function value(): unknown {
    skip();
    if (text[at] === "{") return object();
    if (text[at] === "[") return array();
    if (text[at] === '"') return string().value;
    const start = at;
    while (at < text.length && !' \t\r\n,:{}[]"'.includes(text[at]!)) at++;
    const token = text.slice(start, at);
    const literal = LITERALS.find(([word]) => token && word.startsWith(token));
    // 只写了一半的 1. 或 1e 不算数，等下一段
    return literal ? literal[1] : NUMBER.test(token) ? Number(token) : undefined;
  }

  function string(): { value: string; closed: boolean } {
    const start = at++;
    while (at < text.length && text[at] !== '"') at += text[at] === "\\" ? 2 : 1;
    if (at < text.length) return { value: decode(text.slice(start, ++at)), closed: true };
    at = text.length;
    return { value: decode(`${text.slice(start).replace(/(?<!\\)((?:\\\\)*)\\(?:u[\da-fA-F]{0,3})?$/, "$1")}"`), closed: false };
  }

  function object() {
    const result: Record<string, unknown> = {};
    at++;
    while (true) {
      skip();
      if (text[at] === ",") at++;
      skip();
      if (text[at] !== '"') break;
      const key = string();
      skip();
      // 键没收完，或者值还没开始，就先不显示这一项
      if (!key.closed || text[at] !== ":") break;
      at++;
      const item = value();
      if (item === undefined) break;
      // 直接赋值时，"__proto__" 会改掉原型
      Object.defineProperty(result, key.value, { value: item, writable: true, enumerable: true, configurable: true });
    }
    if (text[at] === "}") at++;
    return result;
  }

  function array() {
    const result: unknown[] = [];
    at++;
    while (true) {
      skip();
      if (text[at] === ",") at++;
      const item = value();
      if (item === undefined) break;
      result.push(item);
    }
    if (text[at] === "]") at++;
    return result;
  }

  return value();
}

function decode(quoted: string): string {
  try {
    return JSON.parse(quoted);
  } catch {
    // 模型偶尔写出裸换行或 \d 这种非法转义，预览时原样显示
    return quoted.slice(1, -1);
  }
}
