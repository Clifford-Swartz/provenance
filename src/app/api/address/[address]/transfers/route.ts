import type { NextRequest } from "next/server";
import { directionParam, handle, parseAddress } from "@/lib/api";
import { parseChains } from "@/lib/chains";
import { fetchTransfersPage } from "@/lib/services/transfers";

export const GET = handle(
  async (req: NextRequest, ctx: RouteContext<"/api/address/[address]/transfers">) => {
    const address = parseAddress((await ctx.params).address);
    const p = req.nextUrl.searchParams;
    return fetchTransfersPage({
      addresses: [address],
      chains: parseChains(p.get("chains")),
      direction: directionParam(p.get("direction")),
      token: p.get("token"),
      cursor: p.get("cursor"),
      advance: p.get("advance")?.split(",").filter(Boolean) ?? null,
      deadlineMs: 5000,
    });
  },
);
