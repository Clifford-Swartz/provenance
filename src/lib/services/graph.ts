import { CHAIN_KEYS, type ChainKey } from "../chains";
import { isServiceType } from "../entity-types";
import type { FlowTransfer, FlowsResponse, LabelMap } from "../types";
import { fetchRecentTransfers } from "./transfers";

export interface FlowsRequest {
  addresses: string[];
  chains: ChainKey[];
  direction: "any" | "in" | "out";
  /** Pages of history per chain and address (50 transfers each). */
  pages: number;
}

/**
 * Transfers of `addresses` for the visualizer. The browser aggregates them into
 * nodes and lines itself, so it can re-filter by token or time and list the
 * transfers behind any line without asking again.
 */
export async function loadFlows(req: FlowsRequest): Promise<FlowsResponse> {
  const { transfers, labels, errors, completeSince } = await fetchRecentTransfers(
    { addresses: req.addresses, chains: req.chains, direction: req.direction },
    req.pages,
  );

  const flows: FlowTransfer[] = [];
  const used = new Set<string>();
  for (const t of transfers) {
    // Spam, unpriced tokens and dust never make it onto the graph.
    if (t.token.suspicious || t.usd === null || t.usd < 0.01 || !t.to) continue;
    const from = t.from.toLowerCase();
    const to = t.to.toLowerCase();
    if (from === to) continue;
    flows.push({
      id: t.id,
      chain: t.chain,
      hash: t.hash,
      timestamp: t.timestamp,
      from,
      to,
      token: t.token.symbol,
      tokenAddress: t.token.address,
      amount: t.amount,
      usd: t.usd,
    });
    used.add(from);
    used.add(to);
  }

  const labeled: LabelMap = {};
  for (const address of used) {
    const l = labels[address];
    if (l && (l.entity || l.name || l.ens)) labeled[address] = l;
  }

  return { transfers: flows, labels: labeled, errors, completeSince };
}

export interface TraceOptions {
  address: string;
  direction: "in" | "out";
  hops: number;
  minUsd: number;
  branches: number;
  pages: number;
  stopAtServices: boolean;
}

export interface TraceEdge {
  hop: number;
  from: string;
  to: string;
  usd: number;
  count: number;
  tokens: string[];
}

/**
 * Follows money hop by hop: at each address, the largest flows in `direction`
 * (at least `minUsd`, top `branches`) are recorded and followed further. Same
 * rules as the visualizer's own trace, so both draw the same path.
 */
export async function traceFlows(opts: TraceOptions) {
  const origin = opts.address.toLowerCase();
  const labels: LabelMap = {};
  const edges: TraceEdge[] = [];
  const stoppedAt: string[] = [];
  const errors = new Set<ChainKey>();
  const seen = new Set([origin]);
  let frontier = [origin];

  for (let hop = 1; hop <= opts.hops && frontier.length; hop++) {
    const transfers: FlowTransfer[] = [];
    for (let i = 0; i < frontier.length; i += 6) {
      const res = await loadFlows({
        addresses: frontier.slice(i, i + 6),
        chains: CHAIN_KEYS,
        direction: opts.direction,
        pages: opts.pages,
      });
      transfers.push(...res.transfers);
      Object.assign(labels, res.labels);
      res.errors.forEach((e) => errors.add(e));
    }

    const next: string[] = [];
    for (const address of frontier) {
      const byCounterparty = new Map<string, { usd: number; count: number; tokens: Set<string> }>();
      for (const t of transfers) {
        const other =
          opts.direction === "out" ? (t.from === address ? t.to : null) : t.to === address ? t.from : null;
        if (!other) continue;
        const agg = byCounterparty.get(other) ?? { usd: 0, count: 0, tokens: new Set<string>() };
        agg.usd += t.usd;
        agg.count++;
        agg.tokens.add(t.token);
        byCounterparty.set(other, agg);
      }
      const picks = [...byCounterparty]
        .filter(([, a]) => a.usd >= opts.minUsd)
        .sort((x, y) => y[1].usd - x[1].usd)
        .slice(0, opts.branches);
      for (const [cp, agg] of picks) {
        edges.push({
          hop,
          from: opts.direction === "out" ? address : cp,
          to: opts.direction === "out" ? cp : address,
          usd: agg.usd,
          count: agg.count,
          tokens: [...agg.tokens],
        });
        if (seen.has(cp)) continue;
        seen.add(cp);
        if (opts.stopAtServices && isServiceType(labels[cp]?.entity?.type)) stoppedAt.push(cp);
        else next.push(cp);
      }
    }
    // Keep the fan-out bounded: the biggest branches win.
    frontier = next.slice(0, 12);
  }

  return { edges, labels, stoppedAt, errors: [...errors] };
}
