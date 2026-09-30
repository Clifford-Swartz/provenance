"use client";

import clsx from "clsx";
import { ArrowDownLeft, ArrowRight, ArrowUpRight, ExternalLink } from "lucide-react";
import { explorerTxUrl } from "@/lib/chains";
import { formatAmount, formatDateTime, formatUsd, timeAgo } from "@/lib/format";
import type { LabelMap, Transfer } from "@/lib/types";
import { AddressTag } from "./AddressTag";
import { ChainBadge, TokenIcon, useNow } from "./ui";

export function TransfersTable({
  transfers,
  labels,
  focal,
  flashIds,
  showDirection = true,
}: {
  transfers: Transfer[];
  labels: LabelMap;
  /** Addresses the view is about; used for in/out colouring. */
  focal?: Set<string>;
  /** Rows to highlight as newly arrived. */
  flashIds?: Set<string>;
  showDirection?: boolean;
}) {
  const now = useNow();
  return (
    <div className="overflow-x-auto">
      <table className="table min-w-[860px]">
        <thead>
          <tr>
            <th className="w-[92px]">Time</th>
            <th>From</th>
            <th className="w-8" />
            <th>To</th>
            <th className="text-right">Value</th>
            <th className="text-right">USD</th>
            <th className="w-[70px]">Chain</th>
            <th className="w-8" />
          </tr>
        </thead>
        <tbody>
          {transfers.map((t) => {
            const from = t.from.toLowerCase();
            const to = t.to?.toLowerCase() ?? null;
            const out = focal?.has(from) ?? false;
            const inc = to ? (focal?.has(to) ?? false) : false;
            const dir = out && inc ? "self" : out ? "out" : inc ? "in" : null;
            return (
              <tr key={t.id} className={clsx(flashIds?.has(t.id) && "flash-in")}>
                <td className="whitespace-nowrap text-muted" title={formatDateTime(t.timestamp)}>
                  {timeAgo(t.timestamp, now)}
                </td>
                <td>
                  <AddressTag address={t.from} label={labels[from]} highlight={out} />
                </td>
                <td className="px-0 text-center">
                  {showDirection && dir === "in" ? (
                    <ArrowDownLeft size={15} className="inline text-in" />
                  ) : showDirection && dir === "out" ? (
                    <ArrowUpRight size={15} className="inline text-out" />
                  ) : (
                    <ArrowRight size={14} className="inline text-dim" />
                  )}
                </td>
                <td>
                  <AddressTag address={t.to} label={to ? labels[to] : null} highlight={inc} />
                </td>
                <td className="text-right whitespace-nowrap">
                  <span
                    className={clsx(
                      "inline-flex items-center justify-end gap-1.5 font-mono text-[13px]",
                      t.token.suspicious && "opacity-50",
                    )}
                    title={`${t.amount} ${t.token.symbol} — ${t.token.name}${t.token.suspicious ? " (flagged as suspicious)" : ""}`}
                  >
                    {formatAmount(t.amount)}
                    <TokenIcon token={t.token} size={15} />
                    <span className="max-w-[80px] truncate text-muted">{t.token.symbol}</span>
                  </span>
                </td>
                <td
                  className={clsx(
                    "text-right font-mono text-[13px] whitespace-nowrap",
                    dir === "in" ? "text-in" : dir === "out" ? "text-out" : "text-fg",
                    t.usd === null && "text-dim",
                  )}
                >
                  {formatUsd(t.usd)}
                </td>
                <td>
                  <ChainBadge chain={t.chain} />
                </td>
                <td>
                  <a
                    href={explorerTxUrl(t.chain, t.hash)}
                    target="_blank"
                    rel="noreferrer"
                    className="text-dim hover:text-accent"
                    title="Open transaction in explorer"
                  >
                    <ExternalLink size={13} />
                  </a>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
