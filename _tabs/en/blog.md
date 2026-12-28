---
layout: page
title: Blog
description: "Engineering practice, system decisions, and reusable methods: every Blog article in one place."
lang: en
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
  <p>This is the full stream of engineering practice, system decisions, and reusable methods. The home page keeps only recommended reading.</p>
</div>

{% include post-card-grid.html posts=blog_posts id='blog-post-list' lang='en' %}
