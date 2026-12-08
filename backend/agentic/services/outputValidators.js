/**
 * outputValidators — post-answer heuristic checks (entity consistency,
 * unsupported claims, brand voice). Returns { quality, issues[] }.
 * Surfaced, never throws; flag-gated via agentFlags.
 */

const HYPE_WORDS = ['revolutionary', 'game-changing', 'game changing', 'cutting-edge', 'synergy', 'disrupt', 'world-class'];
const CLAIM_PATTERNS = [
  /\balways\b/i,
  /\bnever fails\b/i,
  /\bguaranteed\b/i,
  /\b100% (safe|accurate|certain)\b/i,
];

const FIGURE = /\d[\d,]*(?:\.\d+)?/g;
const norm = (s) => s.replace(/,/g, '').replace(/\.0+$/, '');
const isYear = (n) => /^(19|20)\d\d$/.test(n);

/**
 * Figures in the text that appear nowhere in the evidence. Years, and whole
 * numbers under 100 (list positions, day counts, small tallies), are ignored.
 */
function newFigures(text, evidence) {
  const known = new Set();
  for (const t of evidence) for (const m of String(t || '').matchAll(FIGURE)) known.add(norm(m[0]));
  const out = [];
  for (const m of text.matchAll(FIGURE)) {
    const n = norm(m[0]);
    if (isYear(n) || known.has(n) || out.includes(m[0])) continue;
    if (!n.includes('.') && Number(n) < 100) continue;
    out.push(m[0]);
  }
  return out;
}

/**
 * @param {string[]} evidence  the user's message and earlier turns. A reply
 *   that only restates figures already in the chat ("PDF please") is not an
 *   unsupported claim; Oct 2026 this check flagged 31 of 107 turns, mostly those.
 */
function validateOutput(responseText, { toolCallCount = 0, sources = [], evidence = [] } = {}) {
  const issues = [];
  const text = String(responseText || '');

  if (toolCallCount === 0 && sources.length === 0 && text.length > 400) {
    const unseen = newFigures(text, evidence);
    if (unseen.length) {
      issues.push({
        type: 'unsupported_claims',
        detail: `No tools or sources were used, and these figures are not in the conversation: ${unseen.slice(0, 6).join(', ')}${unseen.length > 6 ? ` (+${unseen.length - 6} more)` : ''}`,
      });
    }
  }

  for (const pattern of CLAIM_PATTERNS) {
    if (pattern.test(text)) {
      issues.push({ type: 'absolute_claim', detail: `Absolute claim matched: ${pattern}` });
      break;
    }
  }

  const hype = HYPE_WORDS.filter((w) => text.toLowerCase().includes(w));
  if (hype.length) {
    issues.push({ type: 'brand_voice', detail: `Off-brand hype language: ${hype.join(', ')}` });
  }

  let quality = 'good';
  if (issues.length >= 2) quality = 'review';
  else if (issues.length === 1) quality = 'ok';

  return { quality, issues };
}

module.exports = { validateOutput, newFigures };
