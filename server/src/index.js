import express from "express";
import http from "http";
import multer from "multer";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { v4 as uuidv4 } from "uuid";
import { parseExcelBuffer } from "./excel.js";
import { normalizeFormUrl } from "./formUrl.js";
import { discoverFormFields } from "./formScrape.js";
import { matchHeadersToFields } from "./matchHeaders.js";
import {
  storePreview,
  getPreview,
  runJob,
  subscribeJob,
  unsubscribeJob,
  emitJob,
  cancelJob,
  getJob,
  initJob,
} from "./jobs.js";
import { mergeManualMappings } from "../../shared/mappingMerge.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const UPLOADS = path.join(__dirname, "..", "uploads");
fs.mkdirSync(UPLOADS, { recursive: true });

const upload = multer({
  dest: UPLOADS,
  limits: { fileSize: 15 * 1024 * 1024 },
});

const app = express();
app.set("etag", false);
const PREFERRED_PORT = Number(process.env.PORT) || 3001;
const MAX_PORT_TRIES = 20;
const HOST = process.env.HOST || "127.0.0.1";
const repoRoot = path.join(__dirname, "..", "..");
const PORT_FILE = path.join(repoRoot, "formbridge-dev-port.txt");

app.use(express.json({ limit: "1mb" }));

app.use("/api", (_req, res, next) => {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, private");
  res.setHeader("Pragma", "no-cache");
  res.setHeader("Expires", "0");
  next();
});

app.get("/api/health", (_req, res) => {
  res.json({ ok: true, service: "formbridge-server" });
});

app.post("/api/preview", upload.single("file"), async (req, res) => {
  try {
    const formUrl = req.body?.formUrl || req.body?.form_url;
    if (!req.file) {
      return res.status(400).json({ error: "Excel file is required (field name: file)." });
    }
    const norm = normalizeFormUrl(formUrl);
    if (!norm.ok) {
      fs.unlink(req.file.path, () => {});
      return res.status(400).json({ error: norm.error });
    }

    const buf = fs.readFileSync(req.file.path);
    fs.unlink(req.file.path, () => {});

    const { headers, rows, sheetName } = parseExcelBuffer(buf);
    const formFields = await discoverFormFields(norm.viewformUrl);
    const { mapping, unmatchedHeaders, unusedQuestions } = matchHeadersToFields(headers, formFields);

    const sampleRow = rows[0] || null;
    const previewId = storePreview({
      viewformUrl: norm.viewformUrl,
      formUrl: formUrl.trim(),
      headers,
      rows,
      mapping,
      sheetName,
    });

    res.json({
      previewId,
      viewformUrl: norm.viewformUrl,
      sheetName,
      rowCount: rows.length,
      headers,
      mapping,
      unmatchedHeaders,
      unusedQuestions,
      sampleRow,
    });
  } catch (e) {
    if (req.file?.path) fs.unlink(req.file.path, () => {});
    const msg = e instanceof Error ? e.message : String(e);
    res.status(400).json({ error: msg });
  }
});

app.post("/api/jobs", async (req, res) => {
  try {
    const { previewId, baseDelayMs, jitterPercent, useJitter, manualMappings } = req.body || {};
    if (!previewId) {
      return res.status(400).json({ error: "previewId is required." });
    }
    const preview = getPreview(previewId);
    if (!preview) {
      return res.status(400).json({ error: "Preview expired or invalid. Run preview again." });
    }

    const base = Number(baseDelayMs);
    if (!Number.isFinite(base) || base < 0) {
      return res.status(400).json({ error: "baseDelayMs must be a non-negative number." });
    }

    const jitter = Number(jitterPercent);
    const jitterOk = Number.isFinite(jitter) ? Math.min(50, Math.max(0, jitter)) : 25;

    const mapping = mergeManualMappings(preview.mapping, Array.isArray(manualMappings) ? manualMappings : [], preview.headers || []);
    if (!mapping.length) {
      return res.status(400).json({ error: "No fields to submit. Add an auto mapping or at least one manual entry." });
    }

    const jobId = uuidv4();
    initJob(jobId);

    res.status(202).json({ jobId, message: "Job started. Connect to SSE stream for progress." });

    runJob(jobId, {
      viewformUrl: preview.viewformUrl,
      rows: preview.rows,
      mapping,
      baseDelayMs: base,
      jitterPercent: jitterOk,
      useJitter: Boolean(useJitter),
    }).catch((e) => {
      const msg = e instanceof Error ? e.message : String(e);
      emitJob(jobId, { type: "fatal", message: msg });
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    res.status(400).json({ error: msg });
  }
});

app.get("/api/jobs/:id", (req, res) => {
  const j = getJob(req.params.id);
  if (!j) return res.status(404).json({ error: "Job not found." });
  res.json(j);
});

app.post("/api/jobs/:id/cancel", (req, res) => {
  cancelJob(req.params.id);
  res.json({ ok: true });
});

app.get("/api/jobs/:id/stream", (req, res) => {
  const jobId = req.params.id;
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders?.();

  subscribeJob(jobId, res);
  res.write(`data: ${JSON.stringify({ type: "connected", jobId })}\n\n`);

  req.on("close", () => {
    unsubscribeJob(jobId, res);
  });
});

try {
  fs.unlinkSync(PORT_FILE);
} catch {
  /* ignore */
}

const httpServer = http.createServer(app);

/**
 * @param {number} port
 * @returns {Promise<number>}
 */
function listenOnPort(port) {
  return new Promise((resolve, reject) => {
    const onError = (err) => {
      httpServer.removeListener("error", onError);
      if (/** @type {NodeJS.ErrnoException} */ (err).code === "EADDRINUSE" && port < PREFERRED_PORT + MAX_PORT_TRIES - 1) {
        listenOnPort(port + 1).then(resolve).catch(reject);
      } else {
        reject(err);
      }
    };
    httpServer.once("error", onError);
    httpServer.listen(port, HOST, () => {
      httpServer.removeListener("error", onError);
      try {
        fs.writeFileSync(PORT_FILE, String(port), "utf8");
      } catch (e) {
        console.warn("Could not write formbridge-dev-port.txt:", e);
      }
      console.log(`FormBridge server http://${HOST}:${port}`);
      if (port !== PREFERRED_PORT) {
        console.warn(
          `Port ${PREFERRED_PORT} was in use; using ${port}. Vite will read formbridge-dev-port.txt for the API proxy.`
        );
      }
      resolve(port);
    });
  });
}

listenOnPort(PREFERRED_PORT).catch((err) => {
  console.error(err);
  process.exit(1);
});
