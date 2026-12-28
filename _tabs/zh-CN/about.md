---
# the default layout is 'page'
title: 关于
description: "明昊（Halo Xie）是谁、在做什么，以及第一次来该从哪几篇读起。"
lang: zh-CN
page_id: about
permalink: /about/
icon: fas fa-info-circle
hidden: true
order: 5
---

<div class="project-shelf">
  <header class="project-shelf__intro">
    <p class="project-shelf__eyebrow">ABOUT / HALO XIE</p>
    <p class="project-shelf__lead">你好，我是明昊（Halo Xie）。这里记录我在 Agent 工程上的实践：怎样用测试、规则、版本快照和网关，约束一个输出不确定的模型，让它在真实项目里可靠地干活。文章写清为什么这样选，能公开的配套代码放在下面的开源仓库里。</p>
  </header>

  <section class="project-group" aria-labelledby="about-start-zh">
    <div class="project-group__heading">
      <span>01</span>
      <div>
        <h2 id="about-start-zh">第一次来，从这里读</h2>
        <p>挑了三篇最能代表本站写法的文章，再加一条分阶段的学习路线。</p>
      </div>
    </div>
    <div class="project-grid">
      <a class="project-card" href="{{ '/posts/general/harness-engineering/' | relative_url }}">
        <div class="project-card__topline"><span>工程方法</span></div>
        <h3>Harness Engineering：AI Agent 时代的新工程范式</h3>
        <p class="project-card__summary">模型越强，外围的测试、规则和回滚越重要；也写清什么时候不该这样做。</p>
        <span class="project-card__cta">阅读全文 <span aria-hidden="true">→</span></span>
      </a>
      <a class="project-card" href="{{ '/posts/general/prompt-cache-prefix/' | relative_url }}">
        <div class="project-card__topline"><span>运行时与成本</span><span class="project-card__status project-card__status--active">可交互</span></div>
        <h3>Prompt caching：为什么只改一个 token，后面就不能复用？</h3>
        <p class="project-card__summary">在浏览器里改动提示词的一段，看缓存在哪里停下、哪些 token 要重新计算。</p>
        <span class="project-card__cta">阅读并动手试 <span aria-hidden="true">→</span></span>
      </a>
      <a class="project-card" href="{{ '/posts/general/from-skills-to-abilities/' | relative_url }}">
        <div class="project-card__topline"><span>能力分层</span></div>
        <h3>Skill 让 AI 会做事，Ability 让 AI 会判断</h3>
        <p class="project-card__summary">把散落在提示词里的经验，整理成可以复用、可以检验的判断规则。</p>
        <span class="project-card__cta">阅读全文 <span aria-hidden="true">→</span></span>
      </a>
      <a class="project-card" href="{{ '/learn/' | relative_url }}">
        <div class="project-card__topline"><span>学习路线</span></div>
        <h3>学习路线总览</h3>
        <p class="project-card__summary">按阶段列出阅读顺序，并标出哪些课已经发布。</p>
        <span class="project-card__cta">查看学习路线 <span aria-hidden="true">→</span></span>
      </a>
    </div>
  </section>

  <section class="project-group" aria-labelledby="about-orgs-zh">
    <div class="project-group__heading">
      <span>02</span>
      <div>
        <h2 id="about-orgs-zh">两个开源组织</h2>
        <p>文章里定下的规则，能公开的都写进了这里的代码。</p>
      </div>
    </div>
    <div class="project-grid">
      <a class="project-card" href="https://github.com/cognirail" target="_blank" rel="noopener noreferrer">
        <div class="project-card__topline"><span>GitHub</span><span class="project-card__status project-card__status--active">active</span></div>
        <h3>Cognirail</h3>
        <p class="project-card__summary">约束 Agent 写出的代码：TypeScript、Swift、Python、Go 等语言的严格 lint 基线，以及推送网关 gitGator。</p>
        <span class="project-card__cta">访问 Cognirail <span aria-hidden="true">↗</span></span>
      </a>
      <a class="project-card" href="https://github.com/Justin-Anamnesis" target="_blank" rel="noopener noreferrer">
        <div class="project-card__topline"><span>GitHub</span><span class="project-card__status project-card__status--evolving">evolving</span></div>
        <h3>Justin-Anamnesis</h3>
        <p class="project-card__summary">我自用的 AI 助手 Justin，记录它的规则、能力和记忆怎样跨会话积累。代码暂未公开。</p>
        <span class="project-card__cta">访问 Justin-Anamnesis <span aria-hidden="true">↗</span></span>
      </a>
    </div>
  </section>

  <section class="project-group" aria-labelledby="about-rules-zh">
    <div class="project-group__heading">
      <span>03</span>
      <div>
        <h2 id="about-rules-zh">这里的三条写法</h2>
        <p>每篇文章都按这三条写，读之前就能知道能信到什么程度。</p>
      </div>
    </div>
    <div class="project-grid project-grid--thirds">
      <div class="project-card">
        <h3>未验证的会写明</h3>
        <p class="project-card__summary">方案还没有数据时，开头就写「尚无效果数据」；有了数据再单独写一篇。</p>
      </div>
      <div class="project-card">
        <h3>写清什么时候不该用</h3>
        <p class="project-card__summary">每种做法都交代适用前提，也写出哪些场景用了反而是过度工程。</p>
      </div>
      <div class="project-card">
        <h3>能交给机器检查的就写成代码</h3>
        <p class="project-card__summary">这类规则放进开源仓库的 lint 配置或网关；文章只解释为什么这样定。</p>
      </div>
    </div>
  </section>

  <section class="project-group" aria-labelledby="about-follow-zh">
    <div class="project-group__heading">
      <span>04</span>
      <div>
        <h2 id="about-follow-zh">订阅与联系</h2>
        <p>更新不频繁，通常一个问题想清楚、或一组实验跑完才发。</p>
      </div>
    </div>
    <div class="project-grid project-grid--thirds">
      <a class="project-card" href="{{ '/feed.xml' | relative_url }}">
        <div class="project-card__topline"><span>Atom</span></div>
        <h3>RSS 订阅</h3>
        <p class="project-card__summary">把这个地址加到 RSS 阅读器，就能收到中文新文章。</p>
        <span class="project-card__cta">打开订阅地址 <span aria-hidden="true">→</span></span>
      </a>
      <a class="project-card" href="https://github.com/HaloXie" target="_blank" rel="noopener noreferrer">
        <div class="project-card__topline"><span>GitHub</span></div>
        <h3>@HaloXie</h3>
        <p class="project-card__summary">关注开源项目的更新，也可以在仓库里提 issue。</p>
        <span class="project-card__cta">访问 GitHub <span aria-hidden="true">↗</span></span>
      </a>
      <a class="project-card" href="{{ '/message/' | relative_url }}">
        <div class="project-card__topline"><span>留言</span></div>
        <h3>给我留言</h3>
        <p class="project-card__summary">有问题或想法都可以写下来，用 GitHub 账号登录即可。</p>
        <span class="project-card__cta">去留言 <span aria-hidden="true">→</span></span>
      </a>
    </div>
  </section>
</div>
