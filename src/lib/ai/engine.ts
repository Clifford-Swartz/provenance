import { randomBytes, randomUUID } from "node:crypto";
import { resolveClaudeBin, runClaude, type ClaudeEvent } from "./claude-cli.mjs";

/*
 * Runs Claude through the Claude Code CLI — the user's own logged-in
 * subscription, no API key. Two ways to reach it:
 *
 *   local   this server spawns `claude -p` itself (it runs on a machine
 *           with Claude Code installed).
 *   bridge  a desktop running `npm run bridge` connects to
 *           /api/ai/bridge/events, receives jobs, runs Claude there and
 *           posts the output back. Lets the app be hosted elsewhere.
 *
 * AI_MODE=auto (default) uses local when a claude binary is found, else bridge.
 * Either way Claude reads app data through the MCP endpoint at /api/mcp.
 */

export const AI_MODEL = process.env.AI_MODEL || "opus";
const MODE = (process.env.AI_MODE ?? "auto").toLowerCase();
const BRIDGE_TOKEN = process.env.AI_BRIDGE_TOKEN ?? "";
const JOB_TIMEOUT_MS = 15 * 60_000;
export const MCP_PATH = "/api/mcp";

interface BridgeJob {
  id: string;
  payload: Record<string, unknown>;
  onEvent: (e: ClaudeEvent) => void;
  resolve: (text: string) => void;
  reject: (err: Error) => void;
  dispatched: boolean;
  timer: NodeJS.Timeout;
}

interface Bridge {
  id: string;
  send: (event: string, data: unknown) => boolean;
  connectedAt: number;
}

interface AiState {
  mcpToken: string;
  bridge: Bridge | null;
  jobs: Map<string, BridgeJob>;
  bin: { value: string | null; checkedAt: number } | null;
}

const g = globalThis as unknown as { __ai?: AiState };
const state = (g.__ai ??= {
  // Guards /api/mcp; handed to Claude (directly or via the bridge) per run.
  // Set AI_MCP_TOKEN to keep it stable, e.g. to connect your own Claude Code.
  mcpToken: process.env.AI_MCP_TOKEN || randomBytes(24).toString("hex"),
  bridge: null,
  jobs: new Map(),
  bin: null,
});

export function mcpToken() {
  return state.mcpToken;
}

function localBin() {
  if (!state.bin || Date.now() - state.bin.checkedAt > 60_000) {
    state.bin = { value: resolveClaudeBin(), checkedAt: Date.now() };
  }
  return state.bin.value;
}

export interface AiStatus {
  mode: "local" | "bridge";
  ready: boolean;
  model: string;
  detail: string;
}

export function aiStatus(): AiStatus {
  const bin = MODE === "bridge" ? null : localBin();
  if (bin && MODE !== "bridge") {
    return { mode: "local", ready: true, model: AI_MODEL, detail: `Using Claude Code at ${bin}` };
  }
  if (MODE === "local") {
    return {
      mode: "local",
      ready: false,
      model: AI_MODEL,
      detail: "AI_MODE=local but no Claude Code CLI was found. Install Claude Code or set CLAUDE_BIN.",
    };
  }
  if (!BRIDGE_TOKEN) {
    return {
      mode: "bridge",
      ready: false,
      model: AI_MODEL,
      detail:
        "No Claude Code CLI on this server. Set AI_BRIDGE_TOKEN here and run `npm run bridge` on a machine that has Claude Code.",
    };
  }
  return {
    mode: "bridge",
    ready: !!state.bridge,
    model: AI_MODEL,
    detail: state.bridge
      ? "Bridge connected"
      : "Waiting for a bridge. Run `npm run bridge` on a machine with Claude Code.",
  };
}

// ---------------------------------------------------------------- bridge side

export function bridgeTokenOk(token: string | null) {
  return !!BRIDGE_TOKEN && token === BRIDGE_TOKEN;
}

function dispatch(job: BridgeJob) {
  if (!state.bridge || job.dispatched) return;
  job.dispatched = state.bridge.send("job", { jobId: job.id, ...job.payload });
}

export function attachBridge(send: Bridge["send"]) {
  const bridge: Bridge = { id: randomUUID(), send, connectedAt: Date.now() };
  state.bridge = bridge;
  console.log("[ai] bridge connected");
  // Jobs that were in flight on a previous connection are sent again.
  for (const job of state.jobs.values()) {
    job.dispatched = false;
    dispatch(job);
  }
  return bridge.id;
}

export function detachBridge(id: string) {
  if (state.bridge?.id === id) {
    state.bridge = null;
    console.log("[ai] bridge disconnected");
  }
}

export function bridgeEvents(jobId: string, events: ClaudeEvent[]) {
  const job = state.jobs.get(jobId);
  if (!job) return false;
  for (const e of events) job.onEvent(e);
  return true;
}

export function bridgeResult(jobId: string, ok: boolean, text: string) {
  const job = state.jobs.get(jobId);
  if (!job) return false;
  clearTimeout(job.timer);
  state.jobs.delete(jobId);
  if (ok) job.resolve(text);
  else job.reject(new Error(text || "Bridge run failed"));
  return true;
}

function runViaBridge(
  payload: Record<string, unknown>,
  onEvent: (e: ClaudeEvent) => void,
  signal?: AbortSignal,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const id = randomUUID();
    const job: BridgeJob = {
      id,
      payload,
      onEvent,
      resolve,
      reject,
      dispatched: false,
      timer: setTimeout(() => {
        state.jobs.delete(id);
        reject(new Error(state.bridge ? "Timed out" : "No bridge connected — run `npm run bridge`"));
      }, JOB_TIMEOUT_MS),
    };
    signal?.addEventListener(
      "abort",
      () => {
        state.bridge?.send("cancel", { jobId: id });
        bridgeResult(id, false, "Stopped");
      },
      { once: true },
    );
    state.jobs.set(id, job);
    dispatch(job);
  });
}

// ---------------------------------------------------------------- entry point

export interface RunOptions {
  systemPrompt: string;
  prompt: string;
  /** Sent to /api/mcp with every tool call, so graph tools reach this run's browser. */
  runId: string;
  /** Origin Claude should use to reach this app's MCP endpoint in local mode. */
  origin: string;
  onEvent: (e: ClaudeEvent) => void;
  signal?: AbortSignal;
}

export const RUN_HEADER = "x-provenance-run";

export async function runAi(opts: RunOptions): Promise<string> {
  const status = aiStatus();
  const mcpHeaders = { Authorization: `Bearer ${state.mcpToken}`, [RUN_HEADER]: opts.runId };
  if (status.mode === "local") {
    if (!status.ready) throw new Error(status.detail);
    const { text } = await runClaude({
      bin: localBin() ?? undefined,
      prompt: opts.prompt,
      systemPrompt: opts.systemPrompt,
      model: AI_MODEL,
      tools: ["WebSearch", "WebFetch"],
      mcpServers: {
        provenance: {
          type: "http",
          url: `${opts.origin}${MCP_PATH}`,
          headers: mcpHeaders,
        },
      },
      onEvent: opts.onEvent,
      signal: opts.signal,
    });
    return text;
  }
  if (!BRIDGE_TOKEN) throw new Error(status.detail);
  return runViaBridge(
    {
      prompt: opts.prompt,
      systemPrompt: opts.systemPrompt,
      model: AI_MODEL,
      // The bridge joins this with its SITE_URL.
      mcpPath: MCP_PATH,
      mcpHeaders,
    },
    opts.onEvent,
    opts.signal,
  );
}
