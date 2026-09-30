"use client";

import clsx from "clsx";
import useSWR from "swr";
import { fetcher } from "@/lib/fetcher";
import { formatDateTime, formatUsd, timeAgo } from "@/lib/format";
import type { ChainKey } from "@/lib/chains";
import type { Counterparty, LabelMap } from "@/lib/types";
import { AddressTag } from "./AddressTag";
import { ChainBadge, Empty, ErrorNote, PartialNote, Skeleton, useNow } from "./ui";

interface CounterpartiesResponse {
  counterparties: Counterparty[];
  labels: LabelMap;
  sampleSize: number;
  oldest: number | null;
  errors: ChainKey[];
}

export function CounterpartiesTable({ address }: { address: string }) {
  const now = useNow(60_000);
  const { data, error, isLoading } = useSWR<CounterpartiesResponse>(
    `/api/address/${address}/counterparties`,
    fetcher,
    { revalidateOnFocus: false },
  );

  return (
    <section className="panel overflow-hidden">
      <div className="panel-header">
        <h2 className="panel-title">Top Counterparties</h2>
        {data ? (
          <span className="text-xs text-dim">
            From the latest {data.sampleSize} transfers
            {data.oldest ? ` (since ${formatDateTime(data.oldest)})` : ""}
          </span>
        ) : null}
      </div>
      {data ? <PartialNote chains={data.errors} /> : null}
      {error ? (
        <div className="p-4">
          <ErrorNote>{(error as Error).message}</ErrorNote>
        </div>
      ) : isLoading || !data ? (
        <div className="space-y-2 p-4">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-7 w-full" />
          ))}
        </div>
      ) : data.counterparties.length === 0 ? (
        <Empty>No priced transfers with other addresses yet.</Empty>
      ) : (
        <div className="overflow-x-auto">
          <table className="table min-w-[720px]">
            <thead>
              <tr>
                <th>Counterparty</th>
                <th className="text-right">Received from</th>
                <th className="text-right">Sent to</th>
                <th className="w-[160px]">Flow</th>
                <th className="text-right">Txs</th>
                <th>Chains</th>
                <th className="text-right">Last</th>
              </tr>
            </thead>
            <tbody>
              {data.counterparties.map((c) => {
                const total = c.inUsd + c.outUsd || 1;
                return (
                  <tr key={c.address}>
                    <td>
                      <AddressTag address={c.address} label={data.labels[c.address]} maxWidth={260} />
                    </td>
                    <td className={clsx("text-right font-mono text-[13px]", c.inUsd ? "text-in" : "text-dim")}>
                      {c.inUsd ? formatUsd(c.inUsd) : "—"}
                    </td>
                    <td className={clsx("text-right font-mono text-[13px]", c.outUsd ? "text-out" : "text-dim")}>
                      {c.outUsd ? formatUsd(c.outUsd) : "—"}
                    </td>
                    <td>
                      <div className="flex h-1.5 overflow-hidden rounded-full bg-panel-3">
                        <div className="bg-in" style={{ width: `${(c.inUsd / total) * 100}%` }} />
                        <div className="bg-out" style={{ width: `${(c.outUsd / total) * 100}%` }} />
                      </div>
                    </td>
                    <td className="text-right text-muted">{c.count}</td>
                    <td>
                      <span className="flex gap-1">
                        {c.chains.map((ch) => (
                          <ChainBadge key={ch} chain={ch} compact />
                        ))}
                      </span>
                    </td>
                    <td className="text-right whitespace-nowrap text-muted">{timeAgo(c.lastSeen, now)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
