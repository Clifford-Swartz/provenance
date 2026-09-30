import type { NextRequest } from "next/server";
import { handle, parseAddress } from "@/lib/api";
import { parseChains } from "@/lib/chains";
import { getAddressProfile } from "@/lib/services/profile";

export const GET = handle(async (req: NextRequest, ctx: RouteContext<"/api/address/[address]">) => {
  const address = parseAddress((await ctx.params).address);
  return getAddressProfile(address, parseChains(req.nextUrl.searchParams.get("chains")));
});
