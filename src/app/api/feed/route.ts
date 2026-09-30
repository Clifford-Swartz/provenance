import type { NextRequest } from "next/server";
import { handle, numberParam } from "@/lib/api";
import { CHAINS, parseChains } from "@/lib/chains";
import { getWhaleFeed } from "@/lib/services/feed";

const FEED_CHAINS = CHAINS.filter((c) => c.feedTokens.length).map((c) => c.key);

export const GET = handle(async (req: NextRequest) => {
  const p = req.nextUrl.searchParams;
  const chains = parseChains(p.get("chains")).filter((c) => FEED_CHAINS.includes(c));
  const minUsd = numberParam(p.get("minUsd"), 1_000_000, 10_000, 1e12);
  return getWhaleFeed(chains.length ? chains : FEED_CHAINS, minUsd);
});
