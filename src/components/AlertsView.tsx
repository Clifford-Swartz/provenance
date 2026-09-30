"use client";

import clsx from "clsx";
import { BellRing, CheckCheck, Plus, RefreshCw, Trash2, Webhook } from "lucide-react";
import Link from "next/link";
import { useState, useSyncExternalStore } from "react";
import useSWR from "swr";
import { getChain } from "@/lib/chains";
import { fetcher, sendJson } from "@/lib/fetcher";
import { formatUsd, shortAddress, timeAgo } from "@/lib/format";
import type { AlertEvent, AlertRule, LabelMap, Transfer } from "@/lib/types";
import { AlertForm } from "./AlertForm";
import { TransfersTable } from "./TransfersTable";
import { Empty, ErrorNote, Skeleton, Spinner, useNow } from "./ui";

export function AlertsView() {
  const now = useNow();
  const rules = useSWR<{ rules: AlertRule[] }>("/api/alerts/rules", fetcher, { refreshInterval: 30_000 });
  const events = useSWR<{ events: AlertEvent[] }>("/api/alerts/events?limit=200", fetcher, {
    refreshInterval: 15_000,
  });
  const [creating, setCreating] = useState(false);
  const [checking, setChecking] = useState(false);
  const [ruleFilter, setRuleFilter] = useState<number | null>(null);
  // Read the browser's permission without a server/client hydration mismatch.
  const [, setPermissionVersion] = useState(0);
  const permission = useSyncExternalStore(
    () => () => {},
    () => (typeof Notification === "undefined" ? "unsupported" : Notification.permission),
    () => "unsupported",
  );

  async function checkNow() {
    setChecking(true);
    try {
      const res = await sendJson<{ rules: AlertRule[] }>("/api/alerts/check", "POST");
      void rules.mutate(res, { revalidate: false });
      void events.mutate();
    } finally {
      setChecking(false);
    }
  }

  async function toggle(rule: AlertRule) {
    await sendJson(`/api/alerts/rules/${rule.id}`, "PATCH", { enabled: !rule.enabled });
    void rules.mutate();
  }

  async function remove(rule: AlertRule) {
    if (!confirm(`Delete alert “${rule.name}” and its history?`)) return;
    await sendJson(`/api/alerts/rules/${rule.id}`, "DELETE");
    void rules.mutate();
    void events.mutate();
  }

  async function markRead() {
    await sendJson("/api/alerts/events", "POST");
    void events.mutate();
  }

  const shownEvents = (events.data?.events ?? []).filter((e) => !ruleFilter || e.ruleId === ruleFilter);
  const transfers: Transfer[] = shownEvents.map((e) => e.transfer);
  const labels: LabelMap = Object.assign({}, ...shownEvents.map((e) => e.labels));
  const unreadIds = new Set(shownEvents.filter((e) => !e.read).map((e) => e.transfer.id));
  const watched = new Set<string>(
    (rules.data?.rules ?? []).filter((r) => r.targetType === "address").map((r) => r.target.toLowerCase()),
  );

  return (
    <div className="mx-auto w-full max-w-[1600px] space-y-4 px-4 py-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Alerts</h1>
          <p className="text-sm text-muted">
            The server checks every enabled alert in the background and records matching transfers.
          </p>
        </div>
        <div className="flex gap-2">
          {permission === "default" ? (
            <button
              type="button"
              className="btn"
              onClick={() => void Notification.requestPermission().then(() => setPermissionVersion((v) => v + 1))}
            >
              <BellRing size={14} /> Enable desktop notifications
            </button>
          ) : null}
          <button type="button" className="btn" onClick={() => void checkNow()} disabled={checking}>
            {checking ? <Spinner /> : <RefreshCw size={14} />} Check now
          </button>
          <button type="button" className="btn btn-primary" onClick={() => setCreating(true)}>
            <Plus size={15} /> New alert
          </button>
        </div>
      </div>

      <div className="grid gap-4 xl:grid-cols-[380px_minmax(0,1fr)]">
        <section className="panel h-fit overflow-hidden">
          <div className="panel-header">
            <h2 className="panel-title">Watchlist</h2>
            <span className="text-xs text-dim">{rules.data?.rules.length ?? 0} alerts</span>
          </div>
          {rules.error ? (
            <div className="p-4">
              <ErrorNote>{(rules.error as Error).message}</ErrorNote>
            </div>
          ) : !rules.data ? (
            <div className="space-y-2 p-4">
              <Skeleton className="h-16" />
              <Skeleton className="h-16" />
            </div>
          ) : rules.data.rules.length === 0 ? (
            <Empty>
              No alerts yet. Open any address or entity and click <b>Alert</b>, or create one here.
            </Empty>
          ) : (
            <ul className="divide-y divide-line">
              {rules.data.rules.map((r) => (
                <li
                  key={r.id}
                  className={clsx(
                    "cursor-pointer space-y-1.5 px-4 py-3 transition-colors hover:bg-panel-2",
                    ruleFilter === r.id && "bg-panel-2",
                    !r.enabled && "opacity-60",
                  )}
                  onClick={() => setRuleFilter(ruleFilter === r.id ? null : r.id)}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate font-medium">{r.name}</span>
                    <span className="flex shrink-0 items-center gap-1" onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={r.enabled}
                        title={r.enabled ? "Pause" : "Resume"}
                        onClick={() => void toggle(r)}
                        className={clsx(
                          "relative h-4.5 w-8 rounded-full transition-colors",
                          r.enabled ? "bg-accent" : "bg-line-2",
                        )}
                      >
                        <span
                          className={clsx(
                            "absolute top-0.5 size-3.5 rounded-full bg-white transition-all",
                            r.enabled ? "left-4" : "left-0.5",
                          )}
                        />
                      </button>
                      <button type="button" className="p-1 text-dim hover:text-out" title="Delete" onClick={() => void remove(r)}>
                        <Trash2 size={13} />
                      </button>
                    </span>
                  </div>
                  <div className="text-xs text-muted">
                    <Link
                      href={r.targetType === "entity" ? `/entity/${r.target}` : `/address/${r.target}`}
                      className="font-mono hover:text-accent"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {r.targetType === "entity" ? `entity: ${r.target}` : shortAddress(r.target, 6)}
                    </Link>
                  </div>
                  <div className="flex flex-wrap gap-1">
                    <span className="chip">
                      {r.direction === "any" ? "In & out" : r.direction === "in" ? "Inflows" : "Outflows"}
                    </span>
                    <span className="chip">≥ {formatUsd(r.minUsd)}</span>
                    {r.token ? <span className="chip">{r.token}</span> : null}
                    <span className="chip">
                      {r.chains ? r.chains.map((c) => getChain(c).short).join(", ") : "All chains"}
                    </span>
                    {r.webhookUrl ? (
                      <span className="chip" title={r.webhookUrl}>
                        <Webhook size={11} /> Webhook
                      </span>
                    ) : null}
                  </div>
                  <div className={clsx("text-[11px]", r.lastError ? "text-warn" : "text-dim")}>
                    {r.lastError
                      ? r.lastError
                      : r.lastCheckedAt
                        ? `Checked ${timeAgo(r.lastCheckedAt, now)}`
                        : "Waiting for first check…"}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="panel overflow-hidden">
          <div className="panel-header">
            <div className="flex items-center gap-2">
              <h2 className="panel-title">Triggered</h2>
              {ruleFilter ? (
                <button type="button" className="chip chip-active cursor-pointer" onClick={() => setRuleFilter(null)}>
                  {rules.data?.rules.find((r) => r.id === ruleFilter)?.name ?? "Filtered"} ✕
                </button>
              ) : null}
            </div>
            <button type="button" className="btn btn-ghost py-1 text-xs" onClick={() => void markRead()} disabled={!unreadIds.size}>
              <CheckCheck size={14} /> Mark all read
            </button>
          </div>
          {!events.data ? (
            <div className="space-y-2 p-4">
              {Array.from({ length: 5 }).map((_, i) => (
                <Skeleton key={i} className="h-7" />
              ))}
            </div>
          ) : shownEvents.length === 0 ? (
            <Empty>
              Nothing yet. New transfers that match an alert show up here, as a desktop notification and on its
              webhook.
            </Empty>
          ) : (
            <TransfersTable transfers={transfers} labels={labels} focal={watched} flashIds={unreadIds} />
          )}
        </section>
      </div>

      {creating ? (
        <AlertForm onClose={() => setCreating(false)} onCreated={() => void rules.mutate()} />
      ) : null}
    </div>
  );
}
