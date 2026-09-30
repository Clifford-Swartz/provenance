import type { NextRequest } from "next/server";
import { handle } from "@/lib/api";
import { stopRun } from "@/lib/ai/runs";

export const POST = handle(async (_req: NextRequest, ctx: RouteContext<"/api/ai/chats/[id]/stop">) => {
  stopRun((await ctx.params).id);
  return { ok: true };
});
