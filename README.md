# FormBridge

React + Node app: upload an Excel file, map columns to a public Google Form, then submit each row with Puppeteer and configurable delays.

## Requirements

- Node.js 18+
- Network access (downloads Chromium for Puppeteer on first install)

## Setup

```bash
npm install
```

## Development

From the repository root:

```bash
npm run dev
```

- React UI: http://localhost:5173 (proxies `/api` to the API; Vite waits for `formbridge-dev-port.txt` so the port can differ from 3001)
- API: defaults to http://127.0.0.1:3001; if that port is busy, the server tries the next ports up to 3020 and writes the chosen port to `formbridge-dev-port.txt` for the dev proxy. Override with `PORT` / `VITE_API_PORT`.

Use **Preview mapping** after choosing a file and pasting the form URL, then **Start submission**.

If Google shows **“Sign in to save progress”** (e.g. Filipino *Mag-sign in sa Google…*), the form is nudging responders to log in; turn that off in the form settings or allow **anyone with the link** without login. For debugging, set **`HEADFUL=1`** in the environment before starting the server so Puppeteer uses a visible window (PowerShell: `$env:HEADFUL='1'; npm run dev`).

## Production build

```bash
npm run build
npm run start
```

Serve the `client/dist` static files with your preferred server, or extend the Express app to serve them.
