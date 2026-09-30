// AI bridge — run this on a machine where Claude Code is installed and logged
// in, when the app itself runs somewhere without it (e.g. a hosted server).
//
//   npm run bridge
//
// It connects to the app, receives analyst jobs, runs them with the local
// `claude` CLI (your subscription, no API key), and streams the output back.
// Claude reads app data through the app's own MCP endpoint.
//
// Config via environment or a .env.bridge file next to package.json:
//   SITE_URL          where the app runs, e.g. https://provenance.example.com
//   AI_BRIDGE_TOKEN   shared secret; must match the app's AI_BRIDGE_TOKEN
//   CLAUDE_BIN        optional path to the claude binary

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { resolveClaudeBin, runClaude } from "../src/lib/ai/claude-cli.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const envFile = path.join(root, ".env.bridge");
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, "$2");
  }
}

const SITE_URL = (process.env.SITE_URL || "").replace(/\/+$/, "");
const TOKEN = process.env.AI_BRIDGE_TOKEN || "";
const BIN = resolveClaudeBin();

if (!SITE_URL || !TOKEN) {
  console.error("Set SITE_URL and AI_BRIDGE_TOKEN (environment or .env.bridge).");
  process.exit(1);
}
if (!BIN) {
  console.error("Claude Code CLI not found. Install Claude Code or set CLAUDE_BIN.");
  process.exit(1);
}

console.log(`[bridge] app:    ${SITE_URL}`);
console.log(`[bridge] claude: ${BIN}`);

const auth = { Authorization: `Bearer ${TOKEN}` };
const running = new Map(); // jobId -> AbortController

async function post(urlPath, body) {
  try {
    const res = await fetch(`${SITE_URL}${urlPath}`, {
      method: "POST",
      headers: { "content-type": "application/json", ...auth },
      body: JSON.stringify(body),
    });
    return res.ok;
  } catch (err) {
    console.error(`[bridge] ${urlPath}: ${err.message}`);
    return false;
  }
}

async function runJob(job) {
  const short = job.jobId.slice(0, 8);
  const controller = new AbortController();
  running.set(job.jobId, controller);
  console.log(`[bridge] job ${short} started (${job.model})`);
  const started = Date.now();

  // Batch progress so a long answer isn't hundreds of tiny requests.
  let pending = [];
  const flush = async () => {
    if (!pending.length) return;
    const events = pending;
    pending = [];
    await post("/api/ai/bridge/delta", { jobId: job.jobId, events });
  };
  const timer = setInterval(flush, 250);

  try {
    const { text } = await runClaude({
      bin: BIN,
      prompt: job.prompt,
      systemPrompt: job.systemPrompt,
      model: job.model,
      tools: ["WebSearch", "WebFetch"],
      mcpServers: {
        provenance: {
          type: "http",
          url: `${SITE_URL}${job.mcpPath}`,
          headers: job.mcpHeaders,
        },
      },
      signal: controller.signal,
      onEvent: (e) => {
        pending.push(e);
        if (e.type === "tool") console.log(`[bridge] job ${short}: ${e.label}`);
      },
    });
    clearInterval(timer);
    await flush();
    await post("/api/ai/bridge/result", { jobId: job.jobId, ok: true, text });
    console.log(`[bridge] job ${short} done in ${((Date.now() - started) / 1000).toFixed(1)}s`);
  } catch (err) {
    clearInterval(timer);
    await flush();
    await post("/api/ai/bridge/result", { jobId: job.jobId, ok: false, text: err.message });
    console.error(`[bridge] job ${short} failed: ${err.message}`);
  } finally {
    running.delete(job.jobId);
  }
}

function parseEvent(chunk) {
  let event = "message";
  let data = "";
  for (const line of chunk.split("\n")) {
    if (line.startsWith("event:")) event = line.slice(6).trim();
    else if (line.startsWith("data:")) data += line.slice(5).trim();
  }
  return data ? { event, data } : null;
}

async function connect() {
  const res = await fetch(`${SITE_URL}/api/ai/bridge/events`, {
    headers: { Accept: "text/event-stream", ...auth },
  });
  if (!res.ok || !res.body) throw new Error(`connect failed: HTTP ${res.status}`);
  console.log("[bridge] connected — waiting for jobs");

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) throw new Error("connection closed");
    buf += decoder.decode(value, { stream: true });
    let idx;
    while ((idx = buf.indexOf("\n\n")) !== -1) {
      const msg = parseEvent(buf.slice(0, idx));
      buf = buf.slice(idx + 2);
      if (!msg) continue;
      let payload;
      try {
        payload = JSON.parse(msg.data);
      } catch {
        continue;
      }
      if (msg.event === "job" && !running.has(payload.jobId)) void runJob(payload);
      if (msg.event === "cancel") running.get(payload.jobId)?.abort();
    }
  }
}

let backoff = 1000;
for (;;) {
  try {
    await connect();
    backoff = 1000;
  } catch (err) {
    console.error(`[bridge] ${err.message}`);
  }
  console.log(`[bridge] reconnecting in ${backoff / 1000}s`);
  await new Promise((r) => setTimeout(r, backoff));
  backoff = Math.min(backoff * 2, 30_000);
}
