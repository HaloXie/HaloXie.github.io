// 让 lab 页面跟随博客明暗。普通 <script>，放在 <head> 里、skill 的 scheme.js 之前。
// 嵌入博客文章（同源 iframe）时跟父页面的 data-bs-theme；独立打开时读 Chirpy 存的 localStorage.theme，没有就跟系统。
// 结果写到本页 <html data-bs-theme>（博客 Base 变量据此切换）和 data-exploded-theme（exploded kit 据此切换）。
(() => {
  const root = document.documentElement;
  const media = matchMedia('(prefers-color-scheme: dark)');
  let parentRoot = null;
  try {
    parentRoot = window.frameElement ? window.parent.document.documentElement : null;
  } catch {
    parentRoot = null; // 跨域父页面读不到，按独立页处理
  }
  const pick = (v) => (v === 'light' || v === 'dark' ? v : null);
  const resolve = () =>
    pick(parentRoot?.getAttribute('data-bs-theme')) ?? pick(localStorage.getItem('theme')) ?? (media.matches ? 'dark' : 'light');
  const apply = () => {
    const mode = resolve();
    root.setAttribute('data-bs-theme', mode);
    root.dataset.explodedTheme = mode;
    // anatomy 的实物图按 body[data-theme] 换零件配色
    if (document.body?.classList.contains('iso')) document.body.dataset.theme = mode;
  };
  apply();
  media.addEventListener('change', apply);
  addEventListener('storage', (e) => { if (e.key === 'theme') apply(); });
  if (parentRoot) new MutationObserver(apply).observe(parentRoot, { attributes: true, attributeFilter: ['data-bs-theme'] });

  const params = new URLSearchParams(location.search);
  if (params.get('embed') === '1') root.dataset.embed = 'true';
  const english = params.get('lang') === 'en' || location.pathname.startsWith('/en/');
  addEventListener('DOMContentLoaded', () => {
    apply();
    // 英文页的顶栏要回英文列表、去英文文章
    if (english) for (const link of document.querySelectorAll('.lab-nav a')) {
      const path = link.pathname;
      const back = path === '/labs/';
      if (!back && !/^\/(posts|learn)\//.test(path)) continue;
      link.href = `/en${path}`;
      link.textContent = back ? '← Back to Labs' : 'Read the article';
      link.removeAttribute('aria-label');
    }
    // 平面实验嵌入文章时，iframe 跟着内容高度走：答题前短，答完变长。
    // 量 main，不量 document.scrollHeight：后者不会小于 iframe 自己的高度。
    if (parentRoot && document.body.classList.contains('lab-page')) {
      const main = document.querySelector('main');
      new ResizeObserver(() => { window.frameElement.style.height = `${Math.ceil(main.getBoundingClientRect().height)}px`; }).observe(main);
    }
  });
})();
