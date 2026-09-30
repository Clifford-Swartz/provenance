"use client";

import clsx from "clsx";
import { Pause, Play } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import useSWR from "swr";
import { CHAINS, type ChainKey } from "@/lib/chains";
import { isLabeled } from "@/lib/display";
import { fetcher } from "@/lib/fetcher";
import { formatUsd } from "@/lib/format";
import type { EntityRef, LabelMap, Transfer, TransfersPage } from "@/lib/types";
import { TransfersTable } from "./TransfersTable";
import { EntityAvatar, ErrorNote, Skeleton, Spinner } from "./ui";

export const FEED_CHAINS = CHAINS.filter((c) => c.feedTokens.length).map((c) => c.key);
const THRESHOLDS = [100_000, 1_000_000, 10_000_000];
const REFRESH_MS = 20_000;

/** Loads one chain's feed and reports it upward, so chains appear as they arrive. */
function ChainFeed({
  chain,
  minUsd,
  paused,
  onData,
}: {
  chain: ChainKey;
  minUsd: number;
  paused: boolean;
  onData: (chain: ChainKey, page: TransfersPage | null, error: boolean, loading: boolean) => void;
}) {
  const { data, error, isValidating } = useSWR<TransfersPage>(
    `/api/feed?chains=${chain}&minUsd=${minUsd}`,
    fetcher,
    { refreshInterval: paused ? 0 : REFRESH_MS, revalidateOnFocus: false, keepPreviousData: true },
  );
  useEffect(() => {
    onData(chain, data ?? null, !!error, isValidating);
  }, [chain, data, error, isValidating, onData]);
  return null;
}

interface ChainState {
  page: TransfersPage | null;
  error: boolean;
  loading: boolean;
}

