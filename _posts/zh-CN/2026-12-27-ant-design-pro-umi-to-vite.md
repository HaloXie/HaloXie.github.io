---
title: "把 Ant Design Pro 从 umi 换到 Vite：页面不动，只换地基"
description: "想用 Ant Design Pro 的页面，又想要普通的 Vite 和 React Router。这篇给出完整的替换对照、关键代码，以及四个测试全过却仍然和原来不一样的地方。"
date: 2026-12-27 11:55:00 +0800
lang: zh-CN
lang-exclusive: [zh-CN]
image:
  path: /assets/img/ant-design-pro-umi-to-vite/cover.webp
  alt: 一座彩色模块化房子被两个千斤顶微微托起，旧的橙色地基被抽走，更轻的蓝色地基推了进来
translation_status: pending
page_id: ant-design-pro-umi-to-vite
permalink: /posts/general/ant-design-pro-umi-to-vite/
categories: [Tools]
tags: [ant-design-pro, umi, vite, react-router, frontend, migration]
toc: true
---

[Ant Design Pro](https://github.com/ant-design/ant-design-pro) 有我想要的后台页面：登录、列表、表单、图表、个人中心，还有 8 种语言的翻译。它底层用的是 umi，路由、布局、国际化、请求、mock 都由框架包办。

这次把地基换成两样通用的东西：Vite 负责构建，React Router 负责路由。遇到问题直接查它们各自的文档，中间不隔一层框架约定。

两条常见的路都不理想。从空的 Vite 项目开始，把页面一个个搬过来，搬到最后和上游完全对不上，以后没法跟着升级。直接在 umi 上改，又还是 umi。

我走的是第三条：**页面尽量一个字不动，只把 umi 提供的那几样东西重写一遍。**

结果是 9 个小文件，一共 758 行，里面还包括一个测试。下面是具体做法。模板仓还没有公开，所以关键代码直接放在文章里。

## 第一步：原样提交一份上游代码

动手之前，先把上游某一次提交的代码原封不动放进新仓，单独提交一次，再把那个提交号记进文档。我用的是 [`e798bb6`](https://github.com/ant-design/ant-design-pro/tree/e798bb69c027ceb07e40706f7e1a64625fde33a8)。

很多人会跳过这一步，直接边搬边改。但有了它，后面两个问题才答得出来：

- 我到底改了什么？和第一次提交比较。
- 上游更新了什么？拿这个提交号和上游新版本比较。

## 第二步：弄清 umi 到底替你做了什么

页面里从 `@umijs/max` 引入的东西，加上配置文件，就是全部要替换的清单：

| umi 提供的 | 换成 |
| --- | --- |
| 构建 | Vite 8 |
| `config/routes.ts` 路由表 | 路由表保留，转成 React Router 的格式 |
| 布局插件 | 用同一张路由表生成 ProLayout 的菜单 |
| `useModel('@@initialState')` | 自己写的 `useInitialState()` |
| 国际化插件 | react-intl |
| `request` | 基于 axios 重写，参数保持一致 |
| mock 文件 | MSW 的 handler，挂在 Vite 开发服务器上 |
| openapi 插件 | orval |

重写的部分全部放进 `src/runtime/`。这是整个迁移里最重要的一条约定：**和 umi 的差异只能出现在这个目录里，页面只改 `import` 那一行。**遇到行为不一致，也在这里修，不在页面里绕过去。

守住这一条，页面文件的路径和内容就和上游对得上，以后能逐个文件比较。换完运行时、测试第一次全部通过时，整个页面目录只改了 47 个文件，增加 182 行、删除 199 行，其中一大半是 mock 文件。

## 三处关键代码

### 路由表不用改写

umi 的路由表用字符串指定页面，比如 `component: './user/login'`。Vite 不认这种写法，但它能一次列出所有页面文件：

```tsx
const pages = import.meta.glob([
  '../pages/**/*.tsx',
  '!../pages/**/*.test.tsx',
  '!../pages/**/components/**',
]);

const loadPage = (component: string) => {
  const base = `../pages/${component.replace(/^\.\//, '')}`;
  const load = pages[`${base}.tsx`] ?? pages[`${base}/index.tsx`];
  if (load === undefined) {
    throw new Error(`config/routes.ts: no page found for component '${component}'`);
  }
  const Page = lazy(load);
  return <Suspense fallback={<Loading />}><Page /></Suspense>;
};
```

_为了好读，省去了类型标注。_

按字符串去找对应的文件，找不到就报错，并说清是哪一行写错了。页面仍然按需加载，原来的路由表继续用。

### mock 放在服务器里，不放在浏览器里

MSW 常见的用法是在浏览器里装一个 Service Worker 来拦截请求。这里我换了个位置，写成 Vite 插件，由开发服务器直接返回响应：

```ts
server.middlewares.use((req, res, next) => {
  if (req.url?.startsWith('/api/') !== true) {
    next();
    return;
  }
  // 读出 mock/index.ts 里的 handlers，交给 msw 的 getResponse 得到响应
});
```

原因是测试。Playwright 除了操作页面，也会直接从 Node 里发请求；浏览器里的拦截器管不到那些请求。放在服务器上，页面、测试脚本和 `curl` 看到的是**同一份数据**，这也正是 umi 原来的行为。

### 请求函数保持原来的参数

页面里到处是 `request('/api/currentUser', { method: 'GET' })`。只要新的 `request` 接受同样的参数，这些地方就只用改 `import`。要保留的细节有这几个：`skipErrorHandler`、`getResponse`，以及单次请求传入的拦截器。这类拦截器用完要记得移除，否则会影响后面所有请求。

## 测试全过了，还是有四处不一样

换完当天，单元测试和端到端测试都通过了。后来仍然找出四处问题，没有一处是测试发现不了的难题，只是**没有人想到要测**。

**空链接冒出来了。**工作台上有六个快捷入口没有填地址。umi 的 `Link` 在地址为空时什么都不显示，React Router 的会照常画出来，于是页面上多出六个点了没用的链接。补一个自己的 `Link`，再给它写上测试：

```tsx
export const Link = (props: LinkProps) => {
  const path = typeof props.to === 'string' ? props.to : props.to.pathname;
  return path === undefined || path === '' ? null : <RouterLink {...props} />;
};
```

**禁用浏览器存储时，整个页面打不开。**语言偏好存在 `localStorage` 里。用户禁用了存储，一读就抛错，应用起不来。umi 会先检查 `navigator.cookieEnabled`，我漏掉了。

**开发环境的代理不生效。**我在代码里写死了开发模式不启用代理。模板里那段配置本来就是注释掉的，所以谁也看不出来，直到有人取消注释。

**只在 CI 上失败的测试。**Vite 会提前打包依赖，打包途中发现漏了一个，就重新加载页面，正在跑的测试随之中断。本机有缓存，永远遇不到；CI 每次都从零开始，10 个测试文件只跑完 3 个。解决办法是把运行时才引入的依赖，逐个写进 `optimizeDeps.include`。

中间两处是请另一个模型对照 umi 源码审查时发现的。这给我一个提醒：迁移时只问“现在能不能跑”不够，还要问**“原来的框架在这里悄悄做了什么”**。测试是照着我知道的行为写的，我不知道的，它也不知道。

## 代价

- **上游更新要手工移植。**好在页面路径没变，可以逐个文件对照，但仍然要人来做。
- **有些功能没有了。**比如 umi 能把真实接口的响应录下来当 mock，这里没有对应的东西。
- **那 758 行归我维护。**它们很短，但出了问题没有社区帮忙修。

## 你需要这么做吗

如果你已经在用 umi，而且用得顺手，没有理由换。它替你做的那些事，正是这篇文章里要一样样补回来的。

如果你和我一样，想要 Pro 的页面，又想要 Vite，可以先花十分钟估一下工作量：

```sh
grep -rhoE "import .* from '@umijs/max'" src | sort | uniq -c | sort -rn
```

结果里列出来的每一个名字，都是你要自己写的东西。只有 `Link`、`request`、`useIntl` 这几样，一两天能做完；如果还大量用了 `useModel` 管理业务状态，先想好拿什么来代替，再动手。
