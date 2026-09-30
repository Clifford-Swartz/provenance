import type { NextRequest } from "next/server";
import { directionParam, handle, numberParam, parseAddressList } from "@/lib/api";
import { parseChains } from "@/lib/chains";
import { loadFlows } from "@/lib/services/graph";

export const GET = handle(async (req: NextRequest) => {
  const p = req.nextUrl.searchParams;
  return loadFlows({
    // Each address is queried per chain, so keep requests small.
    addresses: parseAddressList(p.get("addresses")).slice(0, 6),
    chains: parseChains(p.get("chains")),
    direction: directionParam(p.get("direction")),
    pages: numberParam(p.get("pages"), 1, 1, 4),
  });
});
