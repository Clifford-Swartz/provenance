import { getTransfers, type PageParams } from "../blockscout";
import type { ChainKey } from "../chains";
import { resolveLabels, type LabelRequest } from "../labels";
import type { Counterparty, Transfer, TransfersPage } from "../types";

/*
 * Transfers are paged per *stream*: one address on one chain. Blockscout's
 * filter gets very slow when given many busy addresses at once, while
 * single-address queries stay fast, so an entity is queried address by
 * address and the streams are merged here.
 *
 * Stream keys are "<chain>:<address index>", which is stable as long as the
 * caller passes addresses in the same order.
 */

interface Stream {
  key: string;
  chain: ChainKey;
  address: string;
}

/** Compact cursor: shared page-param keys plus per-stream values (0 = done). */
interface Cursor {
  k: string[];
  s: Record<string, (string | number | null)[] | 0>;
}

function encodeCursor(state: Map<string, PageParams | "done">): string | null {
  if (![...state.values()].some((v) => v !== "done")) return null;
  const keys = new Set<string>();
  for (const v of state.values()) if (v !== "done") Object.keys(v).forEach((k) => keys.add(k));
  const k = [...keys];
  const s: Cursor["s"] = {};
  for (const [stream, v] of state) s[stream] = v === "done" ? 0 : k.map((key) => v[key] ?? null);
  return Buffer.from(JSON.stringify({ k, s } satisfies Cursor)).toString("base64url");
}

function decodeCursor(cursor: string | null | undefined): Map<string, PageParams | "done"> {
  const state = new Map<string, PageParams | "done">();
  if (!cursor) return state;
  try {
    const { k, s } = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")) as Cursor;
    for (const [stream, v] of Object.entries(s)) {
      state.set(stream, v === 0 ? "done" : Object.fromEntries(k.map((key, i) => [key, v[i]])));
    }
  } catch {
    // A malformed cursor just restarts from the newest page.
  }
  return state;
}

export interface TransfersRequest {
  addresses: string[];
  chains: ChainKey[];
  direction?: "any" | "in" | "out";
  token?: string | null;
  cursor?: string | null;
  /** Stream keys to fetch now (others keep their position). Default: all unfinished. */
  advance?: string[] | null;
  /**
   * Respond after this long even if some streams are still loading. Their
   * requests keep running into the HTTP cache, so asking for them again
   * right away picks them up.
   */
  deadlineMs?: number;
}

/** One page of transfers across every (address, chain) stream, newest first. */
export async function fetchTransfersPage(req: TransfersRequest): Promise<TransfersPage> {
  const streams: Stream[] = req.chains.flatMap((chain) =>
    req.addresses.map((address, i) => ({ key: `${chain}:${i}`, chain, address })),
  );
  const state = decodeCursor(req.cursor);
  const unfinished = streams.filter((s) => state.get(s.key) !== "done");
  const active = req.advance?.length
    ? unfinished.filter((s) => req.advance!.includes(s.key))
    : unfinished;

  const deadline = req.deadlineMs
    ? new Promise<"deferred">((resolve) => setTimeout(() => resolve("deferred"), req.deadlineMs))
    : null;
  const settled = await Promise.all(
    active.map((s) => {
      const result = getTransfers(s.chain, {
        addresses: [s.address],
        direction: req.direction,
        token: req.token,
        page: (state.get(s.key) as PageParams | undefined) ?? null,
      }).then(
        (value) => ({ status: "fulfilled" as const, value }),
        (reason: unknown) => ({ status: "rejected" as const, reason }),
      );
      return deadline ? Promise.race([result, deadline]) : result;
    }),
  );

  const next = new Map(state);
  const byId = new Map<string, Transfer>();
  const hints: LabelRequest[] = [];
  const frontier: Record<string, number> = {};
  const done: string[] = [];
  const failed: string[] = [];
  const deferred: string[] = [];
  settled.forEach((result, i) => {
    const stream = active[i];
    if (result === "deferred") {
      // Still loading; its position is unchanged so the next call resumes it.
      deferred.push(stream.key);
      return;
    }
    if (result.status === "rejected") {
      console.warn(`[transfers] ${stream.chain} ${stream.address}: ${String(result.reason)}`);
      failed.push(stream.key);
      // Keep the old position (or "first page") so the next call retries it.
      next.set(stream.key, state.get(stream.key) ?? {});
      return;
    }
    const { value } = result;
    // An entity's internal moves show up in two streams; keep one copy.
    for (const t of value.transfers) byId.set(t.id, t);
    hints.push(...value.hints);
    if (value.next && value.oldest !== null) {
      next.set(stream.key, value.next);
      frontier[stream.key] = value.oldest;
    } else {
      next.set(stream.key, "done");
      done.push(stream.key);
    }
  });

  const transfers = [...byId.values()].sort((a, b) => b.timestamp - a.timestamp);
  const labels = await resolveLabels(hints);
  const everyStreamFailed = failed.length === active.length && active.length > 0;
  // A stream deferred on the very first call has no position yet; mark it as
  // "first page" so the cursor still reports more to load.
  for (const key of deferred) if (!next.has(key)) next.set(key, {});
  return {
    transfers,
    labels,
    cursor: everyStreamFailed ? (req.cursor ?? null) : encodeCursor(next),
    errors: [...new Set(failed.map((key) => key.split(":")[0] as ChainKey))],
    streams: streams.map((s) => s.key),
    frontier,
    done,
    failed,
    deferred,
  };
}

