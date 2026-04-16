import * as XLSX from "xlsx";

/**
 * @param {Buffer} buffer
 * @returns {{ headers: string[], rows: Record<string, string|number|undefined>[], sheetName: string }}
 */
export function parseExcelBuffer(buffer) {
  const wb = XLSX.read(buffer, { type: "buffer" });
  const sheetName = wb.SheetNames[0];
  if (!sheetName) {
    throw new Error("Workbook has no sheets.");
  }
  const sheet = wb.Sheets[sheetName];
  const aoa = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: "" });
  if (!aoa.length) {
    throw new Error("Sheet is empty.");
  }
  const headerRow = aoa[0].map((h) => String(h ?? "").trim());
  const headers = headerRow.filter((h) => h.length > 0);
  if (!headers.length) {
    throw new Error("First row must contain column headers.");
  }
  const rows = [];
  for (let r = 1; r < aoa.length; r++) {
    const line = aoa[r];
    const obj = {};
    let any = false;
    for (let c = 0; c < headerRow.length; c++) {
      const key = headerRow[c];
      if (!key) continue;
      const v = line[c];
      const str =
        v === undefined || v === null || v === ""
          ? ""
          : typeof v === "number"
            ? String(v)
            : String(v).trim();
      if (str) any = true;
      obj[key] = str;
    }
    if (any) rows.push(obj);
  }
  return { headers, rows, sheetName };
}
