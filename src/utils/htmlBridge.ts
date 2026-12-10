export interface NormalizedBridgeScore {
  score: number;
  total_marks: number;
  accuracy_pct: number;
  correct_count: number;
  attempted_count: number;
  points: number;
  title?: string;
}

/**
 * Validates and clamps an incoming postMessage score payload sent by the
 * sandboxed HTML exam iframe. Pure function for safe handling & unit testing.
 */
export function parseBridgeScoreMessage(raw: unknown): NormalizedBridgeScore | null {
  if (!raw || typeof raw !== 'object') return null;
  const data = raw as Record<string, unknown>;
  if (data.type !== 'AETHERLEARN_SCORE') return null;

  const toFinite = (v: unknown, fallback = 0): number => {
    const n = typeof v === 'number' ? v : Number(v);
    return Number.isFinite(n) ? n : fallback;
  };

  const attempted = Math.max(0, Math.min(1000, Math.round(toFinite(data.attempted_count, 0))));
  const correct = Math.max(0, Math.min(1000, Math.round(toFinite(data.correct_count, 0))));
  const points = Math.max(0, Math.min(100000, Math.round(toFinite(data.points, 0))));

  let score = Math.max(0, Math.min(10000, Math.round(toFinite(data.score, 0))));
  let totalMarks = Math.max(0, Math.min(10000, Math.round(toFinite(data.total_marks, 0))));

  // If total_marks wasn't explicitly set but we have correct/attempted counts, use them
  if (totalMarks <= 0 && attempted > 0) {
    totalMarks = attempted;
    score = Math.min(correct, attempted);
  }
  if (totalMarks <= 0 && score > 0) {
    totalMarks = Math.max(100, score);
  }
  if (totalMarks <= 0) {
    return null;
  }

  score = Math.min(score, totalMarks);

  const rawPct = toFinite(data.accuracy_pct, -1);
  const accuracyPct =
    rawPct >= 0 && rawPct <= 100
      ? Math.round(rawPct)
      : Math.round((score / Math.max(1, totalMarks)) * 100);

  const title =
    typeof data.title === 'string' && data.title.trim().length > 0
      ? data.title.trim().slice(0, 120)
      : undefined;

  return {
    score,
    total_marks: totalMarks,
    accuracy_pct: Math.max(0, Math.min(100, accuracyPct)),
    correct_count: correct,
    attempted_count: Math.max(attempted, correct),
    points,
    title,
  };
}

/**
 * Injects the lightweight AetherLearn sandbox bridge into uploaded HTML labs or
 * exams. Runs strictly inside `<iframe sandbox="allow-scripts">` (opaque origin,
 * no parent DOM/cookie access).
 *
 * Capabilities:
 * - Relaxes `overflow-y: hidden` on Luminous diagram widgets so full content scrolls cleanly
 * - Applies dark theme automatically ONLY to Luminous widgets (`#lumi-runtime`) so light-styled
 *   Tailwind apps (like Pronoun Mastery Dashboard) keep their intended palette
 * - Exposes `window.AetherLearn.reportScore(...)` for custom exams
 * - Automatically detects live scores from quiz/dashboard DOMs (e.g. `#kpi-correct-ratio`,
 *   `#kpi-score`, `#kpi-accuracy`, `[data-score]`, or `X / Y correct`) and posts them to parent
 */
