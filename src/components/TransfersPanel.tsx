"use client";

import clsx from "clsx";
import { RefreshCw } from "lucide-react";
import { useMemo, useState } from "react";
import { CHAINS, type ChainKey } from "@/lib/chains";
import { formatDateTime } from "@/lib/format";
import { TransfersTable } from "./TransfersTable";
import { Empty, ErrorNote, PartialNote, Skeleton, Spinner } from "./ui";
import { useMergedTransfers } from "./useMergedTransfers";

const MIN_USD_OPTIONS = [0, 1_000, 10_000, 100_000, 1_000_000];

interface ClientFilters {
  hideSpam: boolean;
  minUsd: number;
  tokenQuery: string;
}

export function TransfersPanel({
  endpoint,
  focal,
  chains = CHAINS.map((c) => c.key),
  title = "Transfers",
}: {
  /** API route returning TransfersPage, e.g. /api/address/0x…/transfers */
  endpoint: string;
  focal: string[];
  /** Chains to offer in the filter (defaults to all). */
  chains?: ChainKey[];
  title?: string;
}) {
  const [chain, setChain] = useState<ChainKey | "all">("all");
  const [direction, setDirection] = useState<"any" | "in" | "out">("any");
  const [version, setVersion] = useState(0);
  const [filters, setFilters] = useState<ClientFilters>({ hideSpam: true, minUsd: 0, tokenQuery: "" });

  const chainsKey = chain === "all" ? chains.join(",") : chain;

  return (
    <section className="panel overflow-hidden">
      <div className="panel-header flex-wrap">
        <h2 className="panel-title">{title}</h2>
        <div className="flex flex-wrap items-center gap-2">
          <select
            className="input w-auto py-1 text-xs"
            value={chain}
            onChange={(e) => setChain(e.target.value as ChainKey | "all")}
          >
            <option value="all">All chains</option>
            {CHAINS.filter((c) => chains.includes(c.key)).map((c) => (
              <option key={c.key} value={c.key}>
                {c.name}
              </option>
            ))}
          </select>
          <div className="flex rounded-lg border border-line-2 p-0.5">
            {(["any", "in", "out"] as const).map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => setDirection(d)}
                className={clsx(
                  "rounded-md px-2 py-0.5 text-xs",
                  direction === d ? "bg-panel-3 text-fg" : "text-muted hover:text-fg",
                )}
              >
                {d === "any" ? "All" : d === "in" ? "Inflow" : "Outflow"}
              </button>
            ))}
          </div>
          <select
            className="input w-auto py-1 text-xs"
            value={filters.minUsd}
            onChange={(e) => setFilters({ ...filters, minUsd: Number(e.target.value) })}
            title="Minimum USD value"
          >
            {MIN_USD_OPTIONS.map((v) => (
              <option key={v} value={v}>
                {v === 0 ? "Any value" : `≥ $${v.toLocaleString()}`}
              </option>
            ))}
          </select>
          <input
            className="input w-28 py-1 text-xs"
            placeholder="Token…"
            value={filters.tokenQuery}
            onChange={(e) => setFilters({ ...filters, tokenQuery: e.target.value })}
          />
          <label className="flex cursor-pointer items-center gap-1.5 text-xs text-muted select-none">
            <input
              type="checkbox"
              checked={filters.hideSpam}
              onChange={(e) => setFilters({ ...filters, hideSpam: e.target.checked })}
              className="accent-accent"
            />
            Hide spam &amp; dust
          </label>
          <button
            type="button"
            className="btn btn-ghost px-2 py-1"
            title="Refresh"
            onClick={() => setVersion((v) => v + 1)}
          >
            <RefreshCw size={13} />
          </button>
        </div>
      </div>

      <TransfersBody
        key={`${chainsKey}|${direction}|${version}`}
        endpoint={endpoint}
        chainsKey={chainsKey}
        direction={direction}
        focal={focal}
        filters={filters}
      />
    </section>
  );
}

function TransfersBody({
  endpoint,
  chainsKey,
  direction,
  focal,
  filters,
}: {
  endpoint: string;
  chainsKey: string;
  direction: string;
  focal: string[];
  filters: ClientFilters;
}) {
  const chains = useMemo(() => chainsKey.split(",") as ChainKey[], [chainsKey]);
  const { transfers, labels, hasMore, errors, loading, syncing, stillLoading, error, loadMore, loadedUntil } =
    useMergedTransfers(endpoint, chains, direction);
  const focalSet = useMemo(() => new Set(focal.map((a) => a.toLowerCase())), [focal]);

  const shown = useMemo(() => {
    const tq = filters.tokenQuery.trim().toLowerCase();
    return transfers.filter(
      (t) =>
        // "Hide spam" also drops dust, which is mostly address-poisoning noise.
        (!filters.hideSpam || (!t.token.suspicious && t.usd !== null && t.usd >= 0.01)) &&
        (t.usd ?? 0) >= filters.minUsd &&
        (!tq || t.token.symbol.toLowerCase().includes(tq) || t.token.name.toLowerCase().includes(tq)),
    );
  }, [transfers, filters]);
  const hidden = transfers.length - shown.length;
  const initialLoad = loading && !syncing && transfers.length === 0 && !error;

  return (
    <>
      {syncing && stillLoading ? (
        <div className="flex items-center gap-2 px-4 py-2 text-xs text-muted">
          <Spinner /> Still loading {stillLoading} slower source{stillLoading === 1 ? "" : "s"} — rows will fill in.
        </div>
      ) : null}
      <PartialNote chains={errors} />
      {error && !transfers.length ? (
        <div className="p-4">
          <ErrorNote>{error}</ErrorNote>
        </div>
      ) : initialLoad ? (
        <div className="space-y-2 p-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <Skeleton key={i} className="h-7 w-full" />
          ))}
        </div>
      ) : shown.length === 0 && !hasMore ? (
        <Empty>
          {hidden > 0 ? `${hidden} transfers hidden by filters.` : "No transfers found for these filters."}
        </Empty>
      ) : shown.length === 0 ? (
        <Empty>No matching transfers in the latest activity yet — load older to search further back.</Empty>
      ) : (
        <TransfersTable transfers={shown} labels={labels} focal={focalSet} />
      )}

      {!initialLoad && (hasMore || hidden > 0 || error) ? (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-4 py-2.5 text-xs text-dim">
          <span>
            {shown.length} shown{hidden ? ` · ${hidden} hidden by filters` : ""}
            {hasMore && loadedUntil ? ` · complete back to ${formatDateTime(loadedUntil)}` : ""}
          </span>
          <span className="flex items-center gap-2">
            {error && transfers.length ? <span className="text-out">{error}</span> : null}
            {hasMore ? (
              <button
                type="button"
                className="btn py-1 text-xs"
                disabled={loading}
                onClick={() => void loadMore()}
              >
                {loading ? <Spinner /> : null}
                Load older
              </button>
            ) : null}
          </span>
        </div>
      ) : null}
    </>
  );
}
