import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { mergeManualMappings } from "../../shared/mappingMerge.js";

function newManualRow() {
  return {
    uid: typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : String(Math.random()),
    entryId: "entry.716312871",
    header: "",
    questionLabel: "",
  };
}

const defaultFormUrl = "";

export default function App() {
  const [health, setHealth] = useState("");
  const [formUrl, setFormUrl] = useState(defaultFormUrl);
  const [file, setFile] = useState(null);
  const [baseDelaySec, setBaseDelaySec] = useState(5);
  const [jitterPercent, setJitterPercent] = useState(25);
  const [useJitter, setUseJitter] = useState(true);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState("");
  const [preview, setPreview] = useState(null);
  const [jobId, setJobId] = useState(null);
  const [jobLog, setJobLog] = useState("");
  const [jobRunning, setJobRunning] = useState(false);
  const [manualRows, setManualRows] = useState([]);
  const esRef = useRef(null);

  const mergedMapping = useMemo(() => {
    if (!preview?.headers) return [];
    return mergeManualMappings(preview.mapping || [], manualRows, preview.headers || []);
  }, [preview?.previewId, preview?.mapping, preview?.headers, manualRows]);

  useEffect(() => {
    if (!preview?.previewId) return;
    setManualRows([newManualRow()]);
  }, [preview?.previewId]);

  useEffect(() => {
    fetch("/api/health", { cache: "no-store" })
      .then((r) => r.json())
      .then((j) => setHealth(j.ok ? "Server connected" : "Server issue"))
      .catch(() => setHealth("Server offline (start `npm run dev` from repo root)"));
  }, []);

  const appendLog = useCallback((line) => {
    setJobLog((prev) => (prev ? `${prev}\n${line}` : line));
  }, []);

  const disconnectStream = useCallback(() => {
    if (esRef.current) {
      esRef.current.close();
      esRef.current = null;
    }
  }, []);

  const connectStream = useCallback(
    (id) => {
      disconnectStream();
      const es = new EventSource(`/api/jobs/${id}/stream`);
      esRef.current = es;
      es.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data);
          if (msg.type === "connected") appendLog("Stream connected.");
          else if (msg.type === "start") appendLog(`Starting job: ${msg.total} row(s).`);
          else if (msg.type === "row_start") appendLog(`Row ${msg.rowIndex + 1} / ${msg.total} …`);
          else if (msg.type === "row_ok") appendLog(`Row ${msg.rowIndex + 1} submitted.`);
          else if (msg.type === "row_error") appendLog(`Row ${msg.rowIndex + 1} failed: ${msg.message}`);
          else if (msg.type === "wait") appendLog(`Waiting ${msg.ms} ms before next row…`);
          else if (msg.type === "cancelled") appendLog(`Cancelled after row ${msg.atRow + 1}.`);
          else if (msg.type === "complete") appendLog("All rows processed.");
          else if (msg.type === "fatal") appendLog(`Fatal: ${msg.message}`);
          else appendLog(JSON.stringify(msg));
        } catch {
          appendLog(ev.data);
        }
      };
      es.onerror = () => {
        appendLog("(stream error — check server console)");
      };
    },
    [appendLog, disconnectStream]
  );

  useEffect(() => () => disconnectStream(), [disconnectStream]);

  async function runPreview() {
    setPreviewError("");
    setPreview(null);
    if (!file) {
      setPreviewError("Choose an Excel file first.");
      return;
    }
    if (!formUrl.trim()) {
      setPreviewError("Enter the Google Form URL.");
      return;
    }
    setPreviewLoading(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("formUrl", formUrl.trim());
      const r = await fetch("/api/preview", { method: "POST", body: fd });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || r.statusText);
      setPreview(j);
    } catch (e) {
      setPreviewError(e instanceof Error ? e.message : String(e));
    } finally {
      setPreviewLoading(false);
    }
  }

  async function startJob() {
    if (!preview?.previewId) return;
    setJobLog("");
    setJobRunning(true);
    setJobId(null);
    try {
      const r = await fetch("/api/jobs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          previewId: preview.previewId,
          baseDelayMs: Math.round(Number(baseDelaySec) * 1000) || 0,
          jitterPercent: Number(jitterPercent) || 0,
          useJitter,
          manualMappings: manualRows
            .filter((r) => r.entryId?.trim() && r.header?.trim())
            .map((r) => ({
              entryId: r.entryId.trim(),
              header: r.header.trim(),
              questionLabel: r.questionLabel?.trim() || undefined,
            })),
        }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || r.statusText);
      setJobId(j.jobId);
      connectStream(j.jobId);
      appendLog(`Job ${j.jobId} accepted.`);
    } catch (e) {
      appendLog(e instanceof Error ? e.message : String(e));
      setJobRunning(false);
    }
  }

  async function stopJob() {
    if (!jobId) return;
    try {
      await fetch(`/api/jobs/${jobId}/cancel`, { method: "POST" });
      appendLog("Cancel requested.");
    } catch (e) {
      appendLog(e instanceof Error ? e.message : String(e));
    }
  }

  useEffect(() => {
    if (!jobId || !jobRunning) return;
    const t = setInterval(async () => {
      try {
        const r = await fetch(`/api/jobs/${jobId}`, { cache: "no-store" });
        const j = await r.json();
        if (j.status === "done" || j.status === "error" || j.status === "cancelled") {
          setJobRunning(false);
          clearInterval(t);
        }
      } catch {
        /* ignore */
      }
    }, 800);
    return () => clearInterval(t);
  }, [jobId, jobRunning]);

  return (
    <>
      <h1>FormBridge</h1>
      <p className="sub">Upload an Excel file and submit each row to a public Google Form using Puppeteer, with delays between submissions.</p>
      <p className="muted">{health}</p>

      <div className="card">
        <label htmlFor="formUrl">Google Form URL</label>
        <input
          id="formUrl"
          type="text"
          placeholder="https://docs.google.com/forms/d/e/…/viewform"
          value={formUrl}
          onChange={(e) => setFormUrl(e.target.value)}
        />
        <div className="row" style={{ marginTop: "1rem" }}>
          <div>
            <label htmlFor="file">Excel file (.xlsx / .xls)</label>
            <input id="file" type="file" accept=".xlsx,.xls,application/vnd.ms-excel" onChange={(e) => setFile(e.target.files?.[0] || null)} />
          </div>
          <div>
            <label htmlFor="delay">Delay between rows (seconds)</label>
            <input
              id="delay"
              type="number"
              min={0}
              step={1}
              value={baseDelaySec}
              onChange={(e) => setBaseDelaySec(e.target.value)}
            />
          </div>
          <div>
            <label htmlFor="jitter">Jitter (% ±)</label>
            <input
              id="jitter"
              type="number"
              min={0}
              max={50}
              value={jitterPercent}
              onChange={(e) => setJitterPercent(e.target.value)}
              disabled={!useJitter}
            />
          </div>
        </div>
        <label style={{ marginTop: "0.75rem", display: "flex", alignItems: "center", fontWeight: 600 }}>
          <input type="checkbox" checked={useJitter} onChange={(e) => setUseJitter(e.target.checked)} />
          Randomize delay (jitter)
        </label>
        <div className="actions">
          <button type="button" className="btn-primary" onClick={runPreview} disabled={previewLoading}>
            {previewLoading ? "Previewing…" : "Preview mapping"}
          </button>
        </div>
        {previewError ? <p className="err">{previewError}</p> : null}
      </div>

      {preview ? (
        <div className="card">
          <p>
            <strong>{preview.rowCount}</strong> data row(s) in sheet <strong>{preview.sheetName}</strong>. Preview id ready for submission.
          </p>
          {preview.unmatchedHeaders?.length ? (
            <p className="warn">Unmatched Excel columns: {preview.unmatchedHeaders.join(", ")}</p>
          ) : null}
          {preview.unusedQuestions?.length ? (
            <p className="warn">
              Unused form questions:{" "}
              {preview.unusedQuestions.map((u) => u.title || u.entryId).join("; ")}
            </p>
          ) : null}
          <h2 style={{ fontSize: "1.1rem", marginTop: "1rem" }}>Manual entry IDs (undetected or wrong match)</h2>
          <p className="muted" style={{ marginTop: 0 }}>
            Map a Google <code>entry.&lt;number&gt;</code> to an Excel column. Replaces any auto row that uses the same entry id or the same column.
          </p>
          {manualRows.map((row, idx) => (
            <div key={row.uid} className="row" style={{ marginTop: "0.65rem", alignItems: "flex-end" }}>
              <div style={{ flex: "1 1 220px" }}>
                <label htmlFor={`mentry-${row.uid}`}>Entry id</label>
                <input
                  id={`mentry-${row.uid}`}
                  type="text"
                  placeholder="entry.716312871"
                  value={row.entryId}
                  onChange={(e) => {
                    const v = e.target.value;
                    setManualRows((prev) => prev.map((r, i) => (i === idx ? { ...r, entryId: v } : r)));
                  }}
                />
              </div>
              <div style={{ flex: "1 1 220px" }}>
                <label htmlFor={`mhdr-${row.uid}`}>Excel column</label>
                <select
                  id={`mhdr-${row.uid}`}
                  value={row.header}
                  onChange={(e) => {
                    const v = e.target.value;
                    setManualRows((prev) => prev.map((r, i) => (i === idx ? { ...r, header: v } : r)));
                  }}
                >
                  <option value="">— choose column —</option>
                  {(preview.headers || []).map((h) => (
                    <option key={h} value={h}>
                      {h}
                    </option>
                  ))}
                </select>
              </div>
              <div style={{ flex: "1 1 200px" }}>
                <label htmlFor={`mlab-${row.uid}`}>Label (optional)</label>
                <input
                  id={`mlab-${row.uid}`}
                  type="text"
                  placeholder="Form question title"
                  value={row.questionLabel}
                  onChange={(e) => {
                    const v = e.target.value;
                    setManualRows((prev) => prev.map((r, i) => (i === idx ? { ...r, questionLabel: v } : r)));
                  }}
                />
              </div>
              <div style={{ flex: "0 0 auto" }}>
                <button type="button" className="btn-secondary" onClick={() => setManualRows((prev) => prev.filter((_, i) => i !== idx))}>
                  Remove
                </button>
              </div>
            </div>
          ))}
          <div className="actions" style={{ marginTop: "0.75rem" }}>
            <button type="button" className="btn-secondary" onClick={() => setManualRows((prev) => [...prev, newManualRow()])}>
              Add manual row
            </button>
          </div>

          <h2 style={{ fontSize: "1.1rem", marginTop: "1.5rem" }}>Effective column → field</h2>
          <div style={{ overflowX: "auto" }}>
            <table>
              <thead>
                <tr>
                  <th>Excel column</th>
                  <th>Form question</th>
                  <th>Entry</th>
                  <th>Match</th>
                </tr>
              </thead>
              <tbody>
                {mergedMapping.map((m) => (
                  <tr key={m.header + m.entryId}>
                    <td>{m.header}</td>
                    <td>{m.questionLabel}</td>
                    <td>{m.entryId}</td>
                    <td>{m.matchType}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {preview.sampleRow ? (
            <p className="muted" style={{ marginTop: "0.75rem" }}>
              First row sample: {JSON.stringify(preview.sampleRow)}
            </p>
          ) : null}
          <div className="actions">
            <button type="button" className="btn-primary" onClick={startJob} disabled={jobRunning || !mergedMapping.length}>
              {jobRunning ? "Running…" : "Start submission"}
            </button>
            <button type="button" className="btn-danger" onClick={stopJob} disabled={!jobRunning}>
              Stop
            </button>
          </div>
        </div>
      ) : null}

      {jobLog ? (
        <div className="card">
          <h2 style={{ fontSize: "1.1rem", margin: "0 0 0.5rem" }}>Progress</h2>
          <div className="log">{jobLog}</div>
        </div>
      ) : null}
    </>
  );
}
