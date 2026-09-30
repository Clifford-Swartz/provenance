"use client";

import { useMemo, useState } from "react";
import type { ChainKey } from "@/lib/chains";
import { isServiceType } from "@/lib/entity-types";
import { fetcher } from "@/lib/fetcher";
import type { AddressLabel, FlowTransfer, FlowsResponse, LabelMap } from "@/lib/types";

/*
 * The visualizer's model: every transfer loaded so far, plus which addresses
 * the user asked to see. Nodes and lines are derived from that under the
 * current filters, so changing a token or time filter re-draws instantly and
 * any line can list the exact transfers behind it.
 */

export type Direction = "any" | "in" | "out";

export interface FlowFilters {
  chain: ChainKey | "all";
  /** Token symbols to keep; null keeps all. */
  tokens: string[] | null;
  /** Only transfers at or after this time; null keeps all. */
  since: number | null;
}

export interface GraphSettings {
  /** Pages of history per chain when loading an address (50 transfers each). */
  pages: number;
  /** Counterparties shown per expanded address. */
  limit: number;
  /** A counterparty needs at least this much volume to be shown. */
  minUsd: number;
}

export interface TraceOptions {
  direction: "in" | "out";
  hops: number;
  /** Minimum volume for a branch to be followed. */
  minUsd: number;
  /** Largest branches followed from each address per hop. */
  branches: number;
  /** Don't continue past exchanges, DeFi, bridges and mixers. */
  stopAtServices: boolean;
}

export interface TraceProgress {
  hop: number;
  hops: number;
  addresses: number;
}

export interface Flow {
  source: string;
  target: string;
  usd: number;
  count: number;
  tokens: string[];
  chains: ChainKey[];
  transferIds: string[];
}

/** How much of an address's history has been fetched. */
interface Loaded {
  dir: Direction;
  pages: number;
}

interface GraphState {
  transfers: Map<string, FlowTransfer>;
  loaded: Map<string, Loaded>;
  /** Time from which each loaded address's history is complete. */
  coverage: Map<string, number | null>;
  labels: LabelMap;
  roots: Set<string>;
  /** Addresses whose top counterparties are shown, and in which direction. */
  expanded: Map<string, Direction>;
  /** Addresses shown because a trace reached them. */
  traced: Set<string>;
  hidden: Set<string>;
}

const EMPTY: GraphState = {
  transfers: new Map(),
  loaded: new Map(),
  coverage: new Map(),
  labels: {},
  roots: new Set(),
  expanded: new Map(),
  traced: new Set(),
  hidden: new Set(),
};

/** Where a trail of funds ends for tracing purposes (it mixes with others' money). */
export function isService(label: AddressLabel | undefined) {
  return isServiceType(label?.entity?.type);
}

function mergeDirection(prev: Direction | undefined, next: Direction): Direction {
  return !prev || prev === next ? next : "any";
}

function mergeLoaded(prev: Loaded | undefined, dir: Direction, pages: number): Loaded {
  if (!prev) return { dir, pages };
  // Covering a new direction at a different depth: only the shallower depth holds for both.
  const samePart = dir === "any" || prev.dir === dir;
  return {
    dir: mergeDirection(prev.dir, dir),
    pages: samePart ? Math.max(pages, prev.pages) : Math.min(pages, prev.pages),
  };
}

/** True when `address` hasn't been fetched in `dir`, or not as deep as `pages`. */
function needsLoad(loaded: Map<string, Loaded>, address: string, dir: Direction, pages: number) {
  const have = loaded.get(address);
  return !have || have.pages < pages || (have.dir !== "any" && have.dir !== dir);
}

export function passesFilters(t: FlowTransfer, f: FlowFilters, ignoreTokens = false) {
  return (
    (f.chain === "all" || t.chain === f.chain) &&
    (f.since === null || t.timestamp >= f.since) &&
    (ignoreTokens || !f.tokens || f.tokens.includes(t.token))
  );
}

/** Volume between `address` and each counterparty, in the given direction. */
function counterpartyVolumes(
  transfers: Iterable<FlowTransfer>,
  address: string,
  dir: Direction,
  filters: FlowFilters,
) {
  const out = new Map<string, number>();
  for (const t of transfers) {
    if (!passesFilters(t, filters)) continue;
    let other: string | null = null;
    if (t.from === address && dir !== "in") other = t.to;
    else if (t.to === address && dir !== "out") other = t.from;
    if (other) out.set(other, (out.get(other) ?? 0) + t.usd);
  }
  return out;
}

