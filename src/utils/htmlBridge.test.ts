import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { injectHtmlBridge, parseBridgeScoreMessage } from './htmlBridge.ts';
import {
  rawTextToBlogMarkdown,
  semanticHtmlToBlogMarkdown,
} from '../../server/docParser.ts';

describe('injectHtmlBridge', () => {
  it('forces dark theme and relaxes overflow-y on Luminous UML interactive widgets', () => {
    const luminous = `<!DOCTYPE html><html lang="en"><head><style id="lumi-runtime">html,body{overflow-y:hidden;}</style></head><body><div class="widget">UML</div></body></html>`;
    const out = injectHtmlBridge(luminous, { mode: 'lab' });
    assert.match(out, /IS_LUMI\s*=\s*true/);
    assert.match(out, /color-scheme:\s*dark/);
    assert.match(out, /overflow-y:\s*auto\s*!important/);
    assert.match(out, /AETHERLEARN_SCORE/);
    assert.match(out, /window\.AetherLearn/);
  });

  it('preserves native light theme on Tailwind exam dashboards while injecting score observer', () => {
    const exam = `<!DOCTYPE html><html lang="en"><head><title>Pronoun Mastery Dashboard</title></head><body class="bg-slate-50"><div id="kpi-score">0</div><div id="kpi-correct-ratio">0 / 0 correct</div></body></html>`;
    const out = injectHtmlBridge(exam, { mode: 'exam', maxMarks: 20 });
    assert.match(out, /IS_LUMI\s*=\s*false/);
    assert.doesNotMatch(out, /color-scheme:\s*dark/);
    assert.match(out, /CONFIGURED_MAX\s*=\s*20/);
    assert.match(out, /kpi-correct-ratio/);
  });
});

describe('parseBridgeScoreMessage', () => {
  it('parses and clamps valid AETHERLEARN_SCORE payloads', () => {
    const parsed = parseBridgeScoreMessage({
      type: 'AETHERLEARN_SCORE',
      score: 18,
      total_marks: 20,
      accuracy_pct: 90,
      correct_count: 18,
      attempted_count: 20,
      points: 180,
      title: 'Pronoun Mastery Quiz',
    });
    assert.ok(parsed);
    assert.equal(parsed.score, 18);
    assert.equal(parsed.total_marks, 20);
    assert.equal(parsed.accuracy_pct, 90);
    assert.equal(parsed.attempted_count, 20);
    assert.equal(parsed.title, 'Pronoun Mastery Quiz');
  });

  it('clamps out-of-range scores and rejects unrelated messages', () => {
    assert.equal(parseBridgeScoreMessage({ type: 'OTHER', score: 10 }), null);
    assert.equal(parseBridgeScoreMessage(null), null);

    const clamped = parseBridgeScoreMessage({
      type: 'AETHERLEARN_SCORE',
      score: 999,
      total_marks: 20,
    });
    assert.ok(clamped);
    assert.equal(clamped.score, 20);
    assert.equal(clamped.total_marks, 20);
    assert.equal(clamped.accuracy_pct, 100);
  });
});

describe('docParser blog markdown conversion', () => {
  it('converts semantic DOCX HTML with headings, lists, and tables into clean blog Markdown', () => {
    const html = `
      <h1>Chapter 1: Pronouns</h1>
      <p>Personal pronouns replace <strong>specific nouns</strong> in a sentence.</p>
      <h2>Categories</h2>
      <ul><li>Subjective: I, you, she, they</li><li>Objective: me, him, them</li></ul>
      <table>
        <tr><th>Type</th><th>Examples</th></tr>
        <tr><td>Reflexive</td><td>myself, herself</td></tr>
      </table>
    `;
    const md = semanticHtmlToBlogMarkdown(html);
    assert.match(md, /# Chapter 1: Pronouns/);
    assert.match(md, /\*\*specific nouns\*\*/);
    assert.match(md, /## Categories/);
    assert.match(md, /- Subjective: I, you, she, they/);
    assert.match(md, /\| Type \| Examples \|/);
    assert.match(md, /\| Reflexive \| myself, herself \|/);
  });

  it('structures raw extracted PDF text into headings, bullet lists, and paragraphs', () => {
    const raw = `INTRODUCTION\nPronouns make writing concise and natural.\n\n1. Key Rules\n• Always match pronoun number with its antecedent.\n• Use reflexive pronouns only when subject and object match.`;
    const md = rawTextToBlogMarkdown(raw, 'Pronoun Guide');
    assert.match(md, /# INTRODUCTION/);
    assert.match(md, /Pronouns make writing concise and natural\./);
    assert.match(md, /- Always match pronoun number with its antecedent\./);
  });
});
