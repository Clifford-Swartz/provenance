import { NextResponse, type NextRequest } from "next/server";
import { handle, parseEntityInput } from "@/lib/api";
import { deleteEntity, getEntity, getEntityAddresses, saveEntity } from "@/lib/labels";

type Ctx = RouteContext<"/api/entities/[slug]">;

export const GET = handle(async (_req: NextRequest, ctx: Ctx) => {
  const { slug } = await ctx.params;
  const entity = getEntity(slug);
  if (!entity) return NextResponse.json({ error: "Entity not found" }, { status: 404 });
  return { entity, addresses: getEntityAddresses(slug) };
});

export const PUT = handle(async (req: NextRequest, ctx: Ctx) => {
  const { slug } = await ctx.params;
  if (!getEntity(slug)) return NextResponse.json({ error: "Entity not found" }, { status: 404 });
  return { entity: saveEntity(parseEntityInput(await req.json()), slug) };
});

export const DELETE = handle(async (_req: NextRequest, ctx: Ctx) => {
  const { slug } = await ctx.params;
  const entity = getEntity(slug);
  if (!entity) return NextResponse.json({ error: "Entity not found" }, { status: 404 });
  if (entity.source === "seed") {
    return NextResponse.json({ error: "Built-in entities can't be deleted" }, { status: 400 });
  }
  deleteEntity(slug);
  return { ok: true };
});
