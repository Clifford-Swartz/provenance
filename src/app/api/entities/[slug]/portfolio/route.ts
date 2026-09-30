import type { NextRequest } from "next/server";
import { handle, numberParam } from "@/lib/api";
import { parseChains, type ChainKey } from "@/lib/chains";
import { getEntityAddresses } from "@/lib/labels";
import { getAddressProfile } from "@/lib/services/profile";
import type { Holding } from "@/lib/types";

export const GET = handle(
  async (req: NextRequest, ctx: RouteContext<"/api/entities/[slug]/portfolio">) => {
    const { slug } = await ctx.params;
    const p = req.nextUrl.searchParams;
    const limit = numberParam(p.get("limit"), 8, 1, 25);
    const chains = parseChains(p.get("chains"));
    const addresses = getEntityAddresses(slug, limit).map((a) => a.address);

    const profiles = await Promise.all(addresses.map((a) => getAddressProfile(a, chains)));

    const merged = new Map<string, Holding>();
    const byChain = new Map<ChainKey, number>();
    const errors = new Set<ChainKey>();
    for (const profile of profiles) {
      profile.errors.forEach((e) => errors.add(e));
      for (const c of profile.chains) byChain.set(c.chain, (byChain.get(c.chain) ?? 0) + c.usd);
      for (const h of profile.holdings) {
        const key = `${h.chain}:${h.token.address ?? "native"}`;
        const prev = merged.get(key);
        merged.set(
          key,
          prev
            ? {
                ...prev,
                amount: prev.amount + h.amount,
                usd: prev.usd !== null && h.usd !== null ? prev.usd + h.usd : (prev.usd ?? h.usd),
              }
            : { ...h },
        );
      }
    }

    return {
      totalUsd: profiles.reduce((s, p) => s + p.totalUsd, 0),
      holdings: [...merged.values()].sort((a, b) => (b.usd ?? -1) - (a.usd ?? -1)).slice(0, 100),
      chains: [...byChain].map(([chain, usd]) => ({ chain, usd })).sort((a, b) => b.usd - a.usd),
      addresses: profiles
        .map((p) => ({ address: p.address, totalUsd: p.totalUsd }))
        .sort((a, b) => b.totalUsd - a.totalUsd),
      errors: [...errors],
    };
  },
);
