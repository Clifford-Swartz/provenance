import { BadRequest } from "../api";
import { isChainKey } from "../chains";
import type { AlertDirection } from "../types";
import type { RuleInput } from "./store";

/** Validates the editable fields of an alert rule that are present in `b`. */
export function parseRuleFields(b: Record<string, unknown>): Partial<RuleInput> {
  const out: Partial<RuleInput> = {};
  if ("name" in b) {
    const name = typeof b.name === "string" ? b.name.trim().slice(0, 80) : "";
    if (!name) throw new BadRequest("Alert name is required");
    out.name = name;
  }
  if ("chains" in b) {
    const chains = Array.isArray(b.chains) ? b.chains.filter(isChainKey) : [];
    out.chains = chains.length ? chains : null;
  }
  if ("direction" in b) {
    out.direction = (["any", "in", "out"].includes(b.direction as string)
      ? b.direction
      : "any") as AlertDirection;
  }
  if ("minUsd" in b) out.minUsd = Math.max(0, Number(b.minUsd) || 0);
  if ("token" in b) out.token = typeof b.token === "string" && b.token.trim() ? b.token.trim() : null;
  if ("webhookUrl" in b) {
    const url = typeof b.webhookUrl === "string" ? b.webhookUrl.trim() : "";
    if (url && !/^https?:\/\//i.test(url)) throw new BadRequest("Webhook must be an http(s) URL");
    out.webhookUrl = url || null;
  }
  if ("enabled" in b) out.enabled = !!b.enabled;
  return out;
}
