import { v4 as uuidv4 } from "uuid";
import puppeteer from "puppeteer";
import { setEntryValue, clickSubmit, clickNextPage } from "./puppeteerSubmit.js";

/**
 * @param {import('puppeteer').Page} page
 * @param {{ header: string, entryId: string, questionLabel?: string }[]} mapping
 * @param {Record<string, string>} row
 */
async function fillMappingAcrossPages(page, mapping, row) {
  /** @type {typeof mapping} */
  let pending = [...mapping];
  const maxPageSteps = 25;

  for (let step = 0; step < maxPageSteps && pending.length; step++) {
    const failed = [];

    for (const m of pending) {
      const val = row[m.header];
      const hint = m.questionLabel || m.header || "";
      try {
        await setEntryValue(page, m.entryId, val ?? "", hint);
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        if (msg.includes("No control found for field")) {
          failed.push(m);
        } else {
          throw e;
        }
      }
    }

    if (!failed.length) return;

    const advanced = await clickNextPage(page);
    if (!advanced) {
      throw new Error(
        `No control found for field(s): ${failed.map((f) => f.entryId).join(", ")} — form has no Next/Continue, or fields are still not on the page.`
      );
    }

    await Promise.race([
      page.waitForNavigation({ waitUntil: "domcontentloaded", timeout: 25000 }).catch(() => null),
      new Promise((r) => setTimeout(r, 900)),
    ]);
    await new Promise((r) => setTimeout(r, 500));

    pending = failed;
  }

  throw new Error(`Could not reach all form fields after ${maxPageSteps} page steps. Still pending: ${pending.map((p) => p.entryId).join(", ")}`);
}

const PREVIEW_TTL_MS = 60 * 60 * 1000;

/** @type {Map<string, any>} */
const previews = new Map();
/** @type {Map<string, Set<import('express').Response>>} */
const jobSubscribers = new Map();
/** @type {Map<string, { cancelled: boolean, status: string, lastError?: string, rowResults: any[] }>} */
const jobState = new Map();

function prunePreviews() {
  const now = Date.now();
  for (const [id, p] of previews.entries()) {
    if (now - p.createdAt > PREVIEW_TTL_MS) previews.delete(id);
  }
}

setInterval(prunePreviews, 5 * 60 * 1000).unref?.();

/**
 * @param {object} payload
 * @returns {string}
 */
export function storePreview(payload) {
  prunePreviews();
  const id = uuidv4();
  previews.set(id, { ...payload, createdAt: Date.now() });
  return id;
}

/**
 * @param {string} previewId
 */
export function getPreview(previewId) {
  const p = previews.get(previewId);
  if (!p) return null;
  if (Date.now() - p.createdAt > PREVIEW_TTL_MS) {
    previews.delete(previewId);
    return null;
  }
  return p;
}

/**
 * @param {string} jobId
 * @param {import('express').Response} res
 */
export function subscribeJob(jobId, res) {
  if (!jobSubscribers.has(jobId)) jobSubscribers.set(jobId, new Set());
  jobSubscribers.get(jobId).add(res);
}

/**
 * @param {string} jobId
 * @param {import('express').Response} res
 */
export function unsubscribeJob(jobId, res) {
  jobSubscribers.get(jobId)?.delete(res);
}

/**
 * @param {string} jobId
 * @param {object} evt
 */
export function emitJob(jobId, evt) {
  const line = `data: ${JSON.stringify(evt)}\n\n`;
  const set = jobSubscribers.get(jobId);
  if (!set) return;
  for (const res of set) {
    try {
      res.write(line);
    } catch {
      set.delete(res);
    }
  }
}

/**
 * @param {number} baseMs
 * @param {number} jitterPercent 0–50
 * @param {boolean} useJitter
 */
export function delayWithJitter(baseMs, jitterPercent, useJitter) {
  if (!useJitter || jitterPercent <= 0) return baseMs;
  const p = Math.min(50, Math.max(0, jitterPercent)) / 100;
  const delta = baseMs * p;
  const low = Math.max(0, baseMs - delta);
  const high = baseMs + delta;
  return Math.floor(low + Math.random() * (high - low + 1));
}

/**
 * @param {string} jobId
 * @param {{ viewformUrl: string, rows: Record<string,string>[], mapping: {header:string,entryId:string}[], baseDelayMs: number, jitterPercent: number, useJitter: boolean }} params
 */
