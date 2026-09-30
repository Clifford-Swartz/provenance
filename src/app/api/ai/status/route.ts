import { handle } from "@/lib/api";
import { aiStatus } from "@/lib/ai/engine";

export const GET = handle(async () => aiStatus());
