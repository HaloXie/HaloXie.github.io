---
title: Open Source
description: Open-source infrastructure in progress.
lang: en
page_id: projects
permalink: /projects/
icon: fas fa-code-branch
order: 1.5
---

{% assign projects = site.data.projects %}

<div class="project-shelf">
  <header class="project-shelf__intro">
    <p class="project-shelf__eyebrow">BUILD LOG / OPEN SOURCE</p>
    <p class="project-shelf__lead">Essays record the judgment; repositories make it executable. This shelf holds projects that are still growing, whatever their star count.</p>
    <a class="project-shelf__profile" href="https://github.com/cognirail" target="_blank" rel="noopener noreferrer">
      Explore Cognirail on GitHub <span aria-hidden="true">↗</span>
    </a>
  </header>

  <section class="project-group" aria-labelledby="building-title-en">
    <div class="project-group__heading">
      <span>01</span>
      <div>
        <h2 id="building-title-en">Now building</h2>
        <p>The clearest code-level expressions of my current work.</p>
      </div>
    </div>
    <div class="project-grid">
      {% for product in site.data.products %}
        {% assign locale = product.locales.en %}
        {% assign url = '/projects/' | append: product.id | append: '/' | relative_url %}
        {% assign version = 'v' | append: product.version %}
        {% include project-card.html name=product.name label='npm' status='active' status_label=version summary=locale.summary note='Try a push in the browser before you install anything.' url=url cta='Product page, manual, and live lab' npm=product.npm %}
      {% endfor %}
      {% for project in projects %}
        {% assign locale = project.locales.en %}
        {% include project-card.html name=project.repo label=project.language status=project.status summary=locale.summary note=locale.note url=project.url cta='View repository' external=true npm=project.npm %}
      {% endfor %}
    </div>
  </section>
</div>
