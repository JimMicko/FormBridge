import * as cheerio from "cheerio";
import puppeteer from "puppeteer";
import {
  extractFbPublicLoadDataJson,
  fieldsFromFbPublicLoadData,
  normalizeSentinelFields,
} from "./formLoadData.js";

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

/**
 * @param {import('cheerio').CheerioAPI} $
 * @returns {{ entryId: string, title: string }[]}
 */
function extractFieldsFromCheerio($) {
  const seen = new Set();
  /** @type {{ entryId: string, title: string }[]} */
  const out = [];
  const selector = 'input[name^="entry."], select[name^="entry."], textarea[name^="entry."]';
  $(selector).each((_, el) => {
    const name = $(el).attr("name");
    if (!name || !/^entry\.\d+/.test(name) || seen.has(name)) return;
    seen.add(name);
    let title = "";
    let cur = $(el);
    for (let depth = 0; depth < 28 && cur.length; depth++) {
      const h = cur
        .find('[role="heading"], .M7eMe, .freebirdFormviewerViewItemsItemItemTitle, .Qr7Oae')
        .first();
      const t = h.text().trim();
      if (t) {
        title = t;
        break;
      }
      cur = cur.parent();
    }
    out.push({ entryId: name, title: title || name });
  });
  return normalizeSentinelFields(out);
}

/**
 * @param {import('puppeteer').Page} page
 */
async function extractFieldsFromDom(page) {
  return page.evaluate(() => {
    const seen = new Set();
    /** @type {{ entryId: string, title: string }[]} */
    const results = [];
    const nodes = Array.from(document.querySelectorAll("input, select, textarea"));
    for (const el of nodes) {
      const name = el.getAttribute("name");
      if (!name || !/^entry\.\d+/.test(name)) continue;
      if (seen.has(name)) continue;
      seen.add(name);
      let title = "";
      let p = el;
      for (let d = 0; d < 24 && p; d++) {
        const heading =
          p.querySelector('[role="heading"]') ||
          p.querySelector(".M7eMe") ||
          p.querySelector(".freebirdFormviewerViewItemsItemItemTitle") ||
          p.querySelector(".Qr7Oae");
        if (heading && heading.textContent) {
          title = heading.textContent.trim();
          break;
        }
        p = p.parentElement;
      }
      results.push({ entryId: name, title: title || name });
    }
    return results;
  });
}

/**
 * Merge: prefer FB_PUBLIC_LOAD_DATA_ titles, add DOM-only fields.
 * @param {{ entryId: string, title: string }[]} fbFields
 * @param {{ entryId: string, title: string }[]} domFields
 */
function mergeFbAndDom(fbFields, domFields) {
  const map = new Map();
  for (const f of fbFields) {
    if (!f.entryId || !/^entry\.\d+$/.test(f.entryId)) continue;
    map.set(f.entryId, { entryId: f.entryId, title: f.title });
  }
  const domNorm = normalizeSentinelFields(domFields);
  for (const d of domNorm) {
    if (!d.entryId || !/^entry\.\d+$/.test(d.entryId)) continue;
    if (!map.has(d.entryId)) {
      map.set(d.entryId, { entryId: d.entryId, title: d.title });
    }
  }
  return [...map.values()];
}

/**
 * @param {string} viewformUrl
 * @returns {Promise<{ entryId: string, title: string }[]>}
 */
export async function discoverFormFields(viewformUrl) {
  const res = await fetch(viewformUrl, {
    headers: { "User-Agent": UA, "Accept-Language": "en-US,en;q=0.9" },
    redirect: "follow",
  });
  if (!res.ok) {
    throw new Error(`Failed to load form (${res.status}).`);
  }
  const html = await res.text();

  /** @type {{ entryId: string, title: string }[]} */
  let fbFromHtml = [];
  const rawFb = extractFbPublicLoadDataJson(html);
  if (rawFb) {
    fbFromHtml = fieldsFromFbPublicLoadData(rawFb);
  }

  const $ = cheerio.load(html);
  let cheerioFields = extractFieldsFromCheerio($);

  const browser = await puppeteer.launch({
    headless: true,
    args: ["--no-sandbox", "--disable-setuid-sandbox"],
  });
  /** @type {{ entryId: string, title: string }[]} */
  let fbFromWindow = [];
  /** @type {{ entryId: string, title: string }[]} */
  let domFields = [];
  try {
    const page = await browser.newPage();
    await page.setUserAgent(UA);
    await page.goto(viewformUrl, { waitUntil: "networkidle2", timeout: 90000 });

    const serialized = await page.evaluate(() => {
      try {
        const w = /** @type {any} */ (window);
        if (w.FB_PUBLIC_LOAD_DATA_ !== undefined) {
          return JSON.stringify(w.FB_PUBLIC_LOAD_DATA_);
        }
      } catch {
        /* ignore */
      }
      return null;
    });
    if (serialized) {
      try {
        fbFromWindow = fieldsFromFbPublicLoadData(JSON.parse(serialized));
      } catch {
        fbFromWindow = [];
      }
    }

    domFields = await extractFieldsFromDom(page);
    domFields = normalizeSentinelFields(domFields);
  } finally {
    await browser.close();
  }

  const fbAll = mergeFbAndDom(fbFromWindow, fbFromHtml);

  let combined = mergeFbAndDom(fbAll, cheerioFields);
  combined = mergeFbAndDom(combined, domFields);

  if (!combined.length) {
    throw new Error("No form fields found. Check that the form is public.");
  }
  return combined;
}
