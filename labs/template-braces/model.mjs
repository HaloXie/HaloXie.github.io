// 同一段模板，两种处理。loose() 是常见的一行正则替换；strict() 照 PromptWeave 的解析、检查和渲染代码移植，规则和报错文字都没改。
export const TEMPLATE = String.raw`请用{{grade}}学生听得懂的话解答：{{question}}
分数统一写成 \frac{a}{b} 的形式。`;
export const VALUES = { grade: '五年级', question: '3/4 + 1/8 等于多少？' };
/** 声明过的变量，两个都必填。 */
export const INPUTS = Object.keys(VALUES);

/** 把 {{question}} 换成别的写法。 */
export const PRESETS = [
  { id: 'right', written: '{{question}}', label: '写对的' },
  { id: 'typo', written: '{{questoin}}', label: '字母写反' },
  { id: 'unclosed', written: '{{question}', label: '右边少一个' },
  { id: 'single', written: '{question}', label: '两边各少一个' },
  { id: 'space', written: '{{question 1}}', label: '名字带空格' },
].map((preset) => ({ ...preset, template: TEMPLATE.replace('{{question}}', preset.written) }));

/** 认得的就换，没有值就换成空，其余原样留下。返回片段，空掉的位置才能标出来。 */
export function loose(template, values = VALUES) {
  return template.split(/(\{\{\s*\w+\s*\}\})/).map((piece, index) => {
    if (index % 2 === 0) return { kind: 'text', text: piece };
    const name = piece.slice(2, -2).trim();
    return Object.hasOwn(values, name) ? { kind: 'value', name, text: values[name] } : { kind: 'blank', name, text: '' };
  }).filter(({ kind, text }) => kind !== 'text' || text !== '');
}
export const textOf = (parts) => parts.map(({ text }) => text).join('');

const INPUT_NAME = /^[A-Za-z_]\w{0,63}$/;
const SNIPPET_CODE = /^[A-Za-z0-9][\w.-]{0,99}$/;
const LITERAL_HINT = String.raw`要写普通文本的 {{，前面加反斜杠：\{{`;

function nextOpening(body, from) {
  const found = body.slice(from).search(/\\?\{\{/);
  return found === -1 ? body.length : from + found;
}

export function parseTemplate(body) {
  const parts = [];
  const errors = [];
  let text = '';
  const flush = () => {
    if (text !== '') parts.push({ kind: 'text', text });
    text = '';
  };
  let index = 0;
  while (index < body.length) {
    if (body.startsWith(String.raw`\{{`, index)) {
      text += '{{';
      index += 3;
      continue;
    }
    if (!body.startsWith('{{', index)) {
      text += body.charAt(index);
      index += 1;
      continue;
    }
    const close = body.indexOf('}}', index + 2);
    const next = nextOpening(body, index + 2);
    if (close === -1 || next < close) {
      // 从下一个 {{ 接着读，少一个 }} 只算一处错，不连累后面的变量
      const start = body.slice(index, Math.min(next, index + 20));
      errors.push({ offset: index, message: `{{ 没有配对的 }}：${start}；${LITERAL_HINT}` });
      text += body.slice(index, next);
      index = next;
      continue;
    }
    const inner = body.slice(index + 2, close).trim();
    const placeholder = body.slice(index, close + 2);
    if (inner.startsWith('>')) {
      const code = inner.slice(1).trim();
      if (SNIPPET_CODE.test(code)) {
        flush();
        parts.push({ kind: 'snippet', code, offset: index });
      } else {
        errors.push({ offset: index, message: `${placeholder} 里的 Snippet 代码格式不对：只能用字母、数字、_ . -，以字母或数字开头` });
        text += placeholder;
      }
    } else if (INPUT_NAME.test(inner)) {
      flush();
      parts.push({ kind: 'variable', name: inner, offset: index });
    } else {
      errors.push({ offset: index, message: `${placeholder} 不是合法的变量名：只能用字母、数字、_，不以数字开头；${LITERAL_HINT}` });
      text += placeholder;
    }
    index = close + 2;
  }
  flush();
  return { parts, errors };
}

/** 诊断的顺序与原代码一致：语法、没声明的变量、没选版本的 Snippet、没用到的输入。只有 error 会拦下。 */
export function strict(template, values = VALUES) {
  const { parts, errors } = parseTemplate(template);
  const variables = parts.filter(({ kind }) => kind === 'variable');
  const used = new Set(variables.map(({ name }) => name));
  const diagnostics = [
    ...errors.map((error) => ({ severity: 'error', code: 'template_syntax', ...error })),
    ...variables.filter(({ name }) => !INPUTS.includes(name))
      .map(({ name, offset }) => ({ severity: 'error', code: 'undeclared_variable', offset, message: `{{${name}}} 没有在输入里声明` })),
    ...parts.filter(({ kind }) => kind === 'snippet')
      .map(({ code, offset }) => ({ severity: 'error', code: 'snippet_missing', offset, message: `Snippet ${code} 还没有选版本` })),
    ...INPUTS.filter((name) => !used.has(name))
      .map((name) => ({ severity: 'warning', code: 'unused_input', name, message: `输入 ${name} 没有在正文或引用的 Snippet 里用到` })),
  ];
  if (diagnostics.some(({ severity }) => severity === 'error')) return { ok: false, diagnostics };
  return {
    ok: true,
    diagnostics,
    sent: parts.map((part) => (part.kind === 'text' ? part : { kind: 'value', name: part.name, text: values[part.name] })),
  };
}

/** 第几行第几个字，都从 1 数。 */
export function position(template, offset) {
  const before = template.slice(0, offset).split('\n');
  return { line: before.length, column: before.at(-1).length + 1 };
}
