import type { NextRequest } from "next/server";
import { handle } from "@/lib/api";
import { search } from "@/lib/services/search";

export const GET = handle(async (req: NextRequest) => ({
  results: await search(req.nextUrl.searchParams.get("q") ?? ""),
}));
