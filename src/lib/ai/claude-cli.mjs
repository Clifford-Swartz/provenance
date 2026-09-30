// Runs the Claude Code CLI headlessly (`claude -p`) on whatever machine has it
// logged in, and streams what it does. Shared by the Next.js server (local
// mode) and scripts/ai-bridge.mjs (bridge mode), so it is plain ESM with no
// app imports.
//
// Isolation: Claude only gets the tools named in `tools` plus the MCP servers
// in `mcpServers`. The user's settings files (and their hooks), skills, and
// own MCP servers are not loaded, and the process runs in an empty directory.
// (--safe-mode would be stricter but also drops --mcp-config servers.)

import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const EXE = process.platform === "win32" ? ".exe" : "";

/** Newest "1.2.3" first. */
function byVersionDesc(a, b) {
  for (let i = 0; i < 3; i++) if (a.v[i] !== b.v[i]) return b.v[i] - a.v[i];
  return 0;
}

/**
 * Finds a usable `claude` binary: CLAUDE_BIN, the VS Code extension's bundled
 * binary (newest version), the native installer's location, then PATH.
 * Returns null when none exists.
 */
export function resolveClaudeBin(configured = process.env.CLAUDE_BIN) {
  if (configured && fs.existsSync(configured)) return configured;

  const home = os.homedir();
  for (const editor of [".vscode", ".vscode-insiders", ".cursor", ".windsurf"]) {
    const extDir = path.join(home, editor, "extensions");
    if (!fs.existsSync(extDir)) continue;
    const candidates = fs
      .readdirSync(extDir)
      .map((name) => {
        const m = name.match(/^anthropic\.claude-code-(\d+)\.(\d+)\.(\d+)/);
        return m ? { name, v: [+m[1], +m[2], +m[3]] } : null;
      })
      .filter(Boolean)
      .sort(byVersionDesc);
    for (const c of candidates) {
      const bin = path.join(extDir, c.name, "resources", "native-binary", `claude${EXE}`);
      if (fs.existsSync(bin)) return bin;
    }
  }

  for (const bin of [
    path.join(home, ".local", "bin", `claude${EXE}`),
    path.join(home, ".claude", "local", `claude${EXE}`),
  ]) {
    if (fs.existsSync(/* turbopackIgnore: true */ bin)) return bin;
  }

  const names = process.platform === "win32" ? ["claude.exe", "claude.cmd"] : ["claude"];
  for (const dir of (process.env.PATH || "").split(path.delimiter)) {
    for (const name of names) {
      const bin = path.join(/* turbopackIgnore: true */ dir, name);
      if (dir && fs.existsSync(/* turbopackIgnore: true */ bin)) return bin;
    }
  }
  return configured || null;
}

function trim(value, n = 90) {
  const s = String(value ?? "")
    .replace(/\s+/g, " ")
    // 0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045 → 0xd8dA…6045
    .replace(/\b(0x[0-9a-fA-F]{4})[0-9a-fA-F]{32}([0-9a-fA-F]{4})\b/g, "$1…$2")
    .trim();
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
}

/** A short human description of a tool call, e.g. "Search the web: binance hack". */
export function describeTool(name, input) {
  const i = input && typeof input === "object" ? input : {};
  if (/^mcp__[^_]+__/.test(name)) {
    const tool = name.replace(/^mcp__[^_]+__/, "").replace(/_/g, " ");
    const arg = i.address || i.slug || i.query || i.addresses?.join?.(", ") || "";
    return arg ? `${tool}: ${trim(arg, 60)}` : tool;
  }
  if (name === "WebSearch") return `Search the web: ${trim(i.query)}`;
  if (name === "WebFetch") return `Read ${trim(i.url)}`;
  return name;
}

/**
 * Runs one prompt and resolves with the final assistant text.
 *
 * @param {object} opts
 * @param {string} opts.prompt            User prompt (sent on stdin).
 * @param {string} opts.systemPrompt      Replaces Claude Code's default system prompt.
 * @param {string} [opts.model]           e.g. "opus", "sonnet".
 * @param {string[]} [opts.tools]         Built-in tools to enable (e.g. WebSearch).
 * @param {object} [opts.mcpServers]      { name: { type: "http", url, headers } }
 * @param {(e: {type: "delta", text: string} | {type: "tool", label: string}) => void} [opts.onEvent]
 * @param {AbortSignal} [opts.signal]
 * @param {string} [opts.bin]
 * @returns {Promise<{ text: string, costUsd: number | null }>}
 */