async function inBatches<T, R>(items: T[], size: number, parallel: number, fn: (batch: T[]) => Promise<R>) {
  const batches: T[][] = [];
  for (let i = 0; i < items.length; i += size) batches.push(items.slice(i, i + size));
  const results: R[] = [];
  for (let i = 0; i < batches.length; i += parallel) {
    results.push(...(await Promise.all(batches.slice(i, i + parallel).map(fn))));
  }
  return results;
}

export function useFlowGraph(settings: GraphSettings, filters: FlowFilters) {
  const [state, setState] = useState<GraphState>(EMPTY);
  const [loading, setLoading] = useState<Set<string>>(new Set());
  const [errors, setErrors] = useState<string[]>([]);

  const addErrors = (msgs: string[]) => {
    if (msgs.length) setErrors((e) => [...e, ...msgs].slice(-5));
  };

  /**
   * Fetches history for addresses not yet loaded in `dir` and adds it to the
   * graph. `loaded` is the caller's running view of what's loaded; it's updated.
   */
  async function load(
    addresses: string[],
    dir: Direction,
    loaded: Map<string, Loaded>,
    pages = settings.pages,
  ) {
    const todo = [...new Set(addresses)].filter((a) => needsLoad(loaded, a, dir, pages));
    const fetched: FlowTransfer[] = [];
    const labels: LabelMap = {};
    if (!todo.length) return { transfers: fetched, labels };

    const results = await inBatches(todo, 3, 2, (batch) =>
      fetcher<FlowsResponse>(
        `/api/graph?addresses=${batch.join(",")}&direction=${dir}&pages=${pages}`,
      ).then(
        (res) => ({ batch, res, error: null }),
        (err: Error) => ({ batch, res: null, error: err.message }),
      ),
    );

    const failures: string[] = [];
    const coverage = new Map<string, number | null>();
    const done: string[] = [];
    for (const r of results) {
      if (!r.res) {
        failures.push(`Couldn't load ${r.batch.length} address(es): ${r.error}`);
        continue;
      }
      fetched.push(...r.res.transfers);
      Object.assign(labels, r.res.labels);
      if (r.res.errors.length) failures.push(`Some chains failed: ${r.res.errors.join(", ")}`);
      for (const a of r.batch) {
        loaded.set(a, mergeLoaded(loaded.get(a), dir, pages));
        coverage.set(a, r.res.completeSince);
        done.push(a);
      }
    }

    setState((s) => {
      const transfers = new Map(s.transfers);
      for (const t of fetched) transfers.set(t.id, t);
      const nextLoaded = new Map(s.loaded);
      for (const a of done) nextLoaded.set(a, mergeLoaded(s.loaded.get(a), dir, pages));
      return {
        ...s,
        transfers,
        loaded: nextLoaded,
        coverage: new Map([...s.coverage, ...coverage]),
        labels: { ...s.labels, ...labels },
      };
    });
    addErrors(failures);
    return { transfers: fetched, labels };
  }

  /** Shows the top counterparties of `addresses` (loading their history if needed). */
  async function expand(
    addresses: string[],
    opts: { asRoot?: boolean; direction?: Direction; pages?: number } = {},
  ) {
    const list = addresses.map((a) => a.toLowerCase());
    const dir = opts.direction ?? "any";
    setLoading((l) => new Set([...l, ...list]));
    if (opts.asRoot) {
      setState((s) => ({
        ...s,
        roots: new Set([...s.roots, ...list]),
        hidden: new Set([...s.hidden].filter((a) => !list.includes(a))),
      }));
    }
    try {
      await load(list, dir, new Map(state.loaded), opts.pages);
      setState((s) => {
        const expanded = new Map(s.expanded);
        for (const a of list) expanded.set(a, mergeDirection(expanded.get(a), dir));
        return { ...s, expanded, hidden: new Set([...s.hidden].filter((a) => !list.includes(a))) };
      });
    } finally {
      setLoading((l) => new Set([...l].filter((a) => !list.includes(a))));
    }
  }

  /**
   * Follows money from `start`, hop by hop: at each address, the largest flows in
   * the chosen direction are added to the graph and followed further.
   */
  async function trace(
    start: string,
    opts: TraceOptions,
    onProgress: (p: TraceProgress | null) => void,
    pages = settings.pages,
  ) {
    const origin = start.toLowerCase();
    const transfers = new Map(state.transfers);
    const loaded = new Map(state.loaded);
    const labels: LabelMap = { ...state.labels };
    const hidden = state.hidden;
    const seen = new Set([origin]);
    const touched = new Set<string>();
    let frontier = [origin];
    let reached = 0;

    try {
      for (let hop = 1; hop <= opts.hops && frontier.length; hop++) {
        onProgress({ hop, hops: opts.hops, addresses: frontier.length });
        const current = frontier;
        current.forEach((a) => touched.add(a));
        setLoading((l) => new Set([...l, ...current]));
        const res = await load(current, opts.direction, loaded, pages);
        for (const t of res.transfers) transfers.set(t.id, t);
        Object.assign(labels, res.labels);
        setLoading((l) => new Set([...l].filter((a) => !current.includes(a))));

        const next: string[] = [];
        const shown: string[] = [];
        for (const a of frontier) {
          const picks = [...counterpartyVolumes(transfers.values(), a, opts.direction, filters)]
            .filter(([cp, usd]) => usd >= opts.minUsd && !hidden.has(cp))
            .sort((x, y) => y[1] - x[1])
            .slice(0, opts.branches);
          for (const [cp] of picks) {
            shown.push(cp);
            if (seen.has(cp)) continue;
            seen.add(cp);
            if (!(opts.stopAtServices && isService(labels[cp]))) next.push(cp);
          }
        }
        reached += shown.length;
        // Reveal each hop as it completes.
        setState((s) => ({ ...s, traced: new Set([...s.traced, origin, ...shown]) }));
        // Keep the fan-out bounded: the biggest branches win.
        frontier = next.slice(0, 12);
      }
    } finally {
      onProgress(null);
      setLoading((l) => new Set([...l].filter((a) => !touched.has(a))));
    }
    return reached;
  }

  function hide(addresses: string[]) {
    setState((s) => {
      const gone = new Set(addresses);
      const expanded = new Map([...s.expanded].filter(([a]) => !gone.has(a)));
      return {
        ...s,
        roots: new Set([...s.roots].filter((a) => !gone.has(a))),
        traced: new Set([...s.traced].filter((a) => !gone.has(a))),
        expanded,
        hidden: new Set([...s.hidden, ...addresses]),
      };
    });
  }

  function makeRoot(addresses: string[]) {
    setState((s) => ({ ...s, roots: new Set([...s.roots, ...addresses]) }));
  }

  function clear() {
    setState(EMPTY);
    setErrors([]);
  }

  // ------------------------------------------------------------ derived view

  const view = useMemo(() => {
    const all = [...state.transfers.values()];
    const filtered = all.filter((t) => passesFilters(t, filters));

    const visible = new Set<string>([...state.roots, ...state.expanded.keys(), ...state.traced]);
    for (const [address, dir] of state.expanded) {
      const top = [...counterpartyVolumes(filtered, address, dir, { chain: "all", tokens: null, since: null })]
        .filter(([cp, usd]) => usd >= settings.minUsd && !state.hidden.has(cp))
        .sort((x, y) => y[1] - x[1])
        .slice(0, settings.limit);
      for (const [cp] of top) visible.add(cp);
    }
    for (const a of state.hidden) visible.delete(a);

    const flows = new Map<string, Flow>();
    for (const t of filtered) {
      if (!visible.has(t.from) || !visible.has(t.to)) continue;
      const key = `${t.from}>${t.to}`;
      let f = flows.get(key);
      if (!f) {
        f = { source: t.from, target: t.to, usd: 0, count: 0, tokens: [], chains: [], transferIds: [] };
        flows.set(key, f);
      }
      f.usd += t.usd;
      f.count++;
      if (!f.tokens.includes(t.token)) f.tokens.push(t.token);
      if (!f.chains.includes(t.chain)) f.chains.push(t.chain);
      f.transferIds.push(t.id);
    }

    // Traced or counterparty nodes that the filters leave without any line are dropped.
    const linked = new Set<string>();
    for (const f of flows.values()) {
      linked.add(f.source);
      linked.add(f.target);
    }
    const addresses = [...visible].filter(
      (a) => state.roots.has(a) || state.expanded.has(a) || linked.has(a),
    );

    // Token choices reflect the chain and time filters but not the token filter itself.
    const tokenTotals = new Map<string, number>();
    for (const t of all) {
      if (passesFilters(t, filters, true)) tokenTotals.set(t.token, (tokenTotals.get(t.token) ?? 0) + t.usd);
    }

    return {
      addresses,
      flows: [...flows.values()],
      tokens: [...tokenTotals].sort((a, b) => b[1] - a[1]),
      transferCount: all.length,
      shownTransfers: filtered.length,
    };
  }, [state, filters, settings.limit, settings.minUsd]);

  return {
    view,
    labels: state.labels,
    transfers: state.transfers,
    roots: state.roots,
    expanded: state.expanded,
    coverage: state.coverage,
    loading,
    errors,
    clearErrors: () => setErrors([]),
    expand,
    trace,
    hide,
    makeRoot,
    clear,
  };
}
