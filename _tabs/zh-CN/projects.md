---
title: 开源项目
description: 正在建设的开源基础设施。
lang: zh-CN
page_id: projects
permalink: /projects/
icon: fas fa-code-branch
order: 1.5
---

{% assign projects = site.data.projects %}

<div class="project-shelf">
  <header class="project-shelf__intro">
    <p class="project-shelf__eyebrow">BUILD LOG / OPEN SOURCE</p>
    <p class="project-shelf__lead">文章记录判断，仓库负责让判断落地。这里不按 star 排名，只收录仍在生长的项目。</p>
    <a class="project-shelf__profile" href="https://github.com/cognirail" target="_blank" rel="noopener noreferrer">
      在 GitHub 上看 Cognirail <span aria-hidden="true">↗</span>
    </a>
  </header>

  <section class="project-group" aria-labelledby="building-title-zh">
    <div class="project-group__heading">
      <span>01</span>
      <div>
        <h2 id="building-title-zh">正在建设</h2>
        <p>当前工作与思考最直接的代码出口。</p>
      </div>
    </div>
    <div class="project-grid">
      {% for product in site.data.products %}
        {% assign locale = product.locales['zh-CN'] %}
        {% assign url = '/projects/' | append: product.id | append: '/' | relative_url %}
        {% assign version = 'v' | append: product.version %}
        {% include project-card.html name=product.name label='npm' status='active' status_label=version summary=locale.summary note='可以先在浏览器里试一次推送，再决定装不装。' url=url cta='产品页、手册与在线实验' npm=product.npm %}
      {% endfor %}
      {% for project in projects %}
        {% assign locale = project.locales['zh-CN'] %}
        {% include project-card.html name=project.repo label=project.language status=project.status summary=locale.summary note=locale.note url=project.url cta='查看仓库' external=true npm=project.npm %}
      {% endfor %}
    </div>
  </section>
</div>
