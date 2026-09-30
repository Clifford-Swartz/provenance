export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
    public url: string,
  ) {
    super(message);
  }
}

interface CacheEntry {
  expires: number;
  /** Until this time an expired value may still be served while refreshing. */
  staleUntil: number;
  value: Promise<unknown>;
  refreshing?: boolean;
}

export type Priority = "high" | "low";

/**
 * Caps concurrent requests per host so we stay under public API rate limits.
 * High-priority requests (what the user is looking at) jump ahead of slow
 * background ones like token balances.
 */
class Limiter {
  private active = 0;
  private queue: (() => void)[] = [];
  private lowQueue: (() => void)[] = [];
  constructor(private max: number) {}

  async run<T>(fn: () => Promise<T>, priority: Priority = "high"): Promise<T> {
    if (this.active >= this.max) {
      await new Promise<void>((resolve) =>
        (priority === "high" ? this.queue : this.lowQueue).push(resolve),
      );
    }
    this.active++;
    try {
      return await fn();
    } finally {
      this.active--;
      (this.queue.shift() ?? this.lowQueue.shift())?.();
    }
  }
}

// Module state lives on globalThis so dev-mode hot reloads don't reset it.
const g = globalThis as unknown as {
  __httpCache?: Map<string, CacheEntry>;
  __httpLimiters?: Map<string, Limiter>;
};
const cache = (g.__httpCache ??= new Map());
const limiters = (g.__httpLimiters ??= new Map());

const MAX_CACHE_ENTRIES = 3000;
const PER_HOST_CONCURRENCY = 6;

function limiterFor(url: string) {
  const host = new URL(url).host;
  let limiter = limiters.get(host);
  if (!limiter) {
    limiter = new Limiter(PER_HOST_CONCURRENCY);
    limiters.set(host, limiter);
  }
  return limiter;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function fetchWithRetry(
  url: string,
  timeoutMs: number,
  retries: number,
  priority: Priority,
): Promise<unknown> {
  let attempt = 0;
  for (;;) {
    const res = await limiterFor(url).run(() =>
      fetch(url, {
        headers: { accept: "application/json" },
        signal: AbortSignal.timeout(timeoutMs),
        cache: "no-store",
      }),
      priority,
    );
    if (res.ok) return res.json();

    const retryable = res.status === 429 || res.status >= 500;
    if (retryable && attempt < retries) {
      attempt++;
      const retryAfter = Number(res.headers.get("retry-after"));
      await sleep(retryAfter > 0 ? retryAfter * 1000 : 400 * 2 ** attempt);
      continue;
    }
    throw new HttpError(res.status, `${res.status} ${res.statusText}`, url);
  }
}

export interface GetJsonOptions {
  /** Seconds to cache a successful response. 0 disables caching. */
  ttl?: number;
  /**
   * Extra seconds after `ttl` during which the old value is returned
   * immediately while a fresh one is fetched in the background.
   */
  staleWhileRevalidate?: number;
  timeoutMs?: number;
  retries?: number;
  /** "low" waits behind interactive requests to the same host. */
  priority?: Priority;
}

/**
 * GET a JSON resource with an in-memory TTL cache. Concurrent callers for the
 * same URL share one in-flight request.
 */
export function getJson<T>(url: string, opts: GetJsonOptions = {}): Promise<T> {
  const {
    ttl = 30,
    staleWhileRevalidate = 0,
    timeoutMs = 15_000,
    retries = 2,
    priority = "high",
  } = opts;
  const now = Date.now();

  const hit = cache.get(url);
  if (hit && hit.expires > now) return hit.value as Promise<T>;
  if (hit && hit.staleUntil > now) {
    if (!hit.refreshing) {
      hit.refreshing = true;
      const fresh = fetchWithRetry(url, timeoutMs, retries, priority);
      fresh
        .then(() => store(url, fresh, ttl, staleWhileRevalidate))
        .catch(() => {
          hit.refreshing = false;
        });
    }
    return hit.value as Promise<T>;
  }

  const value = fetchWithRetry(url, timeoutMs, retries, priority);
  if (ttl > 0) {
    store(url, value, ttl, staleWhileRevalidate);
    value.catch(() => {
      if (cache.get(url)?.value === value) cache.delete(url);
    });
  }
  return value as Promise<T>;
}

function store(url: string, value: Promise<unknown>, ttl: number, swr: number) {
  const now = Date.now();
  cache.delete(url); // re-insert so it counts as the newest entry
  cache.set(url, { expires: now + ttl * 1000, staleUntil: now + (ttl + swr) * 1000, value });
  if (cache.size > MAX_CACHE_ENTRIES) {
    // Maps iterate in insertion order, so the first key is the oldest.
    cache.delete(cache.keys().next().value!);
  }
}

export function buildUrl(
  base: string,
  params: Record<string, string | number | undefined | null>,
) {
  const url = new URL(base);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== "") {
      url.searchParams.set(key, String(value));
    }
  }
  return url.toString();
}
