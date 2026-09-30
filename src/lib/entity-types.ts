import type { EntityType } from "./types";

export const ENTITY_TYPES: { value: EntityType; label: string; color: string }[] = [
  { value: "exchange", label: "Exchange", color: "#f5b300" },
  { value: "individual", label: "Individual", color: "#4f8cff" },
  { value: "fund", label: "Fund", color: "#22c3a6" },
  { value: "market-maker", label: "Market Maker", color: "#14b8a6" },
  { value: "defi", label: "DeFi", color: "#a78bfa" },
  { value: "bridge", label: "Bridge", color: "#38bdf8" },
  { value: "stablecoin", label: "Stablecoin Issuer", color: "#34d399" },
  { value: "government", label: "Government", color: "#94a3b8" },
  { value: "hacker", label: "Hacker / Exploiter", color: "#f43f5e" },
  { value: "mixer", label: "Mixer", color: "#fb7185" },
  { value: "other", label: "Other", color: "#7c8aa0" },
];

const BY_VALUE = new Map(ENTITY_TYPES.map((t) => [t.value, t]));

export function entityTypeMeta(type: EntityType | null | undefined) {
  return BY_VALUE.get(type ?? "other") ?? BY_VALUE.get("other")!;
}

const SERVICE_TYPES = new Set<EntityType>(["exchange", "defi", "bridge", "mixer", "stablecoin"]);

/**
 * Entities where a trail of funds ends for tracing purposes: money going in
 * is pooled with everyone else's, so following it further means nothing.
 */
export function isServiceType(type: EntityType | null | undefined) {
  return !!type && SERVICE_TYPES.has(type);
}

export function isEntityType(value: unknown): value is EntityType {
  return typeof value === "string" && BY_VALUE.has(value as EntityType);
}
