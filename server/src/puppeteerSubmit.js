import { parseDateParts } from "./dateCell.js";

/**
 * @param {import('puppeteer').Page} page
 * @param {string} entryId
 * @param {string} value
 * @param {string} [questionHint] Form question title / Excel header — used to find Material widgets when entry id is not in the DOM text
 */
export async function setEntryValue(page, entryId, value, questionHint = "") {
  const str = value === undefined || value === null ? "" : String(value).trim();
  if (!str) return;

  const dateParts = parseDateParts(str);

  const result = await page.evaluate((id, cell, hint, parts) => {
    const esc = id.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
    const q = `[name="${esc}"]`;
    const qSentinel = `[name="${esc}_sentinel"]`;

    const yEl = document.querySelector(`select[name="${esc}_year"], input[name="${esc}_year"]`);
    const mEl = document.querySelector(`select[name="${esc}_month"], input[name="${esc}_month"]`);
    const dEl = document.querySelector(`select[name="${esc}_day"], input[name="${esc}_day"]`);
    if (yEl || mEl || dEl) {
      if (!parts) return "date_parts_unparsed";
      /**
       * @param {HTMLSelectElement | HTMLInputElement | null} el
       * @param {number} v
       * @param {boolean} pad2
       */
      function setPart(el, v, pad2) {
        if (!el) return;
        const raw = String(v);
        const sv = pad2 ? raw.padStart(2, "0") : raw;
        if (el.tagName === "SELECT") {
          const sel = /** @type {HTMLSelectElement} */ (el);
          let hit = false;
          for (const o of Array.from(sel.options)) {
            if (o.value === sv || o.value === raw || o.value === raw.padStart(2, "0")) {
              sel.value = o.value;
              hit = true;
              break;
            }
          }
          if (!hit) {
            const strip = (s) => s.replace(/^0+/, "") || "0";
            const want = strip(raw);
            for (const o of Array.from(sel.options)) {
              if (strip(o.value) === want || o.textContent?.trim().includes(raw)) {
                sel.value = o.value;
                hit = true;
                break;
              }
            }
          }
          sel.dispatchEvent(new Event("change", { bubbles: true }));
        } else {
          /** @type {HTMLInputElement} */ (el).value = sv;
          el.dispatchEvent(new Event("input", { bubbles: true }));
          el.dispatchEvent(new Event("change", { bubbles: true }));
        }
      }
      setPart(yEl, parts.y, false);
      setPart(mEl, parts.m, true);
      setPart(dEl, parts.d, true);
      return "date_parts";
    }

    const textarea = document.querySelector(`textarea${q}`);
    if (textarea) {
      textarea.focus();
      textarea.value = cell;
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
      textarea.dispatchEvent(new Event("change", { bubbles: true }));
      return "textarea";
    }

    const textInput = document.querySelector(
      `input${q}:not([type]), input${q}[type="text"], input${q}[type="email"], input${q}[type="tel"], input${q}[type="url"], input${q}[type="number"]`
    );
    if (textInput) {
      textInput.focus();
      textInput.value = cell;
      textInput.dispatchEvent(new Event("input", { bubbles: true }));
      textInput.dispatchEvent(new Event("change", { bubbles: true }));
      return "text";
    }

    const sel = document.querySelector(`select${q}`);
    if (sel) {
      const want = cell.trim().toLowerCase();
      let picked = false;
      for (const opt of Array.from(sel.options)) {
        if (opt.value === cell || opt.text.trim().toLowerCase() === want) {
          sel.value = opt.value;
          picked = true;
          break;
        }
      }
      if (!picked) {
        for (const opt of Array.from(sel.options)) {
          const t = opt.text.trim().toLowerCase();
          if (t.includes(want) || want.includes(t)) {
            sel.value = opt.value;
            picked = true;
            break;
          }
        }
      }
      if (picked) {
        sel.dispatchEvent(new Event("change", { bubbles: true }));
        return "select";
      }
      /* Google sometimes leaves a stub <select>; try Material controls below. */
    }

    const radios = Array.from(document.querySelectorAll(`input[type="radio"]${q}`));
    if (radios.length) {
      const want = cell.trim().toLowerCase();
      for (const inp of radios) {
        if ((inp.value || "").trim().toLowerCase() === want) {
          inp.click();
          return "radio";
        }
      }
      for (const inp of radios) {
        let labelText = "";
        if (inp.id && document.getElementById(inp.id)) {
          const lab = document.querySelector(`label[for="${inp.id}"]`);
          if (lab) labelText = lab.textContent || "";
        }
        if (!labelText) {
          const row = inp.closest("label, span, div");
          labelText = row ? row.textContent || "" : "";
        }
        const lt = labelText.trim().toLowerCase();
        if (lt.includes(want) || want.includes(lt)) {
          inp.click();
          return "radio";
        }
      }
      return "radio_unmatched";
    }

    const checksExact = Array.from(document.querySelectorAll(`input[type="checkbox"]${q}`));
    const checksSentinel = Array.from(document.querySelectorAll(`input[type="checkbox"]${qSentinel}`));
    const checksGroup = Array.from(document.querySelectorAll("input[type=\"checkbox\"]")).filter((inp) => {
      const n = inp.getAttribute("name") || "";
      return n === id || n === `${id}_sentinel` || (n.startsWith(`${id}_`) && n !== id);
    });
    const checksMap = new Map();
    for (const c of [...checksSentinel, ...checksExact, ...checksGroup]) {
      const n = c.getAttribute("name") || "";
      if (n) checksMap.set(n, c);
    }
    const checks = [...checksMap.values()];

    if (checks.length) {
      const want = cell.trim().toLowerCase();
      const affirmative =
        want.length > 0 &&
        (/^(y|yes|true|1|on)(\b|$)/i.test(want) ||
          /\bagree\b/i.test(want) ||
          /\bacepto\b/i.test(want) ||
          /\baccepted\b/i.test(want));

      if (affirmative && checks.length <= 3) {
        for (const inp of checks) {
          if (!inp.checked) inp.click();
        }
        return "checkbox";
      }

      const parts = cell.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
      let any = false;
      for (const inp of checks) {
        let labelText = "";
        if (inp.id) {
          const lab = document.querySelector(`label[for="${inp.id}"]`);
          if (lab) labelText = lab.textContent || "";
        }
        if (!labelText) {
          const row = inp.closest("label, div");
          labelText = row ? row.textContent || "" : "";
        }
        const lt = labelText.trim().toLowerCase();
        if (parts.some((p) => lt.includes(p) || p.includes(lt))) {
          if (!inp.checked) inp.click();
          any = true;
        }
      }
      return any ? "checkbox" : "checkbox_unmatched";
    }

    const wantAffirm = (() => {
      const w = cell.trim().toLowerCase();
      return (
        w.length > 0 &&
        (/^(y|yes|true|1|on)(\b|$)/i.test(w) || /\bagree\b/i.test(w) || /\bacepto\b/i.test(w) || /\baccepted\b/i.test(w))
      );
    })();

    if (!checks.length && wantAffirm) {
      const seed =
        document.querySelector(`input[type="checkbox"]${qSentinel}`) ||
        document.querySelector(`input${qSentinel}`) ||
        document.querySelector(`input[type="hidden"]${q}`) ||
        document.querySelector(`input[type="hidden"]${qSentinel}`) ||
        document.querySelector(`input${q}`);
      if (seed) {
        if (seed.tagName === "INPUT" && seed.getAttribute("type") === "checkbox") {
          const cb = /** @type {HTMLInputElement} */ (seed);
          if (!cb.checked) cb.click();
          return "checkbox";
        }
        let el = seed;
        for (let d = 0; d < 20 && el; d++) {
          if (el.getAttribute && el.getAttribute("role") === "checkbox") {
            el.click();
            return "role_checkbox";
          }
          const inner = el.querySelector ? el.querySelector('[role="checkbox"]') : null;
          if (inner) {
            inner.click();
            return "role_checkbox";
          }
          el = el.parentElement;
        }
      }
    }

    const num = id.replace(/^entry\./, "");
    const entryRe = new RegExp(`entry\\.${num}(?!\\d)`);

    function paramsMentionEntry(raw) {
      if (!raw) return false;
      const s = String(raw);
      if (s.includes(id) || entryRe.test(s)) return true;
      try {
        const dec = decodeURIComponent(s.replace(/\+/g, " "));
        if (dec.includes(id) || entryRe.test(dec)) return true;
      } catch {
        /* ignore */
      }
      const unesc = s.replace(/\\u003d/gi, "=").replace(/\\u0026/gi, "&");
      if (unesc.includes(id) || entryRe.test(unesc)) return true;
      return false;
    }

    function htmlMentionsEntry(html) {
      if (!html) return false;
      if (html.includes(id)) return true;
      return entryRe.test(html);
    }

    function normTitle(s) {
      return String(s || "")
        .trim()
        .replace(/\s*\*+\s*$/g, "")
        .toLowerCase()
        .replace(/\s+/g, " ");
    }

    function findListItemByHeading(titleHint) {
      const t = normTitle(titleHint);
      if (!t) return null;
      const seenLi = new Set();
      /** @type {Element[]} */
      const items = [];
      for (const li of document.querySelectorAll('[role="listitem"], .freebirdFormviewerViewItemsItemItem')) {
        if (seenLi.has(li)) continue;
        seenLi.add(li);
        items.push(li);
      }
      for (const li of items) {
        const h =
          li.querySelector('[role="heading"]') ||
          li.querySelector(".M7eMe") ||
          li.querySelector(".HoXqp") ||
          li.querySelector(".freebirdFormviewerViewItemsItemItemTitle") ||
          li.querySelector(".Qr7Oae .Title");
        const ht = normTitle(h?.textContent || "");
        if (!ht) continue;
        if (ht === t || ht.includes(t) || t.includes(ht)) return li;
      }
      return null;
    }

    function findQuestionContainer() {
      const byItem = document.querySelector(`[data-item-id="${num}"]`);
      if (byItem) return byItem.closest('[role="listitem"]') || byItem;

      const byNameEl =
        document.querySelector(`[name="${esc}"]`) ||
        [...document.querySelectorAll("[name]")].find((n) => {
          const nm = n.getAttribute("name") || "";
          return nm === id || nm.startsWith(`${id}_`);
        });
      if (byNameEl) return byNameEl.closest('[role="listitem"]') || byNameEl.closest(".Qr7Oae") || byNameEl;

      const dp = [...document.querySelectorAll("[data-params]")].find((n) => paramsMentionEntry(n.getAttribute("data-params") || ""));
      if (dp) return dp.closest('[role="listitem"]') || dp.closest(".Qr7Oae") || dp;

      const items = [...document.querySelectorAll('[role="listitem"]')];
      const li = items.find((node) =>
        [...node.querySelectorAll("[data-params]"), ...node.querySelectorAll("[name]")].some((n) => {
          const nm = n.getAttribute("name") || "";
          const p = n.getAttribute("data-params") || "";
          return (nm && (nm === id || nm.startsWith(`${id}_`))) || paramsMentionEntry(p);
        })
      );
      return li || null;
    }

    const container = findQuestionContainer();
    const headingLi = hint ? findListItemByHeading(hint) : null;
    const card = container || headingLi;
    const want = cell.trim().toLowerCase();

    function pickCombo(root) {
      if (!root || !root.querySelector) return null;
      return root.querySelector('[role="combobox"]') || root.querySelector('[aria-haspopup="listbox"]');
    }

    let combo =
      pickCombo(card) ||
      [...document.querySelectorAll('[role="combobox"]')].find((c) => {
        const li = c.closest('[role="listitem"]');
        if (!li) return false;
        if (headingLi && li === headingLi) return true;
        const h = li.innerHTML || "";
        return htmlMentionsEntry(h);
      }) ||
      [...document.querySelectorAll('[aria-haspopup="listbox"]')].find((c) => {
        const li = c.closest('[role="listitem"]');
        if (!li) return false;
        if (headingLi && li === headingLi) return true;
        const h = li.innerHTML || "";
        return htmlMentionsEntry(h);
      }) ||
      null;

    if (combo) {
      combo.scrollIntoView({ block: "center", inline: "nearest" });
      combo.click();
      return "material_combobox";
    }

    const matRadioSet = new Set();
    /** @type {Element[]} */
    const matRadios = [];
    function addRadio(el) {
      if (!el || matRadioSet.has(el)) return;
      matRadioSet.add(el);
      matRadios.push(el);
    }
    if (card) {
      for (const r of card.querySelectorAll('[role="radio"]')) addRadio(r);
    }
    for (const r of document.querySelectorAll('[role="radio"]')) {
      const li = r.closest('[role="listitem"]');
      if (!li) continue;
      const h = li.innerHTML || "";
      if (htmlMentionsEntry(h)) addRadio(r);
    }

    if (matRadios.length) {
      for (const r of matRadios) {
        const t = (r.textContent || "").replace(/\s+/g, " ").trim().toLowerCase();
        if (!t) continue;
        if (t === want || t.includes(want) || want.includes(t)) {
          r.scrollIntoView({ block: "center", inline: "nearest" });
          r.click();
          return "material_radio";
        }
      }
      return "material_radio_unmatched";
    }

    if (document.querySelector(`input${q}[type="hidden"]`) && !wantAffirm) {
      return "hidden_skip";
    }

    return "unsupported";
  }, entryId, str, questionHint, dateParts);

  if (result === "material_combobox") {
    let picked = false;
    for (let attempt = 0; attempt < 8 && !picked; attempt++) {
      await new Promise((r) => setTimeout(r, 220));
      picked = await page.evaluate((cell) => {
        const want = cell.trim().toLowerCase();
        const lb = document.querySelector('[role="listbox"]');
        const fromList = lb
          ? [...lb.querySelectorAll('[role="option"], [role="menuitemradio"], [role="menuitem"]')]
          : [];
        const candidates = [
          ...fromList,
          ...document.querySelectorAll('[role="option"]'),
          ...document.querySelectorAll('[role="menuitemradio"]'),
          ...document.querySelectorAll('[role="menuitemcheckbox"]'),
          ...document.querySelectorAll('[role="menuitem"]'),
        ];
        const seen = new Set();
        for (const o of candidates) {
          if (seen.has(o)) continue;
          seen.add(o);
          const t = (o.textContent || "").replace(/\s+/g, " ").trim().toLowerCase();
          if (!t) continue;
          if (t === want || t.includes(want) || want.includes(t)) {
            o.scrollIntoView({ block: "center", inline: "nearest" });
            o.click();
            return true;
          }
        }
        return false;
      }, str);
    }
    if (!picked) {
      throw new Error(`Could not pick Material dropdown/list option for ${entryId}: "${str}"`);
    }
    return;
  }

  if (result === "hidden_skip") return;
  if (result === "date_parts_unparsed") {
    throw new Error(
      `Google Forms date field ${entryId} needs year/month/day controls; could not parse "${str}" (try YYYY-MM-DD, M/D/YYYY, or an Excel serial in the usual date range).`
    );
  }
  if (String(result).endsWith("unmatched")) {
    throw new Error(`Could not match value for ${entryId}: "${str}" (${result})`);
  }
  if (result === "unsupported") {
    const missing = await page.evaluate((id) => {
      const esc = id.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
      const num = id.replace(/^entry\./, "");
      const entryRe = new RegExp(`entry\\.${num}(?!\\d)`);
      const paramsOk = (raw) => {
        if (!raw) return false;
        if (raw.includes(id) || entryRe.test(raw)) return true;
        try {
          const dec = decodeURIComponent(String(raw).replace(/\+/g, " "));
          if (dec.includes(id) || entryRe.test(dec)) return true;
        } catch {
          /* ignore */
        }
        const unesc = String(raw).replace(/\\u003d/gi, "=").replace(/\\u0026/gi, "&");
        return unesc.includes(id) || entryRe.test(unesc);
      };
      const has =
        document.querySelector(`[name="${esc}"]`) ||
        document.querySelector(`[name="${esc}_year"]`) ||
        document.querySelector(`[data-item-id="${num}"]`) ||
        [...document.querySelectorAll("[data-params]")].some((e) => paramsOk(e.getAttribute("data-params") || ""));
      return !has;
    }, entryId);
    if (missing) throw new Error(`No control found for field ${entryId}.`);
    throw new Error(`Unsupported control for ${entryId}.`);
  }
}

