---
title: About
description: "Who Halo Xie is, what they work on, and which articles to read first."
lang: en
page_id: about
permalink: /about/
icon: fas fa-info-circle
hidden: true
order: 5
---

<div class="project-shelf">
  <header class="project-shelf__intro">
    <p class="project-shelf__eyebrow">ABOUT / HALO XIE</p>
    <p class="project-shelf__lead">Hi, I'm Halo Xie. This blog records my practice in agent engineering: how tests, rules, release snapshots, and gateways keep a model with uncertain output doing reliable work on real projects. The essays explain why I choose each approach; the code I can publish lives in the open-source repositories below.</p>
  </header>

  <section class="project-group" aria-labelledby="about-start-en">
    <div class="project-group__heading">
      <span>01</span>
      <div>
        <h2 id="about-start-en">New here? Start with these</h2>
        <p>Three essays that best show how this blog works, plus a learning path in stages.</p>
      </div>
    </div>
    <div class="project-grid">
      <a class="project-card" href="{{ '/posts/general/harness-engineering/' | relative_url }}">
        <div class="project-card__topline"><span>Engineering method</span></div>
        <h3>Harness Engineering: A New Engineering Paradigm for the AI Agent Era</h3>
        <p class="project-card__summary">The stronger the model, the more the surrounding tests, rules, and rollbacks matter, and when not to do this at all.</p>
        <span class="project-card__cta">Read the essay <span aria-hidden="true">→</span></span>
      </a>
      <a class="project-card" href="{{ '/posts/general/prompt-cache-prefix/' | relative_url }}">
        <div class="project-card__topline"><span>Runtime and cost</span><span class="project-card__status project-card__status--active">interactive</span></div>
        <h3>Prompt Caching: Why Does Changing One Token Break Reuse After It?</h3>
        <p class="project-card__summary">Change one segment of a prompt in your browser and see where the cache stops and which tokens are recomputed.</p>
        <span class="project-card__cta">Read and try it <span aria-hidden="true">→</span></span>
      </a>
      <a class="project-card" href="{{ '/posts/general/from-skills-to-abilities/' | relative_url }}">
        <div class="project-card__topline"><span>Capability layers</span></div>
        <h3>Skills Teach AI to Do; Abilities Teach AI to Judge</h3>
        <p class="project-card__summary">Turn experience scattered across prompts into judgment rules you can reuse and check.</p>
        <span class="project-card__cta">Read the essay <span aria-hidden="true">→</span></span>
      </a>
      <a class="project-card" href="{{ '/learn/' | relative_url }}">
        <div class="project-card__topline"><span>Learning paths</span></div>
        <h3>All learning paths</h3>
        <p class="project-card__summary">Each path is ordered by stage and shows which lessons are already published.</p>
        <span class="project-card__cta">Open learning paths <span aria-hidden="true">→</span></span>
      </a>
    </div>
  </section>

  <section class="project-group" aria-labelledby="about-orgs-en">
    <div class="project-group__heading">
      <span>02</span>
      <div>
        <h2 id="about-orgs-en">Two open-source organizations</h2>
        <p>The rules set in the essays are written into code here, where it can be published.</p>
      </div>
    </div>
    <div class="project-grid">
      <a class="project-card" href="https://github.com/cognirail" target="_blank" rel="noopener noreferrer">
        <div class="project-card__topline"><span>GitHub</span><span class="project-card__status project-card__status--active">active</span></div>
        <h3>Cognirail</h3>
        <p class="project-card__summary">Guardrails for software written with agents: strict lint baselines for TypeScript, Swift, Python, Go, and more, plus the gitGator push gateway.</p>
        <span class="project-card__cta">Visit Cognirail <span aria-hidden="true">↗</span></span>
      </a>
      <a class="project-card" href="https://github.com/Justin-Anamnesis" target="_blank" rel="noopener noreferrer">
        <div class="project-card__topline"><span>GitHub</span><span class="project-card__status project-card__status--evolving">evolving</span></div>
        <h3>Justin-Anamnesis</h3>
        <p class="project-card__summary">Justin, the AI assistant I use every day: how its rules, abilities, and memory build up across sessions. The code is not public yet.</p>
        <span class="project-card__cta">Visit Justin-Anamnesis <span aria-hidden="true">↗</span></span>
      </a>
    </div>
  </section>

  <section class="project-group" aria-labelledby="about-rules-en">
    <div class="project-group__heading">
      <span>03</span>
      <div>
        <h2 id="about-rules-en">Three writing rules</h2>
        <p>Every essay follows them, so you know how far to trust it before you start.</p>
      </div>
    </div>
    <div class="project-grid project-grid--thirds">
      <div class="project-card">
        <h3>Unverified means labeled</h3>
        <p class="project-card__summary">When a design has no results yet, the essay says so up front; results get their own essay later.</p>
      </div>
      <div class="project-card">
        <h3>Say when not to use it</h3>
        <p class="project-card__summary">Every practice states its preconditions and the cases where it would be over-engineering.</p>
      </div>
      <div class="project-card">
        <h3>If a machine can check it, make it code</h3>
        <p class="project-card__summary">Rules a machine can check go into lint configs or gateways in the open-source repositories; the essay explains why.</p>
      </div>
    </div>
  </section>

  <section class="project-group" aria-labelledby="about-follow-en">
    <div class="project-group__heading">
      <span>04</span>
      <div>
        <h2 id="about-follow-en">Follow and contact</h2>
        <p>Updates are infrequent: usually once a question is thought through or a set of experiments has run.</p>
      </div>
    </div>
    <div class="project-grid project-grid--thirds">
      <a class="project-card" href="{{ '/feed.xml' | relative_url }}">
        <div class="project-card__topline"><span>Atom</span></div>
        <h3>RSS feed</h3>
        <p class="project-card__summary">Add this address to your feed reader to get new English posts.</p>
        <span class="project-card__cta">Open the feed <span aria-hidden="true">→</span></span>
      </a>
      <a class="project-card" href="https://github.com/HaloXie" target="_blank" rel="noopener noreferrer">
        <div class="project-card__topline"><span>GitHub</span></div>
        <h3>@HaloXie</h3>
        <p class="project-card__summary">Follow the open-source projects, or open an issue in a repository.</p>
        <span class="project-card__cta">Visit GitHub <span aria-hidden="true">↗</span></span>
      </a>
      <a class="project-card" href="{{ '/message/' | relative_url }}">
        <div class="project-card__topline"><span>Message</span></div>
        <h3>Leave a message</h3>
        <p class="project-card__summary">Questions or ideas are welcome; sign in with a GitHub account to post.</p>
        <span class="project-card__cta">Leave a message <span aria-hidden="true">→</span></span>
      </a>
    </div>
  </section>
</div>
