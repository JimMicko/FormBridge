/**
 * Google Forms embed question metadata in FB_PUBLIC_LOAD_DATA_ (see viewform HTML / window after scripts run).
 * @param {string} html
 * @returns {any|null}
 */
export function extractFbPublicLoadDataJson(html) {
  const idx = html.indexOf("FB_PUBLIC_LOAD_DATA_");
  if (idx === -1) return null;
  const eq = html.indexOf("=", idx);
  if (eq === -1) return null;
  let j = html.indexOf("[", eq);
  if (j === -1) return null;
  let depth = 0;
  let k = j;
  for (; k < html.length; k++) {
    const c = html[k];
    if (c === "[") depth++;
    else if (c === "]") {
      depth--;
      if (depth === 0) {
        k++;
        break;
      }
    }
  }
  const jsonStr = html.slice(j, k);
  try {
    return JSON.parse(jsonStr);
  } catch {
    return null;
  }
}

/**
 * Collect numeric entry ids from a question payload subtree.
 * @param {unknown} payload
 * @param {number[]} acc
 */
function collectEntryIdsFromPayload(payload, acc) {
  if (!payload || !Array.isArray(payload)) return;
  for (const el of payload) {
    if (!Array.isArray(el)) continue;
    const a0 = el[0];
    const a1 = el[1];
    if (typeof a0 === "number" && a0 >= 1e6 && a1 === null && (el[2] === 0 || el[2] === 1)) {
      acc.push(a0);
      continue;
    }
    if (typeof a0 === "number" && a0 >= 1e6 && Array.isArray(a1)) {
      acc.push(a0);
      collectEntryIdsFromPayload(a1, acc);
      continue;
    }
    collectEntryIdsFromPayload(el, acc);
  }
}

/**
 * @param {unknown} root parsed FB_PUBLIC_LOAD_DATA_
 * @returns {{ entryId: string, title: string }[]}
 */
export function fieldsFromFbPublicLoadData(root) {
  if (!root) return [];
  /** @type {{ entryId: string, title: string }[]} */
  const out = [];

  /**
   * @param {unknown} node
   */
  function walk(node) {
    if (!Array.isArray(node)) return;
    for (const item of node) {
      if (
        Array.isArray(item) &&
        item.length >= 5 &&
        typeof item[0] === "number" &&
        typeof item[1] === "string" &&
        item[1].trim().length > 0 &&
        item[2] === null &&
        typeof item[3] === "number" &&
        item[3] >= 0
      ) {
        const title = String(item[1])
          .replace(/\r?\n/g, " ")
          .replace(/\s+/g, " ")
          .trim();
        const acc = [];
        collectEntryIdsFromPayload(item[4], acc);
        const uniq = [...new Set(acc)];
        for (const id of uniq) {
          out.push({ entryId: `entry.${id}`, title });
        }
      }
      walk(item);
    }
  }

  walk(root);
  return dedupeByEntryId(out);
}

/**
 * @param {{ entryId: string, title: string }[]} fields
 */
function dedupeByEntryId(fields) {
  const map = new Map();
  for (const f of fields) {
    if (!f.entryId || !/^entry\.\d+$/.test(f.entryId)) continue;
    if (!map.has(f.entryId) || (f.title && f.title.length > (map.get(f.entryId)?.title?.length || 0))) {
      map.set(f.entryId, f);
    }
  }
  return [...map.values()];
}

/**
 * Drop DOM-only sentinel names when a base entry exists; normalize sentinel-only to base id.
 * @param {{ entryId: string, title: string }[]} fields
 */
export function normalizeSentinelFields(fields) {
  const ids = new Set(fields.map((f) => f.entryId));
  /** @type {{ entryId: string, title: string }[]} */
  const out = [];
  for (const f of fields) {
    const m = f.entryId.match(/^(entry\.\d+)_sentinel$/);
    if (m) {
      const base = m[1];
      if (ids.has(base)) continue;
      out.push({ entryId: base, title: f.title });
      continue;
    }
    out.push(f);
  }
  return dedupeByEntryId(out);
}
