export function shortAddress(address: string, chars = 4) {
  if (!address) return "";
  return `${address.slice(0, chars + 2)}…${address.slice(-chars)}`;
}

const compactUsd = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  notation: "compact",
  // Explicit minimum: Node and Chrome disagree on the compact-currency default.
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});

const fullUsd = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 2,
});

export function formatUsd(value: number | null | undefined, opts?: { full?: boolean }) {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  if (value !== 0 && Math.abs(value) < 0.01) return "<$0.01";
  if (opts?.full || Math.abs(value) < 10_000) return fullUsd.format(value);
  return compactUsd.format(value);
}

export function formatAmount(value: number) {
  if (!Number.isFinite(value)) return "—";
  const abs = Math.abs(value);
  if (abs === 0) return "0";
  if (abs < 0.0001) return "<0.0001";
  if (abs >= 1e15) return value.toExponential(2);
  if (abs >= 1_000_000) {
    return new Intl.NumberFormat("en-US", {
      notation: "compact",
      maximumFractionDigits: 2,
    }).format(value);
  }
  return new Intl.NumberFormat("en-US", {
    maximumFractionDigits: abs >= 1000 ? 0 : abs >= 1 ? 3 : 6,
  }).format(value);
}

export function formatPrice(value: number | null) {
  if (value === null) return "—";
  if (value >= 1) return fullUsd.format(value);
  return `$${value.toPrecision(3)}`;
}

export function timeAgo(ms: number, now = Date.now()) {
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 60) return `${s}s ago`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h}h ago`;
  const d = Math.round(h / 24);
  if (d < 60) return `${d}d ago`;
  const mo = Math.round(d / 30);
  if (mo < 24) return `${mo}mo ago`;
  return `${Math.round(d / 365)}y ago`;
}

export function formatDateTime(ms: number) {
  return new Date(ms).toLocaleString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function slugify(value: string) {
  return value
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^\w\s-]/g, "")
    .trim()
    .replace(/[\s_]+/g, "-")
    .replace(/-+/g, "-")
    .slice(0, 64);
}

export function isAddressLike(value: string) {
  return /^0x[0-9a-fA-F]{40}$/.test(value.trim());
}

export function isTxHashLike(value: string) {
  return /^0x[0-9a-fA-F]{64}$/.test(value.trim());
}