export function runClaude(opts) {
  const bin = opts.bin || resolveClaudeBin();
  if (!bin) return Promise.reject(new Error("Claude Code CLI not found. Install it or set CLAUDE_BIN."));

  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "provenance-ai-"));
  const systemFile = path.join(workDir, "system.md");
  const mcpFile = path.join(workDir, "mcp.json");
  fs.writeFileSync(systemFile, opts.systemPrompt ?? "");
  fs.writeFileSync(mcpFile, JSON.stringify({ mcpServers: opts.mcpServers ?? {} }));

  const tools = opts.tools ?? ["WebSearch", "WebFetch"];
  const allowed = [...tools, ...Object.keys(opts.mcpServers ?? {}).map((n) => `mcp__${n}`)];
  const args = [
    "-p",
    "--output-format", "stream-json",
    "--include-partial-messages",
    "--verbose",
    "--system-prompt-file", systemFile,
    "--tools", tools.join(","),
    "--allowedTools", allowed.join(","),
    // Anything not pre-approved above is refused rather than prompted for.
    "--permission-mode", "dontAsk",
    "--mcp-config", mcpFile,
    "--strict-mcp-config",
    "--disable-slash-commands",
    "--no-session-persistence",
    "--setting-sources", "",
  ];
  if (opts.model) args.push("--model", opts.model);

  const cleanup = () => fs.rm(workDir, { recursive: true, force: true }, () => {});

  return new Promise((resolve, reject) => {
    // A real .exe must not go through a shell (paths with spaces break);
    // npm's claude.cmd shim needs one.
    const useShell = process.platform === "win32" && /\.(cmd|bat)$/i.test(bin);
    let child;
    try {
      // With a shell, Node joins args unquoted, so quote them (empty ones included).
      child = useShell
        ? spawn(/* turbopackIgnore: true */ `"${bin}"`, args.map((a) => `"${a.replace(/"/g, '\\"')}"`), {
            cwd: workDir,
            shell: true,
            windowsHide: true,
          })
        : spawn(/* turbopackIgnore: true */ bin, args, { cwd: workDir, windowsHide: true });
    } catch (err) {
      cleanup();
      reject(err);
      return;
    }

    const onAbort = () => child.kill();
    opts.signal?.addEventListener("abort", onAbort, { once: true });

    // With --include-partial-messages everything arrives as stream events;
    // whole "assistant" messages repeat it, so they are only a fallback.
    const state = { text: "", sawStream: false, result: null, cost: null, blocks: {} };
    const emit = (e) => {
      try {
        opts.onEvent?.(e);
      } catch {
        /* listener errors must not kill the run */
      }
    };

    const handle = (evt) => {
      if (!evt || typeof evt !== "object") return;
      if (evt.type === "stream_event" && evt.event) {
        state.sawStream = true;
        const sub = evt.event;
        if (sub.type === "content_block_delta" && sub.delta?.type === "text_delta" && sub.delta.text) {
          state.text += sub.delta.text;
          emit({ type: "delta", text: sub.delta.text });
        } else if (sub.type === "content_block_start" && sub.content_block?.type === "tool_use") {
          state.blocks[sub.index] = { name: sub.content_block.name, json: "" };
        } else if (sub.type === "content_block_delta" && sub.delta?.type === "input_json_delta") {
          if (state.blocks[sub.index]) state.blocks[sub.index].json += sub.delta.partial_json ?? "";
        } else if (sub.type === "content_block_stop" && state.blocks[sub.index]) {
          const block = state.blocks[sub.index];
          delete state.blocks[sub.index];
          let input = null;
          try {
            input = JSON.parse(block.json || "{}");
          } catch {
            /* partial JSON */
          }
          emit({ type: "tool", label: describeTool(block.name, input) });
        } else if (sub.type === "message_start" && state.text && !state.text.endsWith("\n\n")) {
          // A new model turn after tool use; keep paragraphs apart.
          state.text += "\n\n";
          emit({ type: "delta", text: "\n\n" });
        }
        return;
      }
      if (evt.type === "assistant" && !state.sawStream && Array.isArray(evt.message?.content)) {
        for (const block of evt.message.content) {
          if (block.type === "text" && block.text) {
            state.text += block.text;
            emit({ type: "delta", text: block.text });
          } else if (block.type === "tool_use") {
            emit({ type: "tool", label: describeTool(block.name, block.input) });
          }
        }
        return;
      }
      if (evt.type === "result") {
        if (typeof evt.result === "string") state.result = evt.result;
        if (typeof evt.total_cost_usd === "number") state.cost = evt.total_cost_usd;
      }
    };

    let buf = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      buf += chunk.toString();
      let idx;
      while ((idx = buf.indexOf("\n")) !== -1) {
        const line = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 1);
        if (!line) continue;
        try {
          handle(JSON.parse(line));
        } catch {
          /* not JSON */
        }
      }
    });
    child.stderr.on("data", (d) => {
      stderr += d.toString();
    });
    child.on("error", (err) => {
      cleanup();
      reject(err);
    });
    child.on("close", (code) => {
      opts.signal?.removeEventListener("abort", onAbort);
      cleanup();
      if (buf.trim()) {
        try {
          handle(JSON.parse(buf.trim()));
        } catch {
          /* ignore */
        }
      }
      if (opts.signal?.aborted) {
        reject(new Error("Stopped"));
        return;
      }
      if (code !== 0 && !state.text) {
        reject(new Error(`claude exited with code ${code}: ${stderr.trim().slice(0, 400)}`));
        return;
      }
      // The final model turn is the answer; earlier turns are thinking-aloud
      // between tool calls, so prefer the result event when present.
      resolve({ text: (state.result ?? state.text).trim(), costUsd: state.cost });
    });

    child.stdin.write(opts.prompt);
    child.stdin.end();
  });
}