export function injectHtmlBridge(
  rawHtml: string,
  options: { mode: 'lab' | 'exam'; maxMarks?: number } = { mode: 'lab' },
): string {
  const trimmed = (rawHtml || '').trim();
  if (!trimmed) return '';

  const configuredMax =
    options.maxMarks && Number.isFinite(options.maxMarks) && options.maxMarks > 0
      ? Math.round(options.maxMarks)
      : 0;

  const isLumiWidget =
    trimmed.includes('id="lumi-runtime"') || trimmed.includes('id="lumi-theme-sync"');

  const styleOverride = `<style id="aetherlearn-frame-fit">
html, body { overflow-y: auto !important; overflow-x: auto; min-height: 100%; }
${
  isLumiWidget
    ? `:root { color-scheme: dark; } body { padding: 14px !important; background: #090D16 !important; }`
    : ''
}
</style>`;

  const bridgeScript = `<script id="aetherlearn-bridge">
(function() {
  'use strict';
  var MODE = ${JSON.stringify(options.mode)};
  var CONFIGURED_MAX = ${configuredMax};
  var IS_LUMI = ${isLumiWidget ? 'true' : 'false'};

  if (IS_LUMI) {
    try {
      document.documentElement.setAttribute('data-theme', 'dark');
      if (document.body) document.body.classList.add('dark-mode');
    } catch (e) {}
  }

  function emitScore(payload) {
    try {
      window.parent.postMessage(Object.assign({ type: 'AETHERLEARN_SCORE' }, payload), '*');
    } catch (e) {}
  }

  window.AetherLearn = {
    reportScore: function(payload) {
      if (!payload || typeof payload !== 'object') return;
      emitScore(payload);
    }
  };

  if (MODE !== 'exam') return;

  var lastSignature = '';
  var debounceTimer = null;

  function parseIntSafe(text) {
    if (!text) return null;
    var m = String(text).match(/-?\\d+/);
    return m ? parseInt(m[0], 10) : null;
  }

  function detectScoreFromDom() {
    var title = (document.title || '').trim();

    // Strategy 1: Explicit data attributes ([data-aether-score], [data-score])
    var explicitEl = document.querySelector('[data-aether-score], [data-score]');
    if (explicitEl) {
      var sAttr = parseIntSafe(explicitEl.getAttribute('data-aether-score') || explicitEl.getAttribute('data-score'));
      var tAttr = parseIntSafe(explicitEl.getAttribute('data-aether-total') || explicitEl.getAttribute('data-total')) || CONFIGURED_MAX;
      if (sAttr !== null && tAttr > 0) {
        return {
          score: sAttr,
          total_marks: tAttr,
          correct_count: sAttr,
          attempted_count: tAttr,
          accuracy_pct: Math.round((sAttr / tAttr) * 100),
          points: sAttr,
          title: title
        };
      }
    }

    // Strategy 2: Quiz / Mastery Dashboard KPIs (e.g., Pronoun Mastery Dashboard)
    var ratioEl = document.getElementById('kpi-correct-ratio');
    var scoreEl = document.getElementById('kpi-score');
    var accEl = document.getElementById('kpi-accuracy');
    var attEl = document.getElementById('kpi-attempted');

    if (ratioEl || scoreEl || accEl) {
      var correct = 0;
      var attempted = 0;
      if (ratioEl) {
        var rm = (ratioEl.textContent || '').match(/(\\d+)\\s*\\/\\s*(\\d+)/);
        if (rm) {
          correct = parseInt(rm[1], 10);
          attempted = parseInt(rm[2], 10);
        }
      }
      if (attempted === 0 && attEl) {
        var am = (attEl.textContent || '').match(/(\\d+)/);
        if (am) attempted = parseInt(am[1], 10);
      }
      var pts = scoreEl ? (parseIntSafe(scoreEl.textContent) || 0) : 0;
      var pct = accEl ? parseIntSafe(accEl.textContent) : null;

      if (attempted > 0 || pts > 0) {
        var totalMarks = CONFIGURED_MAX > 0 ? CONFIGURED_MAX : Math.max(attempted, 1);
        var computedScore = CONFIGURED_MAX > 0 && attempted > 0
          ? Math.round((correct / attempted) * CONFIGURED_MAX)
          : correct;
        if (computedScore === 0 && pts > 0 && attempted === 0) {
          computedScore = pts;
          totalMarks = Math.max(CONFIGURED_MAX || 100, pts);
        }
        return {
          score: computedScore,
          total_marks: totalMarks,
          correct_count: correct,
          attempted_count: attempted,
          accuracy_pct: pct !== null ? pct : Math.round((computedScore / Math.max(1, totalMarks)) * 100),
          points: pts,
          title: title
        };
      }
    }

    // Strategy 3: Generic quiz score elements (#score, .score, [id*="score"], [id*="result"])
    var candidates = document.querySelectorAll('#score, #result, #final-score, .score, .quiz-score, [id*="score"], [id*="result"]');
    for (var i = 0; i < candidates.length; i++) {
      var txt = (candidates[i].textContent || '').trim();
      var frac = txt.match(/(\\d+)\\s*(?:\\/|out of)\\s*(\\d+)/i);
      if (frac) {
        var num = parseInt(frac[1], 10);
        var den = parseInt(frac[2], 10);
        if (den > 0 && num <= den) {
          return {
            score: CONFIGURED_MAX > 0 ? Math.round((num / den) * CONFIGURED_MAX) : num,
            total_marks: CONFIGURED_MAX > 0 ? CONFIGURED_MAX : den,
            correct_count: num,
            attempted_count: den,
            accuracy_pct: Math.round((num / den) * 100),
            points: num * 10,
            title: title
          };
        }
      }
    }
    return null;
  }

  function scanAndSend() {
    var detected = detectScoreFromDom();
    if (!detected) return;
    var sig = [detected.score, detected.total_marks, detected.correct_count, detected.attempted_count, detected.points].join(':');
    if (sig === lastSignature) return;
    lastSignature = sig;
    emitScore(detected);
  }

  function scheduleScan() {
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(scanAndSend, 260);
  }

  function boot() {
    if (IS_LUMI) {
      document.documentElement.setAttribute('data-theme', 'dark');
      if (document.body) document.body.classList.add('dark-mode');
    }
    if (typeof MutationObserver === 'function' && document.body) {
      var obs = new MutationObserver(scheduleScan);
      obs.observe(document.body, { childList: true, subtree: true, characterData: true });
    }
    document.addEventListener('click', scheduleScan, true);
    document.addEventListener('change', scheduleScan, true);
    document.addEventListener('submit', scheduleScan, true);
    setTimeout(scanAndSend, 600);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
</script>`;

  let result = trimmed;
  if (/<\/head>/i.test(result)) {
    result = result.replace(/<\/head>/i, `${styleOverride}\n</head>`);
  } else {
    result = `${styleOverride}\n${result}`;
  }

  if (/<\/body>/i.test(result)) {
    result = result.replace(/<\/body>/i, `${bridgeScript}\n</body>`);
  } else {
    result = `${result}\n${bridgeScript}`;
  }

  return result;
}
