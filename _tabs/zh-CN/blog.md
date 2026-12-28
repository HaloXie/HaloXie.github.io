---
layout: page
title: Blog
description: "工程实践、对系统的判断和可复用的方法，全部 Blog 文章都在这里。"
lang: zh-CN
page_id: blog
permalink: /blog/
icon: fas fa-pen-nib
order: 0.5
---

{% assign blog_posts = '' | split: '' %}
{% for post in site.posts %}
  {% unless post.hidden or post.tags contains 'research' or post.tags contains 'fiction' %}
    {% assign blog_posts = blog_posts | push: post %}
  {% endunless %}
{% endfor %}

<div class="post-index-intro">
  <p>这里收录工程实践、对系统的判断和可复用的方法。首页只放推荐文章，全部 Blog 文章列在下方。</p>
</div>

{% include post-card-grid.html posts=blog_posts id='blog-post-list' lang='zh-CN' %}
