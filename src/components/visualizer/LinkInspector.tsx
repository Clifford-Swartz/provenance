"use client";

import { ArrowRight, ExternalLink, X } from "lucide-react";
import { explorerTxUrl } from "@/lib/chains";
import { formatAmount, formatDateTime, formatUsd, shortAddress, timeAgo } from "@/lib/format";
import type { FlowTransfer } from "@/lib/types";
import { ChainBadge, EntityAvatar, useNow } from "../ui";
import { idOf, type RenderLink, type RenderNode } from "../graph-model";

const MAX_ROWS = 300;

/** The individual transfers behind one line of the graph. */
export function LinkInspector({
  link,
  nodes,
  transfers,
  onClose,
  onSelectNode,
}: {
  link: RenderLink;
  nodes: RenderNode[];
  transfers: Map<string, FlowTransfer>;
  onClose: () => void;
  onSelectNode: (id: string) => void;
}) {
  const now = useNow(30_000);
  const source = nodes.find((n) => n.id === idOf(link.source));
  const target = nodes.find((n) => n.id === idOf(link.target));
  const rows = link.transferIds
    .map((id) => transfers.get(id))
    .filter((t): t is FlowTransfer => !!t)
    .sort((a, b) => b.timestamp - a.timestamp);
  // Grouped entities hide which of their addresses moved the money; show it per row.
  const grouped = (source?.members.length ?? 1) > 1 || (target?.members.length ?? 1) > 1;
  const first = rows.at(-1);
  const last = rows[0];

  const byToken = new Map<string, number>();
  for (const t of rows) byToken.set(t.token, (byToken.get(t.token) ?? 0) + t.usd);

  return (
    <aside className="panel pointer-events-auto flex max-h-full w-[360px] flex-col self-start overflow-hidden shadow-xl shadow-black/40">
      <div className="space-y-3 border-b border-line p-4">
        <div className="flex items-start justify-between gap-2">
          <div className="text-[11px] font-medium tracking-wider text-dim uppercase">Flow</div>
          <button type="button" className="text-dim hover:text-fg" onClick={onClose} title="Close">
            <X size={15} />
          </button>
        </div>
        <div className="flex items-center gap-2 text-sm">
          {[source, target].map((n, i) => (
            <span key={i} className="contents">
              {i === 1 ? <ArrowRight size={14} className="shrink-0 text-dim" /> : null}
              <button
                type="button"
                className="flex min-w-0 items-center gap-1.5 hover:text-accent"
                onClick={() => n && onSelectNode(n.id)}
              >
                <EntityAvatar name={n?.name ?? "?"} type={n?.type ?? null} size={20} />
                <span className="truncate font-medium">{n?.name ?? "?"}</span>
              </button>
            </span>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div className="rounded-lg bg-panel-2 px-2.5 py-1.5">
            <div className="text-[10px] text-dim uppercase">Total</div>
            <div className="font-mono text-sm">{formatUsd(link.usd)}</div>
          </div>
          <div className="rounded-lg bg-panel-2 px-2.5 py-1.5">
            <div className="text-[10px] text-dim uppercase">Transfers</div>
            <div className="font-mono text-sm">{link.count}</div>
          </div>
        </div>
        {first && last ? (
          <div className="text-[11px] text-dim">
            {first === last ? formatDateTime(first.timestamp) : `${formatDateTime(first.timestamp)} → ${formatDateTime(last.timestamp)}`}
          </div>
        ) : null}
        <div className="flex flex-wrap gap-1">
          {[...byToken]
            .sort((a, b) => b[1] - a[1])
            .map(([token, usd]) => (
              <span key={token} className="chip">
                {token} <span className="text-dim">{formatUsd(usd)}</span>
              </span>
            ))}
        </div>
      </div>

      <ul className="min-h-0 flex-1 divide-y divide-line/60 overflow-y-auto">
        {rows.slice(0, MAX_ROWS).map((t) => (
          <li key={t.id} className="px-4 py-2">
            <div className="flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate font-mono text-[13px]">
                {formatAmount(t.amount)} <span className="text-muted">{t.token}</span>
              </span>
              <span className="font-mono text-[13px]">{formatUsd(t.usd)}</span>
              <a
                href={explorerTxUrl(t.chain, t.hash)}
                target="_blank"
                rel="noreferrer"
                className="text-dim hover:text-accent"
                title="Open transaction in explorer"
              >
                <ExternalLink size={12} />
              </a>
            </div>
            <div className="mt-0.5 flex items-center gap-2 text-[11px] text-dim">
              <ChainBadge chain={t.chain} />
              <span title={formatDateTime(t.timestamp)}>{timeAgo(t.timestamp, now)}</span>
              {grouped ? (
                <span className="truncate font-mono">
                  {shortAddress(t.from, 3)} → {shortAddress(t.to, 3)}
                </span>
              ) : null}
            </div>
          </li>
        ))}
        {rows.length > MAX_ROWS ? (
          <li className="px-4 py-2 text-xs text-dim">…and {rows.length - MAX_ROWS} more</li>
        ) : null}
      </ul>
    </aside>
  );
}
