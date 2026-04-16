/**
 * Normalize a Google Forms URL to the published viewform URL.
 * @param {string} raw
 * @returns {{ ok: true, viewformUrl: string } | { ok: false, error: string }}
 */
export function normalizeFormUrl(raw) {
  if (!raw || typeof raw !== "string") {
    return { ok: false, error: "Form URL is required." };
  }
  let u;
  try {
    u = new URL(raw.trim());
  } catch {
    return { ok: false, error: "Invalid URL." };
  }
  if (u.hostname !== "docs.google.com") {
    return { ok: false, error: "URL must be on docs.google.com." };
  }
  const path = u.pathname;
  let formId = null;
  const mE = path.match(/\/forms\/d\/e\/([^/]+)/);
  const mD = path.match(/\/forms\/d\/([^/]+)/);
  if (mE) formId = mE[1];
  else if (mD) formId = mD[1];
  if (!formId) {
    return { ok: false, error: "Could not parse Google Form ID from URL." };
  }
  const viewformUrl = `https://docs.google.com/forms/d/e/${formId}/viewform`;
  return { ok: true, viewformUrl, formId };
}
