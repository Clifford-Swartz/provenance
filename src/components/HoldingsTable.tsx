"use client";

import clsx from "clsx";
import { useMemo, useState } from "react";
import { getChain, type ChainKey } from "@/lib/chains";
import { formatAmount, formatPrice, formatUsd } from "@/lib/format";
import type { Holding } from "@/lib/types";
import { ChainBadge, Empty, TokenIcon } from "./ui";

export function ChainBreakdown({ chains }: { chains: { chain: ChainKey; usd: number }[] }) {
  const total = chains.reduce((s, c) => s + c.usd, 0);
  const shown = chains.filter((c) => c.usd > 0 && c.usd / total > 0.001);
  if (!total) return null;
  return (
    <div className="space-y-2">
      <div className="flex h-2 overflow-hidden rounded-full bg-panel-3">
        {shown.map((c) => (
          <div
            key={c.chain}
            style={{ width: `${(c.usd / total) * 100}%`, background: getChain(c.chain).color }}
            title={`${getChain(c.chain).name}: ${formatUsd(c.usd)}`}
          />
        ))}
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
        {shown.map((c) => (
          <span key={c.chain} className="flex items-center gap-1.5 text-muted">
            <span className="size-2 rounded-full" style={{ background: getChain(c.chain).color }} />
            {getChain(c.chain).name}
            <span className="font-mono text-fg">{formatUsd(c.usd)}</span>
            <span className="text-dim">{((c.usd / total) * 100).toFixed(1)}%</span>
          </span>
        ))}
      </div>
    </div>
  );
}

export function HoldingsTable({ holdings, limit = 25 }: { holdings: Holding[]; limit?: number }) {
  const [hideSpam, setHideSpam] = useState(true);
  const [expanded, setExpanded] = useState(false);

  const visible = useMemo(
    () => holdings.filter((h) => !hideSpam || (!h.token.suspicious && h.usd !== null && h.usd >= 0.01)),
    [holdings, hideSpam],
  );
  const total = visible.reduce((s, h) => s + (h.usd ?? 0), 0);
  const rows = expanded ? visible : visible.slice(0, limit);

  return (
    <section className="panel overflow-hidden">
      <div className="panel-header">
        <h2 className="panel-title">Holdings</h2>
        <label className="flex cursor-pointer items-center gap-1.5 text-xs text-muted select-none">
          <input
            type="checkbox"
            checked={hideSpam}
            onChange={(e) => setHideSpam(e.target.checked)}
            className="accent-accent"
          />
          Hide spam &amp; unpriced
        </label>
      </div>
      {rows.length === 0 ? (
        <Empty>No token holdings{hideSpam && holdings.length ? " (spam hidden)" : ""}.</Empty>
      ) : (
        <div className="overflow-x-auto">
          <table className="table min-w-[560px]">
            <thead>
              <tr>
                <th>Asset</th>
                <th className="text-right">Price</th>
                <th className="text-right">Holdings</th>
                <th className="text-right">Value</th>
                <th className="w-[110px]">Share</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((h) => {
                const share = total ? ((h.usd ?? 0) / total) * 100 : 0;
                return (
                  <tr key={`${h.chain}:${h.token.address ?? "native"}`}>
                    <td>
                      <span className="flex items-center gap-2">
                        <TokenIcon token={h.token} size={22} />
                        <span className="min-w-0">
                          <span className="flex items-center gap-1.5">
                            <span className={clsx("font-medium", h.token.suspicious && "text-dim line-through")}>
                              {h.token.symbol}
                            </span>
                            <ChainBadge chain={h.chain} />
                          </span>
                          <span className="block max-w-[200px] truncate text-xs text-dim">{h.token.name}</span>
                        </span>
                      </span>
                    </td>
                    <td className="text-right font-mono text-[13px] text-muted">{formatPrice(h.token.priceUsd)}</td>
                    <td className="text-right font-mono text-[13px]">{formatAmount(h.amount)}</td>
                    <td className="text-right font-mono text-[13px] font-medium">{formatUsd(h.usd)}</td>
                    <td>
                      <div className="flex items-center gap-2">
                        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-panel-3">
                          <div className="h-full rounded-full bg-accent" style={{ width: `${Math.min(100, share)}%` }} />
                        </div>
                        <span className="w-10 text-right text-[11px] text-dim">
                          {share >= 0.1 ? `${share.toFixed(1)}%` : "<0.1%"}
                        </span>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {visible.length > limit ? (
        <button
          type="button"
          className="w-full border-t border-line py-2 text-xs text-muted hover:bg-panel-2 hover:text-fg"
          onClick={() => setExpanded((v) => !v)}
        >
          {expanded ? "Show less" : `Show all ${visible.length} assets`}
        </button>
      ) : null}
    </section>
  );
}
