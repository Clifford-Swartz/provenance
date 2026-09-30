import type { NextRequest } from "next/server";
import { BadRequest, handle, parseAddress } from "@/lib/api";
import { createChat, listChats, type ChatSubjectType } from "@/lib/ai/chats";
import { getEntity } from "@/lib/labels";

function parseSubject(type: unknown, subject: unknown): [ChatSubjectType | null, string | null] {
  if (type === "address") return ["address", parseAddress(subject as string)];
  if (type === "graph") return ["graph", "visualizer"];
  if (type === "entity") {
    const slug = String(subject ?? "");
    if (!getEntity(slug)) throw new BadRequest("Unknown entity");
    return ["entity", slug];
  }
  return [null, null];
}

export const GET = handle(async (req: NextRequest) => {
  const p = req.nextUrl.searchParams;
  const [type, subject] = parseSubject(p.get("subjectType"), p.get("subject"));
  return { chats: listChats(type, subject) };
});

export const POST = handle(async (req: NextRequest) => {
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const [type, subject] = parseSubject(body.subjectType, body.subject);
  return { chat: createChat(type, subject) };
});
