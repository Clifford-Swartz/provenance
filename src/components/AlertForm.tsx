"use client";

import clsx from "clsx";
import { useState } from "react";
import { CHAINS, type ChainKey } from "@/lib/chains";
import { sendJson } from "@/lib/fetcher";
import type { AlertDirection, AlertRule } from "@/lib/types";
import { ErrorNote, Field, Modal, Spinner } from "./ui";

export function AlertForm({
  target,
  targetType,
  defaultName,
  onClose,
  onCreated,
}: {
  target?: string;
  targetType?: "address" | "entity";
  defaultName?: string;
  onClose: () => void;
  onCreated?: (rule: AlertRule) => void;
}) {
  const [kind, setKind] = useState<"address" | "entity">(targetType ?? "address");
  const [targetValue, setTargetValue] = useState(target ?? "");
  const [name, setName] = useState(defaultName ?? "");
  const [direction, setDirection] = useState<AlertDirection>("any");
  const [minUsd, setMinUsd] = useState(10_000);
  const [token, setToken] = useState("");
  const [chains, setChains] = useState<ChainKey[]>([]);
  const [webhookUrl, setWebhookUrl] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    setSaving(true);
    setError(null);
    try {
      if (typeof Notification !== "undefined" && Notification.permission === "default") {
        void Notification.requestPermission();
      }
      const res = await sendJson<{ rule: AlertRule }>("/api/alerts/rules", "POST", {
        name: name.trim() || `Watch ${targetValue.slice(0, 10)}`,
        targetType: kind,
        target: targetValue.trim(),
        direction,
        minUsd,
        token,
        chains,
        webhookUrl,
      });
      onCreated?.(res.rule);
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal title="Create alert" onClose={onClose} width={520}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        {target ? (
          <p className="font-mono text-xs break-all text-dim">
            {kind === "entity" ? `Entity: ${target}` : target}
          </p>
        ) : (
          <div className="grid grid-cols-[130px_1fr] gap-2">
            <select className="input" value={kind} onChange={(e) => setKind(e.target.value as "address" | "entity")}>
              <option value="address">Address</option>
              <option value="entity">Entity slug</option>
            </select>
            <input
              className="input font-mono"
              placeholder={kind === "address" ? "0x…" : "e.g. binance"}
              value={targetValue}
              onChange={(e) => setTargetValue(e.target.value)}
            />
          </div>
        )}

        <Field label="Alert name">
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Whale moves" />
        </Field>

        <div className="grid grid-cols-2 gap-3">
          <Field label="Direction">
            <select
              className="input"
              value={direction}
              onChange={(e) => setDirection(e.target.value as AlertDirection)}
            >
              <option value="any">Inflows &amp; outflows</option>
              <option value="in">Inflows only</option>
              <option value="out">Outflows only</option>
            </select>
          </Field>
          <Field label="Minimum value (USD)">
            <input
              className="input"
              type="number"
              min={0}
              step={1000}
              value={minUsd}
              onChange={(e) => setMinUsd(Number(e.target.value))}
            />
          </Field>
        </div>

        <Field label="Token symbol (optional)" hint="Only alert on this token, e.g. USDT or ETH.">
          <input className="input" value={token} onChange={(e) => setToken(e.target.value)} placeholder="Any token" />
        </Field>

        <Field label="Chains" hint={chains.length ? undefined : "Watching every chain."}>
          <div className="flex flex-wrap gap-1.5">
            {CHAINS.map((c) => {
              const on = chains.includes(c.key);
              return (
                <button
                  key={c.key}
                  type="button"
                  onClick={() => setChains(on ? chains.filter((x) => x !== c.key) : [...chains, c.key])}
                  className={clsx("chip cursor-pointer", on && "chip-active")}
                >
                  <span className="size-1.5 rounded-full" style={{ background: c.color }} />
                  {c.name}
                </button>
              );
            })}
          </div>
        </Field>

        <Field label="Webhook URL (optional)" hint="Discord and Slack incoming-webhook URLs work as-is.">
          <input
            className="input font-mono text-xs"
            value={webhookUrl}
            onChange={(e) => setWebhookUrl(e.target.value)}
            placeholder="https://discord.com/api/webhooks/…"
          />
        </Field>

        {error ? <ErrorNote>{error}</ErrorNote> : null}

        <div className="flex justify-end gap-2 pt-1">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={saving || !targetValue.trim()}>
            {saving ? <Spinner className="text-white" /> : null}
            Create alert
          </button>
        </div>
      </form>
    </Modal>
  );
}
