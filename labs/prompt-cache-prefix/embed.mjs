// Inlined before runtime.mjs. The blog owns colors and fonts:
// /labs/shared/theme-bridge.js writes the blog mode to <html data-bs-theme>, and
// /labs/shared/theme-bridge.css maps the blog Base variables to --anatomy-*.
const embedded = new URLSearchParams(window.location.search).get('embed') === '1';
const root = document.documentElement;
// Anatomy switches its part palette on body[data-theme]; follow the bridged blog mode.
const syncTheme = () => {
  document.body.dataset.theme = root.getAttribute('data-bs-theme') === 'dark' ? 'dark' : 'light';
};
syncTheme();
new MutationObserver(syncTheme).observe(root, { attributes: true, attributeFilter: ['data-bs-theme'] });
