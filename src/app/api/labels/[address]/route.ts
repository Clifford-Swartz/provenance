import type { NextRequest } from "next/server";
import { BadRequest, handle, parseAddress } from "@/lib/api";
import { deleteUserLabel, getEntity, resolveLabels, setUserLabel } from "@/lib/labels";

type Ctx = RouteContext<"/api/labels/[address]">;

export const PUT = handle(async (req: NextRequest, ctx: Ctx) => {
  const address = parseAddress((await ctx.params).address);
  const body = (await req.json()) as { label?: unknown; entitySlug?: unknown };
  const label = typeof body.label === "string" ? body.label.trim().slice(0, 120) : "";
  const entitySlug = typeof body.entitySlug === "string" ? body.entitySlug : "";
  if (!label && !entitySlug) throw new BadRequest("Give the address a label or an entity");
  if (entitySlug && !getEntity(entitySlug)) throw new BadRequest("Unknown entity");
  setUserLabel(address, { label: label || null, entitySlug: entitySlug || null });
  const labels = await resolveLabels([{ address, chainId: 1 }]);
  return { label: labels[address] };
});

export const DELETE = handle(async (_req: NextRequest, ctx: Ctx) => {
  const address = parseAddress((await ctx.params).address);
  deleteUserLabel(address);
  const labels = await resolveLabels([{ address, chainId: 1 }]);
  return { label: labels[address] };
});
