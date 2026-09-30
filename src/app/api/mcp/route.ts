import { NextResponse, type NextRequest } from "next/server";
import { mcpToken, RUN_HEADER } from "@/lib/ai/engine";
import { activeRun } from "@/lib/ai/runs";
import { callTool, listTools, type ToolContext } from "@/lib/ai/tools";

/*
 * Minimal MCP server (Streamable HTTP transport, stateless, JSON responses)
 * exposing the app's read-only data tools to Claude. Only callers holding
 * this server's token — handed to Claude per run — are accepted.
 */

type Id = string | number;

interface RpcMessage {
  jsonrpc?: string;
  id?: Id | null;
  method?: string;
  params?: Record<string, unknown>;
}

const DEFAULT_PROTOCOL = "2025-06-18";

const reply = (id: Id, result: unknown) => ({ jsonrpc: "2.0", id, result });
const fail = (id: Id | null, code: number, message: string) => ({
  jsonrpc: "2.0",
  id,
  error: { code, message },
});

async function handleMessage(msg: RpcMessage, ctx: ToolContext) {
  // Notifications (no id) need no answer.
  if (msg.id === undefined || msg.id === null) return null;
  switch (msg.method) {
    case "initialize": {
      const requested = msg.params?.protocolVersion;
      return reply(msg.id, {
        // The methods below are unchanged across protocol revisions, so echo the client's.
        protocolVersion:
          typeof requested === "string" && /^\d{4}-\d{2}-\d{2}$/.test(requested) ? requested : DEFAULT_PROTOCOL,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "provenance", version: "0.1.0" },
        instructions:
          "Live on-chain data from the Provenance app: labels, entities, balances, transfers, counterparties and large transfers. All tools are read-only.",
      });
    }
    case "ping":
      return reply(msg.id, {});
    case "tools/list":
      return reply(msg.id, {
        tools: listTools(ctx).map(({ name, description, inputSchema, graphOnly }) => ({
          name,
          description,
          inputSchema,
          // Graph tools change what the user sees, never any stored data.
          annotations: { readOnlyHint: !graphOnly, openWorldHint: true },
        })),
      });
    case "tools/call": {
      const name = String(msg.params?.name ?? "");
      const args = (msg.params?.arguments ?? {}) as Record<string, unknown>;
      const result = await callTool(name, args, ctx);
      return reply(msg.id, { content: [{ type: "text", text: result.text }], isError: result.isError });
    }
    default:
      return fail(msg.id, -32601, `Method not found: ${msg.method}`);
  }
}

export async function POST(req: NextRequest) {
  const auth = req.headers.get("authorization") ?? "";
  if (auth !== `Bearer ${mcpToken()}`) {
    return NextResponse.json(fail(null, -32001, "Unauthorized"), { status: 401 });
  }

  let body: RpcMessage | RpcMessage[];
  try {
    body = (await req.json()) as RpcMessage | RpcMessage[];
  } catch {
    return NextResponse.json(fail(null, -32700, "Parse error"), { status: 400 });
  }

  // Which chat run this call belongs to (set per run in the MCP config).
  const runId = req.headers.get(RUN_HEADER);
  const ctx: ToolContext = { runId, graph: !!(runId && activeRun(runId)?.graph) };

  if (Array.isArray(body)) {
    const replies = (await Promise.all(body.map((m) => handleMessage(m, ctx)))).filter((r) => r !== null);
    return replies.length ? NextResponse.json(replies) : new Response(null, { status: 202 });
  }
  const result = await handleMessage(body, ctx);
  return result ? NextResponse.json(result) : new Response(null, { status: 202 });
}

// No server-initiated stream and no sessions.
export function GET() {
  return new Response(null, { status: 405, headers: { allow: "POST" } });
}

export function DELETE() {
  return new Response(null, { status: 405, headers: { allow: "POST" } });
}
