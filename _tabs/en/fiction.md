---
layout: page
title: Fiction
description: "Stories built on experiments, technology, and imagined futures, with the fictional parts marked in the text."
lang: en
page_id: fiction
permalink: /fiction/
icon: fas fa-feather-pointed
order: 1.1
---

{% assign fiction_posts = site.tags.fiction | where: "lang", "en" %}

<div class="post-index-intro">
  <p>This section collects fiction built from experiments, technology, and future-facing ideas. Fictional additions are identified in each article, while the original experiments remain the source of record.</p>
</div>

{% include post-card-grid.html posts=fiction_posts id='fiction-post-list' lang='en' %}

{% if fiction_posts.size == 0 %}
  <p>Nothing here has been translated yet. The stories are available <a {% static_href %}href="/fiction/"{% endstatic_href %} hreflang="zh-CN">in Chinese</a>.</p>
{% endif %}
