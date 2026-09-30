import type { NextRequest } from "next/server";
import { handle, parseEntityInput } from "@/lib/api";
import { listEntities, saveEntity } from "@/lib/labels";

export const GET = handle(async (req: NextRequest) => {
  const p = req.nextUrl.searchParams;
  return {
    entities: listEntities({
      q: p.get("q") ?? undefined,
      type: p.get("type") ?? undefined,
      limit: 300,
    }),
  };
});

export const POST = handle(async (req: NextRequest) => {
  return { entity: saveEntity(parseEntityInput(await req.json())) };
});
