"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { ChainKey } from "@/lib/chains";
import { fetcher } from "@/lib/fetcher";
import type { LabelMap, Transfer, TransfersPage } from "@/lib/types";

// Paging is per stream (one address on one chain); see services/transfers.ts.
interface MergedState {
  byId: Map<string, Transfer>;
  labels: LabelMap;
  cursor: string | null;
  streams: string[];
  /** Oldest loaded timestamp per stream that still has more pages. */
  frontier: Record<string, number>;
  done: Set<string>;
  failed: Set<string>;
  /** Streams the server hadn't finished loading when it answered. */
  deferred: Set<string>;
}

const EMPTY: MergedState = {
  byId: new Map(),
  labels: {},
  cursor: null,
  streams: [],
  frontier: {},
  done: new Set(),
  failed: new Set(),
  deferred: new Set(),
};

/** Rows older than the newest frontier may still be missing from busier streams. */
function watermark(state: MergedState) {
  const values = Object.values(state.frontier);
  return values.length ? Math.max(...values) : -Infinity;
}

/** Streams that have never loaded successfully and aren't finished. */
function pending(state: MergedState) {
  return state.streams.filter((s) => !state.done.has(s) && state.frontier[s] === undefined);
}

function visibleCount(state: MergedState) {
  const mark = watermark(state);
  let n = 0;
  for (const t of state.byId.values()) if (t.timestamp >= mark) n++;
  return n;
}

/**
 * Transfers from many independently paged streams, merged so the visible list
 * is always complete and in time order. "Load older" only pages the streams
 * that are holding the list back.
 */
export function useMergedTransfers(endpoint: string, chains: ChainKey[], direction: string) {
  const [state, setState] = useState<MergedState>(EMPTY);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchInto = useCallback(
    async (cur: MergedState, advance: string[] | null): Promise<MergedState> => {
      const params = new URLSearchParams({ chains: chains.join(","), direction });
      if (cur.cursor) params.set("cursor", cur.cursor);
      if (advance?.length) params.set("advance", advance.join(","));
      const page = await fetcher<TransfersPage>(`${endpoint}?${params}`);

      const byId = new Map(cur.byId);
      for (const t of page.transfers) byId.set(t.id, t);
      const frontier = { ...cur.frontier };
      const done = new Set(cur.done);
      const failed = new Set(cur.failed);
      const deferred = new Set(cur.deferred);
      for (const s of advance ?? page.streams ?? []) {
        delete frontier[s];
        failed.delete(s);
        deferred.delete(s);
      }
      for (const s of page.deferred ?? []) {
        deferred.add(s);
        if (cur.frontier[s] !== undefined) frontier[s] = cur.frontier[s];
      }
      Object.assign(frontier, page.frontier ?? {});
      for (const s of page.done ?? []) done.add(s);
      for (const s of page.failed ?? []) {
        failed.add(s);
        // A failed stream keeps its previous position.
        if (cur.frontier[s] !== undefined) frontier[s] = cur.frontier[s];
      }
      return {
        byId,
        labels: { ...cur.labels, ...page.labels },
        cursor: page.cursor,
        streams: page.streams ?? cur.streams,
        frontier,
        done,
        failed,
        deferred,
      };
    },
    [endpoint, chains, direction],
  );

  // First page, then pick up any slow streams the server deferred. The owning
  // component is re-keyed when filters change, so this runs once.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        let cur = await fetchInto(EMPTY, null);
        if (cancelled) return;
        setState(cur);
        setLoading(false);
        for (let i = 0; i < 8 && cur.deferred.size; i++) {
          setSyncing(true);
          cur = await fetchInto(cur, [...cur.deferred]);
          if (cancelled) return;
          setState(cur);
        }
      } catch (e) {
        if (!cancelled) setError((e as Error).message);
      } finally {
        if (!cancelled) {
          setLoading(false);
          setSyncing(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [fetchInto]);

  const loadMore = useCallback(
    async (minNew = 25) => {
      setLoading(true);
      setError(null);
      let cur = state;
      const before = visibleCount(cur);
      try {
        for (let round = 0; round < 6; round++) {
          const mark = watermark(cur);
          const advance = new Set([
            ...pending(cur),
            ...Object.entries(cur.frontier)
              .filter(([, ts]) => ts === mark)
              .map(([s]) => s),
          ]);
          if (!advance.size || !cur.cursor) break;
          cur = await fetchInto(cur, [...advance]);
          setState(cur);
          if (visibleCount(cur) - before >= minNew) break;
        }
      } catch (e) {
        setError((e as Error).message);
      } finally {
        setLoading(false);
      }
    },
    [state, fetchInto],
  );

  const view = useMemo(() => {
    const mark = watermark(state);
    const all = [...state.byId.values()].sort((a, b) => b.timestamp - a.timestamp);
    return {
      transfers: all.filter((t) => t.timestamp >= mark),
      labels: state.labels,
      hasMore:
        !!state.cursor && (Object.keys(state.frontier).length > 0 || pending(state).length > 0),
      errors: [...new Set([...state.failed].map((s) => s.split(":")[0] as ChainKey))],
      /** Everything since this time is fully loaded on every stream. */
      loadedUntil: Number.isFinite(mark) ? mark : null,
      stillLoading: state.deferred.size,
    };
  }, [state]);

  return { ...view, loading: loading || syncing, syncing, error, loadMore };
}
