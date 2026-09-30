import type { NextRequest } from "next/server";
import { BadRequest, handle, parseAddress } from "@/lib/api";
import { checkRule } from "@/lib/alerts/poller";
import { createRule, listRules } from "@/lib/alerts/store";
import { parseRuleFields } from "@/lib/alerts/validate";
import { getEntity } from "@/lib/labels";

export const GET = handle(async () => ({ rules: listRules() }));

export const POST = handle(async (req: NextRequest) => {
  const b = (await req.json()) as Record<string, unknown>;
  const targetType = b.targetType === "entity" ? "entity" : "address";
  let target: string;
  if (targetType === "address") {
    target = parseAddress(b.target as string);
  } else {
    target = String(b.target ?? "");
    if (!getEntity(target)) throw new BadRequest("Unknown entity");
  }
  const fields = parseRuleFields({ ...b, name: b.name });
  const rule = createRule({
    name: fields.name!,
    targetType,
    target,
    chains: fields.chains ?? null,
    direction: fields.direction ?? "any",
    minUsd: fields.minUsd ?? 0,
    token: fields.token ?? null,
    webhookUrl: fields.webhookUrl ?? null,
    enabled: fields.enabled ?? true,
  });
  // Record the starting point now so the first real poll can already alert.
  void checkRule(rule).catch(() => {});
  return { rule };
});
