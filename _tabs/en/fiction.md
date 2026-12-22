---
layout: page
title: Fiction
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

{% if fiction_posts.size > 0 %}
  <p>You can also browse the same collection on the <a href="{{ '/tags/fiction/' | relative_url }}">fiction tag page</a>.</p>
{% endif %}
