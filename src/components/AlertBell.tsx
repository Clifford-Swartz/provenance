"use client";

import { Bell } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef } from "react";
import useSWR from "swr";
import { labelText } from "@/lib/display";
import { fetcher } from "@/lib/fetcher";
import { formatAmount, formatUsd } from "@/lib/format";
import type { AlertEvent } from "@/lib/types";

interface Unread {
  count: number;
  latest: AlertEvent[];
}

function notify(event: AlertEvent) {
  if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
  const t = event.transfer;
  const who = (a: string | null) => (a ? labelText(event.labels[a.toLowerCase()], a) : "new contract");
  new Notification(event.ruleName, {
    body: `${formatAmount(t.amount)} ${t.token.symbol} (${formatUsd(t.usd)})\n${who(t.from)} → ${who(t.to)}`,
    tag: `alert-${event.id}`,
  });
}

export function AlertBell() {
  const { data } = useSWR<Unread>("/api/alerts/unread", fetcher, { refreshInterval: 20_000 });
  const seen = useRef<number | null>(null);

  // Pop a desktop notification for events that arrived since the last poll.
  useEffect(() => {
    if (!data) return;
    const newestId = data.latest[0]?.id ?? 0;
    if (seen.current !== null) {
      for (const e of data.latest) if (e.id > seen.current) notify(e);
    }
    seen.current = Math.max(seen.current ?? 0, newestId);
  }, [data]);

  const count = data?.count ?? 0;
  return (
    <Link
      href="/alerts"
      className="relative flex size-9 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-panel-2 hover:text-fg"
      title={count ? `${count} unread alerts` : "Alerts"}
    >
      <Bell size={17} />
      {count > 0 ? (
        <span className="absolute top-0.5 right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-out px-1 text-[10px] font-bold text-white">
          {count > 99 ? "99+" : count}
        </span>
      ) : null}
    </Link>
  );
}