export async function runJob(jobId, params) {
  const { viewformUrl, rows, mapping, baseDelayMs, jitterPercent, useJitter } = params;
  jobState.set(jobId, { cancelled: false, status: "running", rowResults: [] });

  let browser;
  try {
    const headful = ["1", "true", "yes"].includes(String(process.env.HEADFUL || "").toLowerCase());
    browser = await puppeteer.launch({
      headless: headful ? false : "new",
      args: ["--no-sandbox", "--disable-setuid-sandbox"],
    });
    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 900 });
    await page.setUserAgent(
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
    );

    emitJob(jobId, { type: "start", total: rows.length });

    if (!rows.length) {
      jobState.set(jobId, { cancelled: false, status: "done", rowResults: [] });
      emitJob(jobId, { type: "complete" });
      return;
    }

    for (let i = 0; i < rows.length; i++) {
      const st = jobState.get(jobId);
      if (st?.cancelled) {
        emitJob(jobId, { type: "cancelled", atRow: i });
        jobState.set(jobId, { ...st, status: "cancelled" });
        break;
      }

      const row = rows[i];
      emitJob(jobId, { type: "row_start", rowIndex: i, total: rows.length });

      try {
        await page.goto(viewformUrl, { waitUntil: "networkidle2", timeout: 90000 });
        await page
          .waitForSelector('[role="listitem"], .freebirdFormviewerViewItemsItemItem', { timeout: 45000 })
          .catch(() => null);

        await fillMappingAcrossPages(page, mapping, row);

        await Promise.all([
          page.waitForNavigation({ timeout: 60000, waitUntil: "domcontentloaded" }).catch(() => null),
          clickSubmit(page),
        ]);

        await new Promise((r) => setTimeout(r, 1500));

        const pageUrl = page.url();
        if (pageUrl.includes("accounts.google.com")) {
          throw new Error(
            "The browser was redirected to Google Account sign-in. Use a form that allows anonymous responses, or run with a signed-in Chrome profile (see README)."
          );
        }

        const urlOk = pageUrl.includes("formResponse");
        const textOk = await page.evaluate(() => {
          const t = document.body?.innerText || "";
          return (
            /your response has been recorded|response has been recorded|response submitted|form has been submitted/i.test(
              t
            ) ||
            /thanks? you|thank you|salamat/i.test(t) ||
            /respuesta|enregistr|enviado|gracias/i.test(t) ||
            /naisumite|natanggap|iyong\s+tugon|tugon\s+ay|matagumpay\s+na/i.test(t)
          );
        });
        const ok = urlOk || textOk;

        if (!ok) {
          const snippet = (await page.evaluate(() => document.body?.innerText?.slice(0, 800) || "")).replace(
            /\s+/g,
            " "
          );
          if (
            /mag-sign in sa google|sign in to google|sign in to save|i-save ang iyong pag-usad|save your progress|save draft|mag-sign in/i.test(
              snippet
            )
          ) {
            throw new Error(
              "Google is asking to sign in to save progress (draft). Anonymous Puppeteer cannot complete that. In the form editor: turn off “save progress” / require sign-in for responders, or use “Anyone with the link can respond” without Google login."
            );
          }
          if (/required question|kinakailangang tanong|\*\s*required|this field is required/i.test(snippet)) {
            throw new Error(
              "Submit did not complete; the page still shows required-field or validation messaging. Check that every mapped field was filled correctly."
            );
          }
          throw new Error(`Submit outcome unclear. Page text starts with: ${snippet}`);
        }

        emitJob(jobId, { type: "row_ok", rowIndex: i });
        jobState.get(jobId).rowResults.push({ rowIndex: i, ok: true });

        if (i < rows.length - 1) {
          const waitMs = delayWithJitter(baseDelayMs, jitterPercent, useJitter);
          emitJob(jobId, { type: "wait", ms: waitMs, rowIndex: i });
          await new Promise((r) => setTimeout(r, waitMs));
        }
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        emitJob(jobId, { type: "row_error", rowIndex: i, message: msg });
        jobState.get(jobId).rowResults.push({ rowIndex: i, ok: false, message: msg });
        jobState.set(jobId, { ...jobState.get(jobId), lastError: msg, status: "error" });
        break;
      }
    }

    const st = jobState.get(jobId);
    if (st && st.status === "running") {
      jobState.set(jobId, { ...st, status: "done" });
      emitJob(jobId, { type: "complete" });
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    const st = jobState.get(jobId);
    jobState.set(jobId, { ...(st || {}), status: "error", lastError: msg });
    emitJob(jobId, { type: "fatal", message: msg });
  } finally {
    if (browser) await browser.close().catch(() => {});
  }
}

/**
 * @param {string} jobId
 */
export function cancelJob(jobId) {
  const st = jobState.get(jobId);
  if (st) jobState.set(jobId, { ...st, cancelled: true });
}

/**
 * @param {string} jobId
 */
export function getJob(jobId) {
  return jobState.get(jobId) || null;
}

/**
 * @param {string} jobId
 */
export function initJob(jobId) {
  jobState.set(jobId, { cancelled: false, status: "queued", rowResults: [] });
}
