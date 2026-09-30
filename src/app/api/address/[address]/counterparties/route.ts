import type { NextRequest } from "next/server";
import { handle, numberParam, parseAddress } from "@/lib/api";
import { parseChains } from "@/lib/chains";
import { aggregateCounterparties, fetchRecentTransfers } from "@/lib/services/transfers";

export const GET = handle(
  async (req: NextRequest, ctx: RouteContext<"/api/address/[address]/counterparties">) => {
    const address = parseAddress((await ctx.params).address);
    const p = req.nextUrl.searchParams;
    const pages = numberParam(p.get("pages"), 2, 1, 5);
    const { transfers, labels, errors } = await fetchRecentTransfers(
      { addresses: [address], chains: parseChains(p.get("chains")) },
      pages,
    );
    const counterparties = aggregateCounterparties(transfers, new Set([address])).slice(0, 50);
    const used = Object.fromEntries(
      counterparties.map((c) => [c.address, labels[c.address]]).filter(([, l]) => l),
    );
    return {
      counterparties,
      labels: used,
      sampleSize: transfers.length,
      oldest: transfers.at(-1)?.timestamp ?? null,
      errors,
    };
  },
);
