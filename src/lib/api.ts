import { NextResponse } from "next/server";
import { isAddress } from "viem";
import { isEntityType } from "./entity-types";
import { HttpError } from "./http";
import type { EntityInput } from "./labels";

export class BadRequest extends Error {}

export function parseEntityInput(body: unknown): EntityInput {
  const b = (body ?? {}) as Record<string, unknown>;
  const name = typeof b.name === "string" ? b.name.trim().slice(0, 80) : "";
  if (!name) throw new BadRequest("Entity name is required");
  const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim().slice(0, 500) : null);
  return {
    name,
    type: isEntityType(b.type) ? b.type : "other",
    website: str(b.website),
    twitter: str(b.twitter)?.replace(/^@/, "") ?? null,
    description: str(b.description),
  };
}

export function parseAddress(value: string | null | undefined): string {
  const v = (value ?? "").trim();
  if (!isAddress(v, { strict: false })) throw new BadRequest(`Not a valid EVM address: ${v}`);
  return v.toLowerCase();
}

export function parseAddressList(value: string | null): string[] {
  const list = (value ?? "").split(",").filter(Boolean).map(parseAddress);
  if (!list.length) throw new BadRequest("At least one address is required");
  return [...new Set(list)];
}

export function numberParam(value: string | null, fallback: number, min: number, max: number) {
  const n = Number(value);
  if (value === null || value === "" || !Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

export function directionParam(value: string | null): "any" | "in" | "out" {
  return value === "in" || value === "out" ? value : "any";
}

/** Wraps a route handler so thrown errors become JSON responses. */
export function handle<A extends unknown[]>(fn: (...args: A) => Promise<unknown>) {
  return async (...args: A) => {
    try {
      const result = await fn(...args);
      return result instanceof Response ? result : NextResponse.json(result);
    } catch (err) {
      if (err instanceof BadRequest) {
        return NextResponse.json({ error: err.message }, { status: 400 });
      }
      if (err instanceof HttpError) {
        console.warn(`[api] upstream ${err.status} for ${err.url}`);
        return NextResponse.json(
          { error: `Upstream explorer returned ${err.status}` },
          { status: 502 },
        );
      }
      console.error("[api]", err);
      return NextResponse.json({ error: "Internal error" }, { status: 500 });
    }
  };
}
