import { NextResponse, type NextRequest } from "next/server";
import { BadRequest, handle } from "@/lib/api";
import { getChat } from "@/lib/ai/chats";
import type { GraphContext } from "@/lib/ai/graph-actions";
import { RunBusy, runStream, startRun } from "@/lib/ai/runs";

const ADDRESS = /^0x[0-9a-f]{40}$/i;

/** The visualizer's state as sent by the browser; untrusted, so re-shaped and capped. */
function parseGraphContext(raw: unknown): GraphContext | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const g = raw as Record<string, unknown>;
  const addresses = (v: unknown, max: number) =>
    (Array.isArray(v) ? v : []).filter((a): a is string => typeof a === "string" && ADDRESS.test(a)).slice(0, max);
  const tokens = Array.isArray(g.tokens)
    ? g.tokens.filter((t): t is string => typeof t === "string").map((t) => t.slice(0, 20)).slice(0, 20)
    : [];
  return {
    roots: addresses(g.roots, 10),
    visible: addresses(g.visible, 40),
    nodeCount: Math.max(0, Math.min(10_000, Number(g.nodeCount) || 0)),
    selected: typeof g.selected === "string" && ADDRESS.test(g.selected) ? g.selected : null,
    tokens: tokens.length ? tokens : null,
    days: Number(g.days) > 0 ? Math.min(3650, Number(g.days)) : null,
  };
}

/** Sends a question and streams the answer back as server-sent events. */
export const POST = handle(async (req: NextRequest, ctx: RouteContext<"/api/ai/chats/[id]/messages">) => {
  const { id } = await ctx.params;
  const chat = getChat(id);
  if (!chat) return NextResponse.json({ error: "Chat not found" }, { status: 404 });
  const body = (await req.json().catch(() => ({}))) as { content?: unknown; graph?: unknown };
  const content = typeof body.content === "string" ? body.content.trim().slice(0, 4000) : "";
  if (!content) throw new BadRequest("Message is empty");
  try {
    const run = await startRun(chat, content, req.nextUrl.origin, { graph: parseGraphContext(body.graph) });
    return runStream(id, run);
  } catch (err) {
    if (err instanceof RunBusy) return NextResponse.json({ error: err.message }, { status: 409 });
    throw err;
  }
});
