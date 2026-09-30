import type { NextRequest } from "next/server";
import { activeRun, runStream } from "@/lib/ai/runs";

/** Re-attaches to an answer that's still being written (e.g. after navigating away). */
export async function GET(_req: NextRequest, ctx: RouteContext<"/api/ai/chats/[id]/stream">) {
  const { id } = await ctx.params;
  return runStream(id, activeRun(id));
}