/**
 * Loads history for aggregate views (graph, counterparties, AI tools). Each
 * round pages every unfinished stream once, so busy and quiet addresses both
 * get depth. `completeSince` is the time after which nothing is missing on
 * any stream (null when every stream was read to the end).
 */
export async function fetchRecentTransfers(req: TransfersRequest, pages: number) {
  let cursor: string | null = null;
  const byId = new Map<string, Transfer>();
  const labels: TransfersPage["labels"] = {};
  const errors = new Set<ChainKey>();
  const frontier: Record<string, number> = {};
  for (let i = 0; i < pages; i++) {
    const page = await fetchTransfersPage({ ...req, cursor });
    for (const t of page.transfers) byId.set(t.id, t);
    Object.assign(labels, page.labels);
    page.errors.forEach((e) => errors.add(e));
    Object.assign(frontier, page.frontier);
    for (const key of page.done ?? []) delete frontier[key];
    cursor = page.cursor;
    if (!cursor) break;
  }
  const transfers = [...byId.values()].sort((a, b) => b.timestamp - a.timestamp);
  const edges = Object.values(frontier);
  return {
    transfers,
    labels,
    errors: [...errors],
    completeSince: edges.length ? Math.max(...edges) : null,
  };
}

/** Sums flows between a set of focal addresses and everyone they transacted with. */
export function aggregateCounterparties(
  transfers: Transfer[],
  focal: Set<string>,
  opts: { includeSpam?: boolean } = {},
): Counterparty[] {
  const map = new Map<string, Counterparty>();
  for (const t of transfers) {
    if (!opts.includeSpam && (t.token.suspicious || t.usd === null)) continue;
    const from = t.from.toLowerCase();
    const to = t.to?.toLowerCase() ?? null;
    const fromFocal = focal.has(from);
    const toFocal = to !== null && focal.has(to);
    if (fromFocal === toFocal) continue; // internal move, or unrelated
    const other = fromFocal ? to! : from;
    let cp = map.get(other);
    if (!cp) {
      cp = { address: other, inUsd: 0, outUsd: 0, count: 0, chains: [], lastSeen: 0 };
      map.set(other, cp);
    }
    if (fromFocal) cp.outUsd += t.usd ?? 0;
    else cp.inUsd += t.usd ?? 0;
    cp.count++;
    if (!cp.chains.includes(t.chain)) cp.chains.push(t.chain);
    cp.lastSeen = Math.max(cp.lastSeen, t.timestamp);
  }
  return [...map.values()].sort((a, b) => b.inUsd + b.outUsd - (a.inUsd + a.outUsd));
}
