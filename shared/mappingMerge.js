const ENTRY_ID_RE = /^entry\.\d+$/;

/**
 * Merge user manual mappings into auto-detected mapping.
 * Manual rows replace any existing mapping with the same entryId or same Excel header.
 *
 * @param {{ header: string, entryId: string, questionLabel?: string, matchType?: string }[]} autoMapping
 * @param {{ entryId: string, header: string, questionLabel?: string }[]} manualList
 * @param {string[]} validHeaders
 * @returns {{ header: string, entryId: string, questionLabel: string, matchType: string }[]}
 */
export function mergeManualMappings(autoMapping, manualList, validHeaders) {
  const headerSet = new Set(validHeaders);
  /** @type {{ header: string, entryId: string, questionLabel: string, matchType: string }[]} */
  const out = [...(autoMapping || [])];

  for (const man of manualList || []) {
    const entryId = String(man?.entryId ?? "").trim();
    const header = String(man?.header ?? "").trim();
    if (!entryId || !header) continue;
    if (!ENTRY_ID_RE.test(entryId)) continue;
    if (!headerSet.has(header)) continue;

    const questionLabel = String(man?.questionLabel ?? "").trim() || entryId;

    for (let i = out.length - 1; i >= 0; i--) {
      if (out[i].entryId === entryId || out[i].header === header) {
        out.splice(i, 1);
      }
    }
    out.push({
      header,
      entryId,
      questionLabel,
      matchType: "manual",
    });
  }
  return out;
}
