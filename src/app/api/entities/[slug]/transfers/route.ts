import { NextResponse, type NextRequest } from "next/server";
import { directionParam, handle } from "@/lib/api";
import { parseChains } from "@/lib/chains";
import { getEntityAddresses } from "@/lib/labels";
import { fetchTransfersPage } from "@/lib/services/transfers";

/** Each address is queried separately on every chain, so cap how many. */
const MAX_ADDRESSES = 8;

export const GET = handle(
  async (req: NextRequest, ctx: RouteContext<"/api/entities/[slug]/transfers">) => {
    const { slug } = await ctx.params;
    const addresses = getEntityAddresses(slug, MAX_ADDRESSES).map((a) => a.address);
    if (!addresses.length) {
      return NextResponse.json({ transfers: [], labels: {}, cursor: null, errors: [] });
    }
    const p = req.nextUrl.searchParams;
    return fetchTransfersPage({
      addresses,
      chains: parseChains(p.get("chains")),
      direction: directionParam(p.get("direction")),
      cursor: p.get("cursor"),
      advance: p.get("advance")?.split(",").filter(Boolean) ?? null,
      deadlineMs: 5000,
    });
  },
);
