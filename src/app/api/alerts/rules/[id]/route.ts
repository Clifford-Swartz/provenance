import { NextResponse, type NextRequest } from "next/server";
import { handle } from "@/lib/api";
import { deleteRule, getRule, updateRule } from "@/lib/alerts/store";
import { parseRuleFields } from "@/lib/alerts/validate";

type Ctx = RouteContext<"/api/alerts/rules/[id]">;

export const PATCH = handle(async (req: NextRequest, ctx: Ctx) => {
  const id = Number((await ctx.params).id);
  const rule = updateRule(id, parseRuleFields((await req.json()) as Record<string, unknown>));
  if (!rule) return NextResponse.json({ error: "Alert not found" }, { status: 404 });
  return { rule };
});

export const DELETE = handle(async (_req: NextRequest, ctx: Ctx) => {
  const id = Number((await ctx.params).id);
  if (!getRule(id)) return NextResponse.json({ error: "Alert not found" }, { status: 404 });
  deleteRule(id);
  return { ok: true };
});
