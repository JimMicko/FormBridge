import xlsxPkg from "xlsx";

const parseDateCode = xlsxPkg.SSF?.parse_date_code;

/**
 * Parse a spreadsheet cell into calendar parts for Google Forms date widgets.
 * @param {string} raw
 * @returns {{ y: number, m: number, d: number } | null}
 */
export function parseDateParts(raw) {
  const t = String(raw ?? "").trim();
  if (!t) return null;

  const iso = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (iso) {
    const y = +iso[1];
    const m = +iso[2];
    const d = +iso[3];
    if (isReasonable(y, m, d)) return { y, m, d };
  }

  const us = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (us) {
    const m = +us[1];
    const d = +us[2];
    const y = +us[3];
    if (isReasonable(y, m, d)) return { y, m, d };
  }

  const num = Number(t.replace(/,/g, ""));
  if (!Number.isFinite(num)) return null;

  if (String(t).includes(".") && parseDateCode) {
    const p = parseDateCode(num);
    if (p && isReasonable(p.y, p.m, p.d)) return { y: p.y, m: p.m, d: p.d };
  }

  if (Number.isInteger(num) && num >= 25000 && num <= 120000 && parseDateCode) {
    const p = parseDateCode(num);
    if (p && isReasonable(p.y, p.m, p.d)) return { y: p.y, m: p.m, d: p.d };
  }

  return null;
}

/** @param {number} y @param {number} m @param {number} d */
function isReasonable(y, m, d) {
  return (
    y >= 1970 &&
    y <= 2040 &&
    m >= 1 &&
    m <= 12 &&
    d >= 1 &&
    d <= 31
  );
}
