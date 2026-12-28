// SITE_URL=http://127.0.0.1:4178 PLAYWRIGHT_MODULE=/path/to/playwright/index.mjs node check-site-browser.mts
import assert from 'node:assert/strict';
assert.ok(process.env.PLAYWRIGHT_MODULE, 'Set PLAYWRIGHT_MODULE');
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE);
const base = process.env.SITE_URL || 'http://127.0.0.1:4178';
const browser = await chromium.launch({executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
try {
  const page = await browser.newPage({locale:'zh-CN'});
  const errors: string[] = [];
  page.on('pageerror',(error: Error) => errors.push(error.message));
  page.setDefaultTimeout(9000);
  const novel = '/posts/general/silent-earth/';
  const paired = '/learn/agent-zero-to-one/llm-call-anatomy/';
  const menu = page.locator('.ant-dropdown:not(.ant-dropdown-hidden) [role="menu"]');
  const sidebar = page.locator('#site-sidebar');
  const mobile = page.locator('#sidebar-trigger');
  const resize = (width:number) => page.setViewportSize({width,height:900});
  const focused = (selector:string) => page.waitForSelector(selector + ':focus');
  const checkWidth = async (width:number) => {
    await page.waitForFunction((width:number) => {
      const sidebar = document.querySelector('#site-sidebar');
      if (!sidebar) return false;
      const aside = sidebar.getBoundingClientRect();
      const main = document.querySelector('#main-wrapper')!.getBoundingClientRect();
      return Math.abs(aside.width-width)<1 && main.left >= aside.right && main.right <= innerWidth+1;
    },width);
  };
  for (const scheme of ['light','dark'] as const) {
    await page.emulateMedia({colorScheme:scheme,reducedMotion:scheme==='dark'?'reduce':'no-preference'});
    for (const [path,count] of [
      ['/',2], ['/en/',2], ['/labs/',2],
      ['/learn/agent-zero-to-one/agent-patterns-with-pi/',2],
      ['/en/learn/agent-zero-to-one/agent-patterns-with-pi/',2],
      [paired,2], [novel,1]
    ] as const) {
      await page.goto(base + path);
      const trigger = page.locator('.language-switcher[data-ui="antd"] button');
      await trigger.waitFor();
      assert.equal(await page.locator('html').getAttribute('data-bs-theme'),scheme,path);
      for (const width of [360,768,1200]) {
        await resize(width);
        await (width<850 ? mobile : sidebar).waitFor();
        assert.equal(await mobile.isVisible(),width<850,path+' menu trigger '+width);
        assert.equal(await sidebar.isVisible(),width>=850,path+' sidebar '+width);
        if (width>=850) await checkWidth(240);
        if (width===1200 && (path==='/' || path==='/en/')) {
          const box = await page.locator('#search-trigger').boundingBox();
          const label = await page.locator('.command-search-placeholder').boundingBox();
          const shortcut = await page.locator('.command-search-shortcut').boundingBox();
          assert.ok(label && shortcut && label.x+label.width<=shortcut.x && label.y>=box.y &&
            shortcut.y+shortcut.height<=box.y+box.height, 'search text and shortcut must fit side by side');
        }
        await trigger.click();
        const current = menu.locator('a[aria-current="page"]');
        await current.waitFor();
        await menu.getByRole('menuitem').last().waitFor();
        assert.equal(await menu.getByRole('menuitem').count(),count,path+' language count '+width);
        assert.equal(await current.count(),1,path+' current '+width);
        assert.equal(await current.getAttribute('href'),path,path+' language target');
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),false,path+' overflow '+width);
        await page.keyboard.press('Escape');
        await menu.waitFor({state:'detached'});
        assert.equal(await trigger.getAttribute('aria-expanded'),'false',path+' close '+width);
      }
    }
    const actions = page.locator('#topbar-actions');
    assert.deepEqual(await actions.locator('button').evaluateAll((els:HTMLElement[]) => els.map(el=>el.id)),['reading-highlights-toggle','','search-trigger']);
    const highlight = actions.locator('#reading-highlights-toggle');
    await highlight.click();
    assert.equal(await highlight.getAttribute('aria-pressed'),'false');
    await page.waitForSelector('html[data-reading-highlights="off"]');
    await highlight.click();
    await page.waitForSelector('html[data-reading-highlights="on"]');
    const search = actions.locator('#search-trigger');
    const input = page.locator('#search-input');
    await search.click();
    await focused('#search-input');
    await input.fill('Agent');
    const results = page.locator('#search-results a');
    await results.first().waitFor();
    assert.ok(await results.evaluateAll((links:HTMLAnchorElement[])=>links.every(a=>!a.pathname.startsWith('/en/'))));
    await input.press('ArrowDown');
    await focused('#search-results a');
    await page.keyboard.press('ArrowUp');
    await focused('#search-input');
    await input.press('Escape');
    await focused('#search-trigger');
    await resize(360);
    await mobile.waitFor();
    await page.keyboard.press('Control+k');
    await focused('#search-input');
    assert.equal(await input.inputValue(),'');
    await input.fill('zzqxqnonexistent');
    await page.getByText('没有找到结果。',{exact:true}).waitFor();
    await input.press('Escape');
    await focused('#search-trigger');
    await resize(1200);
    await page.locator('#toc a').first().waitFor();
    assert.equal(await page.locator('#toc a').count(),6);
    const groups = page.locator('header .post-meta > *');
    const bounds = await groups.evaluateAll((els:HTMLElement[])=>els.map(el=>el.getBoundingClientRect()));
    assert.equal(bounds.length,2);
    for (const [i,rect] of bounds.entries()) {
      if (i) assert.ok(rect.top >= bounds[i-1].bottom || rect.left - bounds[i-1].right >= 8,'metadata groups touch');
    }
    await resize(1199);
    await page.locator('#toc-solo-trigger').click();
    assert.equal(await page.locator('#toc-popup[open] a').count(),6);
    await page.keyboard.press('Escape');
    await focused('#toc-solo-trigger');
    await resize(849);
    await mobile.click();
    await page.locator('.ant-drawer:focus-within #site-mobile-navigation').waitFor();
    await page.locator('.ant-drawer #mode-toggle').waitFor();
    assert.equal(await page.locator('.ant-drawer a[href="/message/"]').count(),1);
    assert.equal(await page.locator('.ant-drawer a[href="/feed.xml"]').count(),1);
    await page.keyboard.press('Escape');
    await page.waitForSelector('#sidebar-trigger[aria-expanded="false"]');
    await focused('#sidebar-trigger');
    await resize(850);
    await checkWidth(240);
    await sidebar.getByRole('button',{name:'收起导航'}).press('Enter');
    await checkWidth(64);
    await sidebar.locator('.sidebar-nav .ant-menu-inline-collapsed').waitFor();
    const icons = sidebar.locator('.ant-menu-item-icon');
    assert.ok(await icons.count()>0);
    assert.equal(await icons.count(),await sidebar.locator('[role="menuitem"]').count());
    assert.ok(await icons.evaluateAll((els:HTMLElement[])=>els.every(el=> {
      const rect=el.getBoundingClientRect();
      return rect.width>0 && rect.left>=0 && rect.right<=64 && (el instanceof HTMLImageElement || getComputedStyle(el,'::before').content!=='none');
    })));
    await page.reload();
    await checkWidth(64);
    await sidebar.getByRole('button',{name:'展开导航'}).click();
    await checkWidth(240);
    await resize(1200);
    await page.locator('#toc a').first().waitFor();
  }
  await resize(360);
  await mobile.click();
  await page.locator('.ant-drawer #mode-toggle').click();
  await menu.getByRole('menuitem',{name:'浅色',exact:true}).click();
  await page.waitForSelector('html[data-bs-theme="light"]');
  await resize(1200);
  await sidebar.waitFor();
  assert.equal(await page.locator('.ant-drawer').count(),0);
  await page.locator('#mode-toggle').click();
  await menu.getByRole('menuitem',{name:'深色',exact:true}).click();
  await page.waitForSelector('html[data-bs-theme="dark"]');
  await page.goto(base+'/en/');
  await page.route('**/pagefind/pagefind.js',(route:any) => route.abort(),{times:1});
  await page.locator('#search-trigger.ant-btn').click();
  await page.locator('#search-input').fill('Agent');
  await page.getByRole('button',{name:'Retry',exact:true}).click();
  const english = page.locator('#search-results a');
  await english.first().waitFor();
  assert.ok(await english.evaluateAll((links:HTMLAnchorElement[])=>links.every(a=>a.pathname.startsWith('/en/'))));
  await page.route('https://cdn.jsdelivr.net/npm/antd@6.5.0/dist/antd.min.js',(route: any) => route.abort());
  await page.goto(base + novel);
  assert.equal(await page.locator('[data-ui="antd"]').count(),0);
  await page.locator('#sidebar nav a').first().waitFor();
  assert.equal(await page.locator('.language-switcher a.language-link').count(),1);
  assert.equal(await page.locator('.language-trigger').getAttribute('href'),novel);
  await resize(360);
  await mobile.click();
  await page.locator('body[sidebar-display] #sidebar nav a').first().waitFor();
  await page.keyboard.press('Escape');
  await focused('#sidebar-trigger');
  assert.equal(await page.locator('body[sidebar-display]').count(),0);
  await page.goto(base + paired);
  await page.locator('.language-trigger').click();
  await page.waitForURL(base+'/en'+paired);
  const lab = await browser.newPage({viewport:{width:1200,height:820}});
  lab.setDefaultTimeout(15000);
  lab.on('pageerror',(error:Error)=>errors.push(error.message));
  for (const slug of ['depth-of-field','gradient-descent','guess-exif','camera-exploded']) {
    await lab.goto(base+'/labs/'+slug+'/');
    const back = lab.getByRole('link',{name:'返回实验室'});
    assert.equal(await back.evaluate((a:HTMLAnchorElement)=>a.pathname),'/labs/');
  }
  await lab.getByRole('button',{name:'按下快门'}).click();
  const photo = lab.locator('.ph-card:not(.developing) canvas');
  await photo.waitFor();
  assert.equal(await photo.count(),1);
  assert.ok(await photo.evaluate((canvas:HTMLCanvasElement)=>{
    const ctx=canvas.getContext('2d')!;
    const pixels=ctx.getImageData(0,0,canvas.width,canvas.height).data;
    return pixels.some((value,index)=>index%4===0 && value!==pixels[0]);
  }),'captured photo should have visible detail');
  await photo.click();
  await lab.locator('.kit-modal canvas').waitFor();
  await lab.close();
  assert.deepEqual(errors,[]);
  console.log('PASS: bilingual home/labs/posts, navigation, highlights, search and retry, language, TOC, themes, reduced motion, focus, CDN fallback.');
} finally { await browser.close(); }