/**
 * Clicks section "Next" / "Continue" (not final Submit). Used for multi-page Google Forms.
 * @param {import('puppeteer').Page} page
 * @returns {Promise<boolean>} true if a control was clicked
 */
export async function clickNextPage(page) {
  return page.evaluate(() => {
    const norm = (b) => (b.textContent || "").trim().toLowerCase();
    const al = (b) => ((b.getAttribute("aria-label") || "") + " " + (b.getAttribute("data-tooltip") || "")).toLowerCase();
    const buttons = Array.from(
      document.querySelectorAll('div[role="button"], button[type="button"], button:not([type="submit"])')
    );
    const next = buttons.find((b) => {
      const t = norm(b);
      if (/clear|reset|borrar|effacer/i.test(t) || /clear|reset/i.test(al(b))) return false;
      if (/\bsubmit\b|\bsend\b/.test(t) && !/\bnext\b/.test(t)) return false;
      return (
        /^(next|continue|siguiente|suivant|weiter)$/i.test(t) ||
        (/^continue$/i.test(t) && !/\bsubmit\b/.test(t)) ||
        /\bnext\b/i.test(al(b)) ||
        /\bcontinue\b/i.test(al(b))
      );
    });
    if (next) {
      next.scrollIntoView({ block: "center", inline: "nearest" });
      next.click();
      return true;
    }
    return false;
  });
}

/**
 * @param {import('puppeteer').Page} page
 */
export async function clickSubmit(page) {
  const clicked = await page.evaluate(() => {
    const norm = (b) => (b.textContent || "").trim().toLowerCase();
    const buttons = Array.from(
      document.querySelectorAll('div[role="button"], button[type="submit"], button')
    );
    const submit =
      buttons.find((b) => {
        const t = norm(b);
        return t === "submit" || t === "send" || (/\bsubmit\b/.test(t) && !/^next$/i.test(t));
      }) || buttons.find((b) => /\bsubmit\b/.test(norm(b)) && !/^next$/i.test(norm(b)));
    if (submit) {
      submit.scrollIntoView({ block: "center", inline: "nearest" });
      submit.click();
      return true;
    }
    return false;
  });
  if (!clicked) {
    throw new Error("Submit control not found.");
  }
}
