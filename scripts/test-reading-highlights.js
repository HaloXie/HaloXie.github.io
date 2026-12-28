'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const highlights = require('../plugins/reading-highlights/reading-highlights.js');

function candidate(overrides = {}) {
  return {
    kind: 'paragraph',
    section: 0,
    text: 'A sufficiently complete conclusion that gives readers the central result without rewriting the article.',
    strongText: 'A sufficiently complete conclusion that gives readers the central result',
    ...overrides
  };
}

assert.equal(highlights.isEnabledPreference(null), true, 'missing preference defaults to enabled');
assert.equal(highlights.isEnabledPreference('enabled'), true);
assert.equal(highlights.isEnabledPreference('disabled'), false);
assert.equal(highlights.isEnabledPreference('OFF'), false);

assert.equal(highlights.scoreCandidate(candidate({ strongText: 'Role:' })), null, 'short labels are excluded');
assert.equal(highlights.scoreCandidate(candidate({ strongText: 'tiny' })), null, 'weak strong ratio is excluded');
assert.ok(highlights.scoreCandidate(candidate()) > 0, 'strong-led conclusion is eligible');
assert.ok(highlights.scoreCandidate(candidate({ kind: 'blockquote', strongText: '' })) > 0, 'compact blockquote is eligible');
assert.equal(highlights.scoreCandidate(candidate({ kind: 'blockquote', text: 'Too short.' })), null);

const block = (className) => ({
  tagName: 'BLOCKQUOTE',
  className,
  textContent: candidate().text,
  hasAttribute: () => false,
  querySelector: () => null,
  querySelectorAll: () => []
});
const collected = highlights.collectCandidates({ children: ['prompt-info', 'prompt-warning', ''].map(block) });
assert.equal(collected.candidates.length, 1, 'prompt-* callouts are never highlighted, plain quotes are');

const sameSection =[candidate(), candidate({ text: `${candidate().text} Extra context.` })];
assert.equal(highlights.selectCandidates(sameSection, 20).length, 1, 'each section receives at most one highlight');

const manySections = Array.from({ length: 20 }, (_, section) => candidate({ section }));
assert.equal(highlights.selectCandidates(manySections, 20).length, 3, 'selection respects the 15% density limit');

const hugeArticle = Array.from({ length: 100 }, (_, section) => candidate({ section }));
assert.equal(highlights.selectCandidates(hugeArticle, 100).length, 8, 'selection respects the global cap');

assert.equal(highlights.selectCandidates([candidate()], 0).length, 0, 'no prose blocks means no highlights');

const attributes = new Map();
const fakeButton = {
  dataset: {
    enabledLabel: 'Turn off reading highlights',
    disabledLabel: 'Turn on reading highlights'
  },
  hidden: true,
  setAttribute(name, value) {
    attributes.set(name, value);
  }
};
highlights.syncToggle(fakeButton, false);
assert.equal(attributes.get('aria-pressed'), 'false');
assert.equal(attributes.get('aria-label'), 'Turn on reading highlights');
assert.equal(attributes.get('data-reading-highlights-ready'), '');
assert.equal(fakeButton.hidden, false, 'toggle is revealed only after runtime synchronization');

const handlers = new Map();
const storageValues = new Map();
const controlledButton = {
  ...fakeButton,
  addEventListener(type, handler) { handlers.set(type, handler); },
  removeEventListener(type, handler) { if (handlers.get(type) === handler) handlers.delete(type); }
};
const controlledDoc = {
  documentElement: { dataset: { readingHighlights: 'on' } },
  querySelector(selector) { return selector === '[data-reading-highlights-toggle]' ? controlledButton : { children: [] }; }
};
highlights.init(controlledDoc, {
  getItem(key) { return storageValues.get(key); },
  setItem(key, value) { storageValues.set(key, value); }
});
assert.equal(handlers.size, 1, 'static fallback owns one listener before React takes control');
handlers.get('click')();
assert.equal(controlledDoc.documentElement.dataset.readingHighlights, 'off');
const controller = highlights.takeControl();
assert.equal(controller.enabled, false, 'handoff preserves the current preference');
assert.equal(handlers.size, 0, 'handoff removes the old click listener');
controller.setEnabled(true);
assert.equal(controlledDoc.documentElement.dataset.readingHighlights, 'on');
assert.equal(storageValues.get(highlights.STORAGE_KEY), 'enabled', 'React updates preserve persistence');

const root = path.join(__dirname, '..');
const headSource = fs.readFileSync(path.join(root, '_includes/head.html'), 'utf8');
const bootstrapIndex = headSource.indexOf('data-reading-highlights-bootstrap');
const stylesheetIndex = headSource.indexOf('/plugins/reading-highlights/reading-highlights.css');
assert.ok(bootstrapIndex >= 0 && bootstrapIndex < stylesheetIndex, 'preference bootstrap precedes plugin CSS');
assert.match(headSource, /localStorage\.getItem\('halo:reading-highlights'\)/);
assert.match(headSource, /catch \(_error\) \{\s*enabled = true;/);

const packageJson = require('../package.json');
assert.equal(packageJson.scripts.test, 'npm run test:reading-highlights', 'default npm test runs plugin tests');

console.log('Reading highlights tests passed.');
