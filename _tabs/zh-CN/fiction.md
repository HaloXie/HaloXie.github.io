---
layout: page
title: 小说
lang: zh-CN
page_id: fiction
permalink: /fiction/
icon: fas fa-feather-pointed
order: 1.1
---

{% assign fiction_posts = site.tags.fiction | where: "lang", "zh-CN" %}

<div class="post-index-intro">
  <p>这里收录结合实验、技术和未来设想创作的小说。故事中的虚构部分会在正文中标明，原始实验和公开资料仍以各自来源为准。</p>
</div>

{% include post-card-grid.html posts=fiction_posts id='fiction-post-list' lang='zh-CN' %}

{% if fiction_posts.size > 0 %}
  <p>也可以在<a href="{{ '/tags/fiction/' | relative_url }}">fiction 标签页</a>查看这些文章。</p>
{% endif %}
