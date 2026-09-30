import { NextResponse, type NextRequest } from "next/server";
import type { ClaudeEvent } from "@/lib/ai/claude-cli.mjs";
import { bridgeEvents, bridgeTokenOk } from "@/lib/ai/engine";

/** Streaming progress (text and tool calls) for a job the bridge is running. */
export async function POST(req: NextRequest) {
  const token = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? null;
  if (!bridgeTokenOk(token)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = (await req.json().catch(() => ({}))) as { jobId?: string; events?: ClaudeEvent[] };
  const events = (body.events ?? []).filter(
    (e): e is ClaudeEvent =>
      (e?.type === "delta" && typeof e.text === "string") || (e?.type === "tool" && typeof e.label === "string"),
  );
  const known = bridgeEvents(String(body.jobId ?? ""), events);
  return NextResponse.json({ ok: known }, { status: known ? 200 : 404 });
}
