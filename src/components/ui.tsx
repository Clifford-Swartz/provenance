"use client";

import clsx from "clsx";
import { Check, Copy, Loader2, TriangleAlert, X } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { getChain, type ChainKey } from "@/lib/chains";
import { entityTypeMeta } from "@/lib/entity-types";
import type { EntityType, TokenRef } from "@/lib/types";

export function ChainBadge({ chain, compact }: { chain: ChainKey; compact?: boolean }) {
  const c = getChain(chain);
  return (
    <span
      title={c.name}
      className="inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-semibold tracking-wide"
      style={{ background: `${c.color}22`, color: c.color }}
    >
      <span className="size-1.5 rounded-full" style={{ background: c.color }} />
      {compact ? null : c.short}
    </span>
  );
}

export function EntityAvatar({
  name,
  type,
  size = 20,
}: {
  name: string;
  type: EntityType | null;
  size?: number;
}) {
  const meta = entityTypeMeta(type);
  return (
    <span
      className="inline-flex shrink-0 items-center justify-center rounded-full font-bold text-black/80"
      style={{
        width: size,
        height: size,
        fontSize: Math.max(9, size * 0.45),
        background: type ? meta.color : "#3a4352",
        color: type ? "#0b0d12" : "#c5ccd8",
      }}
      title={type ? meta.label : undefined}
    >
      {/* Unlabeled addresses get a plain disc rather than a random hex digit. */}
      {/^0x/i.test(name) ? null : name.slice(0, 1).toUpperCase()}
    </span>
  );
}

export function TokenIcon({ token, size = 18 }: { token: TokenRef; size?: number }) {
  const [failed, setFailed] = useState(false);
  if (token.icon && !failed) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- remote icons from many hosts
      <img
        src={token.icon}
        alt=""
        width={size}
        height={size}
        className="shrink-0 rounded-full bg-panel-3"
        onError={() => setFailed(true)}
      />
    );
  }
  return (
    <span
      className="inline-flex shrink-0 items-center justify-center rounded-full bg-panel-3 font-semibold text-muted"
      style={{ width: size, height: size, fontSize: size * 0.42 }}
    >
      {token.symbol.slice(0, 2)}
    </span>
  );
}

export function CopyButton({ value, className }: { value: string; className?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      title="Copy"
      className={clsx("text-dim transition-colors hover:text-fg", className)}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        void navigator.clipboard.writeText(value).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1200);
        });
      }}
    >
      {copied ? <Check size={13} className="text-in" /> : <Copy size={13} />}
    </button>
  );
}

export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={clsx("animate-spin text-dim", className)} size={16} />;
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={clsx("animate-pulse rounded bg-panel-3", className)} />;
}

export function ErrorNote({ children }: { children: ReactNode }) {
  return (
    <div className="flex items-center gap-2 rounded-lg border border-out/30 bg-out/10 px-3 py-2 text-sm text-out">
      <TriangleAlert size={15} className="shrink-0" />
      <span>{children}</span>
    </div>
  );
}

export function PartialNote({ chains }: { chains: ChainKey[] }) {
  if (!chains.length) return null;
  return (
    <div className="flex items-center gap-2 px-4 py-2 text-xs text-warn">
      <TriangleAlert size={13} />
      Couldn&apos;t load {chains.map((c) => getChain(c).name).join(", ")} — results may be
      incomplete.
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="px-4 py-10 text-center text-sm text-dim">{children}</div>;
}

export function Modal({
  title,
  onClose,
  children,
  width = 460,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  width?: number;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/60 px-4 pt-[10vh] backdrop-blur-sm"
      onMouseDown={onClose}
    >
      <div
        className="panel w-full shadow-2xl shadow-black/60"
        style={{ maxWidth: width }}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="panel-header">
          <h2 className="text-sm font-semibold">{title}</h2>
          <button type="button" className="text-dim hover:text-fg" onClick={onClose}>
            <X size={16} />
          </button>
        </div>
        <div className="p-4">{children}</div>
      </div>
    </div>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block space-y-1">
      <span className="text-xs font-medium text-muted">{label}</span>
      {children}
      {hint ? <span className="block text-[11px] text-dim">{hint}</span> : null}
    </label>
  );
}

/** Re-renders every `ms` so relative timestamps ("12s ago") stay fresh. */
export function useNow(ms = 15_000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}
