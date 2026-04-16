function normalizeLabel(s) {
  return String(s ?? "")
    .trim()
    .replace(/\s*\*+\s*$/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ");
}

/** @param {string} a @param {string} b */
function levenshtein(a, b) {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[m][n];
}

/**
 * @param {string[]} excelHeaders
 * @param {{ entryId: string, title: string }[]} formFields
 * @param {{ maxRatio?: number }} [opts]
 */
export function matchHeadersToFields(excelHeaders, formFields, opts = {}) {
  const maxRatio = opts.maxRatio ?? 0.32;
  const usedEntryIds = new Set();
  /** @type {{ header: string, entryId: string, questionLabel: string, matchType: 'exact'|'fuzzy' }[]} */
  const mapping = [];
  const unmatchedHeaders = [];

  for (const header of excelHeaders) {
    const hn = normalizeLabel(header);
    if (!hn) continue;
    let best = null;
    let bestScore = Infinity;
    for (const f of formFields) {
      if (usedEntryIds.has(f.entryId)) continue;
      const tn = normalizeLabel(f.title);
      if (!tn) continue;
      if (hn === tn) {
        best = f;
        bestScore = 0;
        break;
      }
      const d = levenshtein(hn, tn);
      const ratio = d / Math.max(hn.length, tn.length, 1);
      if (ratio < bestScore) {
        bestScore = ratio;
        best = f;
      }
    }
    if (best && bestScore <= maxRatio) {
      usedEntryIds.add(best.entryId);
      mapping.push({
        header,
        entryId: best.entryId,
        questionLabel: best.title,
        matchType: bestScore === 0 ? "exact" : "fuzzy",
      });
    } else {
      unmatchedHeaders.push(header);
    }
  }

  const unusedQuestions = formFields
    .filter((f) => !usedEntryIds.has(f.entryId))
    .map((f) => ({ entryId: f.entryId, title: f.title }));

  return { mapping, unmatchedHeaders, unusedQuestions };
}
