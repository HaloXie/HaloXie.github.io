import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

// 宽度只有一个来源：页宽在 _sass/custom/_base.scss，块一律铺满所在的栏。
const ROOT = new URL('../../', import.meta.url).pathname;
const read = (file) => readFileSync(ROOT + file, 'utf8');
const glob = (patterns) => globSync(patterns, { cwd: ROOT });

test('样式里不写死自己的 max-width', () => {
  const files = glob(['assets/css/*.scss', '_sass/custom/*.scss', 'labs/*/*.css', 'labs/*/*.scss']);
  assert.ok(files.length > 10);
  for (const file of files) {
    read(file).split('\n').forEach((line, index) => {
      const own = line.replace(/@(media|container)[^{]*/g, '').match(/max-width:\s*[\d.]+(rem|px|em|ch)/);
      assert.ok(!own, `${file}:${index + 1} ${own?.[0]}：去掉它，让块铺满所在的栏；要改页宽就改 --page-width`);
    });
  }
});

test('每个实验用共用顶栏，长页还要引用共用外壳', () => {
  const labs = glob(['labs/*/index.html']);
  assert.ok(labs.length >= 12);
  for (const file of labs) {
    const html = read(file);
    assert.match(html, /class="lab-nav"/, `${file} 没有共用顶栏`);
    assert.doesNotMatch(html, /<main[\s>][\s\S]*class="lab-nav"/, `${file} 的顶栏写在 <main> 里，会和内容错位；移到外面`);
    assert.match(html, /\/labs\/shared\/theme-bridge\.css/, `${file} 没有引用 theme-bridge.css`);
    // 3D 场景和 gitGator 实验台占满整屏，其余带 <main> 的都是长页
    if (!/<main[\s>]/.test(html) || file.includes('gitgator')) continue;
    assert.match(html, /<body class="lab-page[ "]/, `${file} 是长页，body 要加 lab-page`);
    assert.match(html, /\/labs\/shared\/lab-page\.css/, `${file} 没有引用 lab-page.css`);
  }
});
