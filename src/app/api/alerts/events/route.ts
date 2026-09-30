import type { NextRequest } from "next/server";
import { handle, numberParam } from "@/lib/api";
import { listEvents, markAllRead } from "@/lib/alerts/store";

export const GET = handle(async (req: NextRequest) => {
  const p = req.nextUrl.searchParams;
  const ruleId = Number(p.get("rule")) || undefined;
  return {
    events: listEvents({
      limit: numberParam(p.get("limit"), 100, 1, 500),
      ruleId,
      unreadOnly: p.get("unread") === "1",
    }),
  };
});

/** Marks every event as read. */
export const POST = handle(async () => {
  markAllRead();
  return { ok: true };
});