export function WhaleFeed({
  compact,
  defaultMinUsd = 1_000_000,
  chains: allowedChains = FEED_CHAINS,
}: {
  compact?: boolean;
  defaultMinUsd?: number;
  chains?: ChainKey[];
}) {
  const [minUsd, setMinUsd] = useState(defaultMinUsd);
  const [chains, setChains] = useState<ChainKey[]>(allowedChains);
  const [onlyLabeled, setOnlyLabeled] = useState(false);
  const [paused, setPaused] = useState(false);
  const [state, setState] = useState<Partial<Record<ChainKey, ChainState>>>({});

  const onData = useCallback(
    (chain: ChainKey, page: TransfersPage | null, error: boolean, loading: boolean) => {
      setState((s) => ({ ...s, [chain]: { page, error, loading } }));
    },
    [],
  );

  const { transfers, labels, failed } = useMemo(() => {
    const labels: LabelMap = {};
    const transfers: Transfer[] = [];
    const failed: ChainKey[] = [];
    for (const chain of chains) {
      const s = state[chain];
      if (s?.error && !s.page) failed.push(chain);
      if (!s?.page) continue;
      Object.assign(labels, s.page.labels);
      transfers.push(...s.page.transfers.filter((t) => (t.usd ?? 0) >= minUsd));
    }
    transfers.sort((a, b) => b.timestamp - a.timestamp);
    const filtered = onlyLabeled
      ? transfers.filter(
          (t) => isLabeled(labels[t.from.toLowerCase()]) || (t.to && isLabeled(labels[t.to.toLowerCase()])),
        )
      : transfers;
    return { transfers: filtered.slice(0, compact ? 12 : 200), labels, failed };
  }, [state, chains, minUsd, onlyLabeled, compact]);

  // Highlight rows that weren't there on the previous refresh
  // (React's "store info from previous renders" pattern).
  const [seen, setSeen] = useState<Set<string> | null>(null);
  const [flashIds, setFlashIds] = useState<Set<string>>(new Set());
  const idsKey = transfers.map((t) => t.id).join(",");
  const [lastKey, setLastKey] = useState("");
  if (idsKey !== lastKey && transfers.length) {
    setLastKey(idsKey);
    if (seen) setFlashIds(new Set(transfers.filter((t) => !seen.has(t.id)).map((t) => t.id)));
    setSeen(new Set([...(seen ?? []), ...transfers.map((t) => t.id)]));
  }

  const loadingAny = chains.some((c) => state[c]?.loading);
  const loadedAny = chains.some((c) => state[c]?.page);

  const entityFlows = useMemo(() => entityNetFlows(transfers, labels), [transfers, labels]);

  return (
    <div className={clsx(!compact && "grid gap-4 xl:grid-cols-[minmax(0,1fr)_320px]")}>
      {chains.map((c) => (
        <ChainFeed key={`${c}:${minUsd}`} chain={c} minUsd={minUsd} paused={paused} onData={onData} />
      ))}
      <section className="panel overflow-hidden">
        <div className="panel-header flex-wrap">
          <div className="flex items-center gap-2">
            <span className={clsx("size-2 rounded-full", paused ? "bg-dim" : "animate-pulse bg-in")} />
            <h2 className="panel-title">{compact ? "Live whale transfers" : "Large transfers"}</h2>
            {loadingAny ? <Spinner /> : null}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {!compact ? (
              <div className="flex flex-wrap gap-1">
                {allowedChains.map((c) => {
                  const chain = CHAINS.find((x) => x.key === c)!;
                  const on = chains.includes(c);
                  return (
                    <button
                      key={c}
                      type="button"
                      className={clsx("chip cursor-pointer", on && "chip-active")}
                      onClick={() => setChains(on ? chains.filter((x) => x !== c) : [...chains, c])}
                    >
                      <span className="size-1.5 rounded-full" style={{ background: chain.color }} />
                      {chain.name}
                    </button>
                  );
                })}
              </div>
            ) : null}
            <select className="input w-auto py-1 text-xs" value={minUsd} onChange={(e) => setMinUsd(Number(e.target.value))}>
              {THRESHOLDS.map((t) => (
                <option key={t} value={t}>
                  ≥ {formatUsd(t)}
                </option>
              ))}
            </select>
            {!compact ? (
              <label className="flex cursor-pointer items-center gap-1.5 text-xs text-muted select-none">
                <input
                  type="checkbox"
                  className="accent-accent"
                  checked={onlyLabeled}
                  onChange={(e) => setOnlyLabeled(e.target.checked)}
                />
                Labeled only
              </label>
            ) : null}
            <button type="button" className="btn btn-ghost px-2 py-1" onClick={() => setPaused((p) => !p)} title={paused ? "Resume" : "Pause"}>
              {paused ? <Play size={13} /> : <Pause size={13} />}
            </button>
            {compact ? (
              <Link href="/feed" className="text-xs text-accent hover:underline">
                Full feed →
              </Link>
            ) : null}
          </div>
        </div>
        {failed.length ? (
          <div className="px-4 pt-3">
            <ErrorNote>
              Couldn&apos;t reach {failed.map((c) => CHAINS.find((x) => x.key === c)!.name).join(", ")}. Retrying…
            </ErrorNote>
          </div>
        ) : null}
        {!loadedAny ? (
          <div className="space-y-2 p-4">
            {Array.from({ length: compact ? 6 : 10 }).map((_, i) => (
              <Skeleton key={i} className="h-7 w-full" />
            ))}
          </div>
        ) : transfers.length === 0 ? (
          <div className="px-4 py-10 text-center text-sm text-dim">No transfers above this size right now.</div>
        ) : (
          <TransfersTable transfers={transfers} labels={labels} flashIds={flashIds} showDirection={false} />
        )}
        {!compact ? (
          <p className="border-t border-line px-4 py-2 text-[11px] text-dim">
            Watches stablecoins, WETH/WBTC and (on Ethereum &amp; Polygon) native-coin moves. Refreshes every{" "}
            {REFRESH_MS / 1000}s.
          </p>
        ) : null}
      </section>

      {!compact ? (
        <aside className="panel h-fit overflow-hidden">
          <div className="panel-header">
            <h2 className="panel-title">Entity net flow</h2>
            <span className="text-[11px] text-dim">in this feed</span>
          </div>
          {entityFlows.length === 0 ? (
            <p className="px-4 py-6 text-center text-xs text-dim">No labeled entities yet.</p>
          ) : (
            <ul className="divide-y divide-line/70">
              {entityFlows.slice(0, 15).map(({ entity, inUsd, outUsd }) => {
                const net = inUsd - outUsd;
                return (
                  <li key={entity.slug} className="flex items-center gap-2.5 px-4 py-2">
                    <EntityAvatar name={entity.name} type={entity.type} size={22} />
                    <Link href={`/entity/${entity.slug}`} className="min-w-0 flex-1 truncate text-sm hover:text-accent">
                      {entity.name}
                    </Link>
                    <span className={clsx("font-mono text-[13px]", net >= 0 ? "text-in" : "text-out")}>
                      {net >= 0 ? "+" : "−"}
                      {formatUsd(Math.abs(net))}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </aside>
      ) : null}
    </div>
  );
}

function entityNetFlows(transfers: Transfer[], labels: LabelMap) {
  const map = new Map<string, { entity: EntityRef; inUsd: number; outUsd: number }>();
  for (const t of transfers) {
    const from = labels[t.from.toLowerCase()]?.entity;
    const to = t.to ? labels[t.to.toLowerCase()]?.entity : null;
    if (from?.slug === to?.slug) continue; // internal shuffle
    const usd = t.usd ?? 0;
    if (from) {
      const e = map.get(from.slug) ?? { entity: from, inUsd: 0, outUsd: 0 };
      e.outUsd += usd;
      map.set(from.slug, e);
    }
    if (to) {
      const e = map.get(to.slug) ?? { entity: to, inUsd: 0, outUsd: 0 };
      e.inUsd += usd;
      map.set(to.slug, e);
    }
  }
  return [...map.values()].sort(
    (a, b) => Math.abs(b.inUsd - b.outUsd) - Math.abs(a.inUsd - a.outUsd),
  );
}
