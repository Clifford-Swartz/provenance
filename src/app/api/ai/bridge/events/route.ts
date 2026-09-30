import { NextResponse, type NextRequest } from "next/server";
import { attachBridge, bridgeTokenOk, detachBridge } from "@/lib/ai/engine";

/** The desktop bridge (`npm run bridge`) holds this stream open and receives jobs on it. */
export async function GET(req: NextRequest) {
  const token = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? null;
  if (!bridgeTokenOk(token)) {
    return NextResponse.json({ error: "Bad or missing bridge token" }, { status: 401 });
  }

  const encoder = new TextEncoder();
  let bridgeId = "";
  let heartbeat: NodeJS.Timeout | undefined;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const write = (chunk: string) => {
        try {
          controller.enqueue(encoder.encode(chunk));
          return true;
        } catch {
          return false;
        }
      };
      write(": connected\n\n");
      bridgeId = attachBridge((event, data) => write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
      // Keeps proxies from closing an idle connection.
      heartbeat = setInterval(() => write(": ping\n\n"), 15_000);
    },
    cancel() {
      clearInterval(heartbeat);
      detachBridge(bridgeId);
    },
  });

  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      "content-encoding": "none",
      connection: "keep-alive",
    },
  });
}
