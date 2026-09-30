import { NextResponse, type NextRequest } from "next/server";
import { bridgeResult, bridgeTokenOk } from "@/lib/ai/engine";

/** Final answer (or error) for a job the bridge ran. */
export async function POST(req: NextRequest) {
  const token = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? null;
  if (!bridgeTokenOk(token)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = (await req.json().catch(() => ({}))) as { jobId?: string; ok?: boolean; text?: string };
  const known = bridgeResult(String(body.jobId ?? ""), !!body.ok, String(body.text ?? ""));
  return NextResponse.json({ ok: known }, { status: known ? 200 : 404 });
}
