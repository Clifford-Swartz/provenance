import { NextResponse, type NextRequest } from "next/server";
import { handle } from "@/lib/api";
import { deleteChat, getChat } from "@/lib/ai/chats";
import { activeRun, stopRun } from "@/lib/ai/runs";

type Ctx = RouteContext<"/api/ai/chats/[id]">;

export const GET = handle(async (_req: NextRequest, ctx: Ctx) => {
  const { id } = await ctx.params;
  const chat = getChat(id);
  if (!chat) return NextResponse.json({ error: "Chat not found" }, { status: 404 });
  // Fill in the answer that's still being written.
  const run = activeRun(id);
  if (run) {
    chat.messages = chat.messages?.map((m) =>
      m.id === run.messageId ? { ...m, content: run.text, steps: [...run.steps] } : m,
    );
  }
  return { chat, running: !!run };
});

export const DELETE = handle(async (_req: NextRequest, ctx: Ctx) => {
  const { id } = await ctx.params;
  stopRun(id);
  deleteChat(id);
  return { ok: true };
});
