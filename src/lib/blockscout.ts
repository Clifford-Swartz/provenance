import { formatUnits } from "viem";
import { getChain, type ChainKey } from "./chains";
import { buildUrl, getJson, HttpError } from "./http";
import type { LabelRequest } from "./labels";
import type { Holding, TokenRef, Transfer } from "./types";

// ---------------------------------------------------------------- raw API shapes

interface BsAddressParam {
  hash: string;
  ens_domain_name?: string | null;
  is_contract?: boolean;
  name?: string | null;
}

interface BsToken {
  address_hash: string;
  symbol: string | null;
  name: string | null;
  decimals: string | null;
  exchange_rate: string | null;
  icon_url: string | null;
  type: string;
  reputation?: string | null;
}

interface BsAdvancedItem {
  hash: string;
  type: string;
  status?: string | null;
  method: string | null;
  timestamp: string;
  block_number: number;
  from: BsAddressParam;
  to: BsAddressParam | null;
  created_contract?: BsAddressParam | null;
  value: string | null;
  total: { decimals: string | null; value: string } | null;
  token: BsToken | null;
  transaction_index?: number | null;
  internal_transaction_index?: number | null;
  token_transfer_index?: number | null;
  token_transfer_batch_index?: number | null;
}

export type PageParams = Record<string, string | number | null>;

interface BsPage<T> {
  items: T[];
  next_page_params: PageParams | null;
}

interface BsAddress {
  hash: string;
  coin_balance: string | null;
  exchange_rate: string | null;
  ens_domain_name: string | null;
  is_contract: boolean;
  is_scam?: boolean;
  name: string | null;
  has_tokens: boolean;
  has_token_transfers: boolean;
  creation_transaction_hash: string | null;
}

interface BsTokenBalance {
  token: BsToken;
  value: string;
}

// ---------------------------------------------------------------- helpers

function api(chain: ChainKey, path: string) {
  return `${getChain(chain).host}/api/v2${path}`;
}

function toNumber(raw: string | null | undefined, decimals: number) {
  if (!raw) return 0;
  try {
    return Number(formatUnits(BigInt(raw), decimals));
  } catch {
    return Number(raw) / 10 ** decimals;
  }
}

const MAJOR_SYMBOLS = /^(usdt|usdc|usdt0|dai|weth|eth|wbtc|usde)$/i;

function tokenRef(chain: ChainKey, token: BsToken): TokenRef {
  const price = token.exchange_rate ? Number(token.exchange_rate) : null;
  const known = getChain(chain).feedTokens.some(
    (t) => t.address.toLowerCase() === token.address_hash.toLowerCase(),
  );
  // Spam airdrops often copy the symbol of a major token.
  const impersonating =
    !known && MAJOR_SYMBOLS.test(token.symbol ?? "") && getChain(chain).feedTokens.length > 0;
  return {
    address: token.address_hash,
    symbol: token.symbol ?? "???",
    name: token.name ?? token.symbol ?? "Unknown token",
    decimals: Number(token.decimals ?? 18),
    icon: token.icon_url,
    priceUsd: price && Number.isFinite(price) ? price : null,
    suspicious: impersonating || (!!token.reputation && token.reputation !== "ok"),
  };
}

export function nativeToken(chain: ChainKey, priceUsd: number | null): TokenRef {
  const c = getChain(chain);
  return {
    address: null,
    symbol: c.nativeSymbol,
    name: c.nativeSymbol === "ETH" ? "Ether" : c.nativeSymbol,
    decimals: 18,
    icon: null,
    priceUsd,
    suspicious: false,
  };
}

// ---------------------------------------------------------------- prices

interface BsStats {
  coin_price: string | null;
}

export async function getNativePrice(chain: ChainKey): Promise<number | null> {
  let price: number | null = null;
  try {
    const stats = await getJson<BsStats>(api(chain, "/stats"), {
      ttl: 120,
      staleWhileRevalidate: 600,
      timeoutMs: 8000,
    });
    const p = stats.coin_price ? Number(stats.coin_price) : NaN;
    price = Number.isFinite(p) ? p : null;
  } catch {
    price = null;
  }
  // Some L2 explorers (e.g. zkSync) don't report a price; their coin is still ETH.
  if (price === null && chain !== "ethereum" && getChain(chain).nativeSymbol === "ETH") {
    return getNativePrice("ethereum");
  }
  return price;
}

export async function getTokenPrice(chain: ChainKey, address: string): Promise<number | null> {
  try {
    const t = await getJson<BsToken>(api(chain, `/tokens/${address}`), { ttl: 300 });
    return t.exchange_rate ? Number(t.exchange_rate) : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- transfers

function normalizeItem(
  chain: ChainKey,
  item: BsAdvancedItem,
  nativePrice: number | null,
): Transfer | null {
  if (item.status && item.status !== "success" && item.status !== "ok") return null;
  const to = item.to?.hash ?? item.created_contract?.hash ?? null;
  const id = [
    chain,
    item.hash,
    item.internal_transaction_index ?? "-",
    item.token_transfer_index ?? "-",
    item.token_transfer_batch_index ?? "-",
  ].join(":");
  const timestamp = Date.parse(item.timestamp);

  if (item.token) {
    if (item.token.type !== "ERC-20" || !item.total) return null;
    const token = tokenRef(chain, item.token);
    const amount = toNumber(item.total.value, Number(item.total.decimals ?? token.decimals));
    if (amount <= 0) return null;
    return {
      id,
      chain,
      hash: item.hash,
      timestamp,
      block: item.block_number,
      from: item.from.hash,
      to,
      kind: "erc20",
      token,
      amount,
      usd: token.priceUsd !== null ? amount * token.priceUsd : null,
      method: item.method,
    };
  }

  const amount = toNumber(item.value, 18);
  if (amount <= 0) return null;
  return {
    id,
    chain,
    hash: item.hash,
    timestamp,
    block: item.block_number,
    from: item.from.hash,
    to,
    kind: "native",
    token: nativeToken(chain, nativePrice),
    amount,
    usd: nativePrice !== null ? amount * nativePrice : null,
    method: item.method,
  };
}

function labelHints(chain: ChainKey, items: BsAdvancedItem[]): LabelRequest[] {
  const chainId = getChain(chain).id;
  const hints: LabelRequest[] = [];
  for (const item of items) {
    for (const p of [item.from, item.to, item.created_contract]) {
      if (p?.hash) {
        hints.push({
          address: p.hash,
          chainId,
          ens: p.ens_domain_name ?? null,
          isContract: !!p.is_contract,
        });
      }
    }
  }
  return hints;
}

/**
 * Blockscout needs every key of `next_page_params` echoed back, including
 * nulls; if one is left out it silently returns the first page again.
 */
function pageParams(page: PageParams | null | undefined) {
  return Object.fromEntries(
    Object.entries(page ?? {}).map(([k, v]) => [k, v === null ? "null" : v]),
  );
}

export interface TransferQuery {
  /** Addresses whose transfers we want (one address, or all of an entity's). */
  addresses: string[];
  direction?: "any" | "in" | "out";
  /** Token contract address, or "native" for the chain's coin only. */
  token?: string | null;
  /** Minimum amount in token units; only meaningful together with `token`. */
  minAmount?: number | null;
  page?: PageParams | null;
}

export interface ChainTransfers {
  transfers: Transfer[];
  next: PageParams | null;
  hints: LabelRequest[];
  /** Timestamp of the oldest raw item in the page (before filtering). */
  oldest: number | null;
}

// Addresses too busy for the advanced filter (e.g. big exchange hot wallets)
// are served from the per-address endpoints instead; remember which they are.
const g = globalThis as unknown as { __heavyAddresses?: Map<string, number> };
const heavyAddresses = (g.__heavyAddresses ??= new Map<string, number>());
const HEAVY_TTL_MS = 6 * 3600_000;
const LEGACY_MODE = "legacy";

function isOverloaded(err: unknown) {
  if (err instanceof HttpError) return err.status === 422 || err.status >= 500;
  return err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
}

/**
 * Coin and ERC-20 transfers touching any of `addresses`, newest first.
 *
 * Uses Blockscout's advanced filter, which merges native, internal and token
 * moves. For a single address that is too busy for it, falls back to the
 * per-address token-transfer and transaction endpoints (internal transfers
 * are not included on that path).
 */
export async function getTransfers(chain: ChainKey, q: TransferQuery): Promise<ChainTransfers> {
  const single = q.addresses.length === 1 && q.minAmount == null ? q.addresses[0].toLowerCase() : null;
  const heavyKey = `${chain}:${single}`;

  if (single && q.page?.mode === LEGACY_MODE) return getTransfersLegacy(chain, single, q);
  if (single && !q.page && (heavyAddresses.get(heavyKey) ?? 0) > Date.now()) {
    return getTransfersLegacy(chain, single, q);
  }
  try {
    // Busy addresses usually answer within a few seconds or not at all.
    return await getTransfersAdvanced(chain, q, single && !q.page ? 10_000 : 25_000);
  } catch (err) {
    // Only switch paths on the first page, so a stream never mixes the two.
    if (single && !q.page && isOverloaded(err)) {
      heavyAddresses.set(heavyKey, Date.now() + HEAVY_TTL_MS);
      console.warn(`[blockscout] ${chain} ${single} too busy for advanced filter; using per-address endpoints`);
      return getTransfersLegacy(chain, single, q);
    }
    throw err;
  }
}

interface BsTokenTransfer {
  transaction_hash: string;
  block_number: number;
  log_index: number;
  method: string | null;
  timestamp: string | null;
  from: BsAddressParam;
  to: BsAddressParam | null;
  token: BsToken;
  total: { decimals: string | null; value: string } | null;
}

interface BsTransaction {
  hash: string;
  block_number: number;
  method: string | null;
  timestamp: string | null;
  status: string | null;
  value: string;
  from: BsAddressParam;
  to: BsAddressParam | null;
  created_contract: BsAddressParam | null;
}

/** Splits the flat legacy cursor ("tt:block_number", "tx:index", …) per source. */
function legacySource(page: PageParams | null | undefined, prefix: string): PageParams | "done" {
  if (page?.[`${prefix}:done`]) return "done";
  const out: PageParams = {};
  for (const [k, v] of Object.entries(page ?? {})) {
    if (k.startsWith(`${prefix}:`)) out[k.slice(prefix.length + 1)] = v;
  }
  return out;
}

async function getTransfersLegacy(
  chain: ChainKey,
  address: string,
  q: TransferQuery,
): Promise<ChainTransfers> {
  const filter = q.direction === "in" ? "to" : q.direction === "out" ? "from" : undefined;
  const ttState = q.token === "native" ? "done" : legacySource(q.page, "tt");
  const txState = q.token && q.token !== "native" ? "done" : legacySource(q.page, "tx");
  const opts = { ttl: 30, timeoutMs: 20_000, retries: 1 };

  const [tt, tx, nativePrice] = await Promise.all([
    ttState === "done"
      ? null
      : getJson<BsPage<BsTokenTransfer>>(
          buildUrl(api(chain, `/addresses/${address}/token-transfers`), {
            type: "ERC-20",
            filter,
            token: q.token && q.token !== "native" ? q.token : undefined,
            ...pageParams(ttState),
          }),
          opts,
        ),
    txState === "done"
      ? null
      : getJson<BsPage<BsTransaction>>(
          buildUrl(api(chain, `/addresses/${address}/transactions`), {
            filter,
            ...pageParams(txState),
          }),
          opts,
        ),
    getNativePrice(chain),
  ]);

  // Reshape into advanced-filter items so normalisation is shared.
  const items: BsAdvancedItem[] = [
    ...(tt?.items ?? [])
      .filter((t) => t.timestamp)
      .map(
        (t): BsAdvancedItem => ({
          hash: t.transaction_hash,
          type: "ERC-20",
          method: t.method,
          timestamp: t.timestamp!,
          block_number: t.block_number,
          from: t.from,
          to: t.to,
          value: null,
          total: t.total,
          token: t.token,
          token_transfer_index: t.log_index,
        }),
      ),
    ...(tx?.items ?? [])
      .filter((t) => t.timestamp)
      .map(
        (t): BsAdvancedItem => ({
          hash: t.hash,
          type: "coin_transfer",
          status: t.status === "error" ? "error" : "success",
          method: t.method,
          timestamp: t.timestamp!,
          block_number: t.block_number,
          from: t.from,
          to: t.to,
          created_contract: t.created_contract,
          value: t.value,
          total: null,
          token: null,
        }),
      ),
  ];

  const next: PageParams = { mode: LEGACY_MODE };
  const ends: number[] = [];
  for (const [prefix, res] of [
    ["tt", tt],
    ["tx", tx],
  ] as const) {
    if (!res?.next_page_params) {
      next[`${prefix}:done`] = 1;
      continue;
    }
    for (const [k, v] of Object.entries(res.next_page_params)) next[`${prefix}:${k}`] = v;
    const last = res.items.at(-1);
    if (last?.timestamp) ends.push(Date.parse(last.timestamp));
  }
  const more = !(next["tt:done"] && next["tx:done"]);

  return {
    transfers: items
      .map((item) => normalizeItem(chain, item, nativePrice))
      .filter((t): t is Transfer => t !== null),
    next: more ? next : null,
    hints: labelHints(chain, items),
    // Only rows newer than the less-deep source are complete.
    oldest: more && ends.length ? Math.max(...ends) : null,
  };
}

async function getTransfersAdvanced(
  chain: ChainKey,
  q: TransferQuery,
  timeoutMs: number,
): Promise<ChainTransfers> {
  const list = q.addresses.join(",");
  const direction = q.direction ?? "any";
  const types = q.token === "native" ? "coin_transfer" : q.token ? "ERC-20" : "coin_transfer,ERC-20";
  const url = buildUrl(api(chain, "/advanced-filters"), {
    transaction_types: types,
    from_address_hashes_to_include: direction === "in" ? undefined : list,
    to_address_hashes_to_include: direction === "out" ? undefined : list,
    address_relation: direction === "any" ? "or" : undefined,
    token_contract_address_hashes_to_include: q.token && q.token !== "native" ? q.token : undefined,
    amount_from: q.minAmount ?? undefined,
    ...pageParams(q.page),
  });

  const [page, nativePrice] = await Promise.all([
    getJson<BsPage<BsAdvancedItem>>(url, { ttl: 30, timeoutMs, retries: 1 }),
    getNativePrice(chain),
  ]);

  const transfers: Transfer[] = [];
  for (const item of page.items) {
    const t = normalizeItem(chain, item, nativePrice);
    if (t) transfers.push(t);
  }
  const last = page.items.at(-1);
  return {
    transfers,
    next: page.next_page_params,
    hints: labelHints(chain, page.items),
    oldest: last ? Date.parse(last.timestamp) : null,
  };
}

/** Large transfers of a chain's major tokens and native coin, for the whale feed. */
export async function getLargeTransfers(chain: ChainKey, minUsd: number): Promise<ChainTransfers> {
  const c = getChain(chain);
  const [nativePrice, ethPrice] = await Promise.all([
    getNativePrice(chain),
    getNativePrice("ethereum"),
  ]);

  const groups: { token: string; minAmount: number }[] = [];
  const usd = c.feedTokens.filter((t) => t.peg === "usd");
  if (usd.length) groups.push({ token: usd.map((t) => t.address).join(","), minAmount: minUsd });
  const eth = c.feedTokens.filter((t) => t.peg === "eth");
  if (eth.length && ethPrice) {
    groups.push({ token: eth.map((t) => t.address).join(","), minAmount: minUsd / ethPrice });
  }
  for (const btc of c.feedTokens.filter((t) => t.peg === "btc")) {
    const price = await getTokenPrice(chain, btc.address);
    if (price) groups.push({ token: btc.address, minAmount: minUsd / price });
  }

  const requests: Promise<ChainTransfers>[] = groups.map((grp) =>
    fetchFiltered(chain, "ERC-20", grp.token, grp.minAmount, nativePrice),
  );
  if (c.feedNative && nativePrice) {
    requests.push(fetchFiltered(chain, "coin_transfer", null, minUsd / nativePrice, nativePrice));
  }

  const settled = await Promise.allSettled(requests);
  const ok = settled.filter(
    (s): s is PromiseFulfilledResult<ChainTransfers> => s.status === "fulfilled",
  );
  if (!ok.length && settled.length) throw (settled[0] as PromiseRejectedResult).reason;
  return {
    transfers: ok.flatMap((s) => s.value.transfers),
    next: null,
    oldest: null,
    hints: ok.flatMap((s) => s.value.hints),
  };
}

/**
 * Rounds a threshold down to a few significant digits. Price-derived amounts
 * would otherwise change the URL (and miss the cache) on every tiny price
 * move; rounding down is safe because results are re-filtered by USD value.
 */
function floorSignificant(value: number, digits: number) {
  if (value <= 0) return 0;
  const scale = 10 ** (Math.floor(Math.log10(value)) - digits + 1);
  return Number((Math.floor(value / scale) * scale).toPrecision(digits));
}

async function fetchFiltered(
  chain: ChainKey,
  types: string,
  tokens: string | null,
  minAmount: number,
  nativePrice: number | null,
): Promise<ChainTransfers> {
  const url = buildUrl(api(chain, "/advanced-filters"), {
    transaction_types: types,
    token_contract_address_hashes_to_include: tokens ?? undefined,
    amount_from: floorSignificant(minAmount, 2),
  });
  const page = await getJson<BsPage<BsAdvancedItem>>(url, {
    ttl: 15,
    staleWhileRevalidate: 300,
    timeoutMs: 25_000,
    retries: 1,
  });
  const transfers = page.items
    .map((item) => normalizeItem(chain, item, nativePrice))
    .filter((t): t is Transfer => t !== null);
  return { transfers, next: null, hints: labelHints(chain, page.items), oldest: null };
}

// ---------------------------------------------------------------- address info

export interface ChainAddressInfo {
  chain: ChainKey;
  exists: boolean;
  nativeBalance: number;
  nativePrice: number | null;
  ens: string | null;
  isContract: boolean;
  contractName: string | null;
  hasTokens: boolean;
}

export async function getAddressInfo(chain: ChainKey, address: string): Promise<ChainAddressInfo> {
  try {
    const [a, price] = await Promise.all([
      getJson<BsAddress>(api(chain, `/addresses/${address}`), { ttl: 30 }),
      getNativePrice(chain),
    ]);
    return {
      chain,
      exists: true,
      nativeBalance: toNumber(a.coin_balance, 18),
      nativePrice: a.exchange_rate ? Number(a.exchange_rate) : price,
      ens: a.ens_domain_name,
      isContract: a.is_contract,
      contractName: a.name,
      hasTokens: a.has_tokens,
    };
  } catch (err) {
    if (err instanceof HttpError && err.status === 404) {
      return {
        chain,
        exists: false,
        nativeBalance: 0,
        nativePrice: null,
        ens: null,
        isContract: false,
        contractName: null,
        hasTokens: false,
      };
    }
    throw err;
  }
}

/** Top ERC-20 holdings (Blockscout sorts by fiat value, 50 per page). */
export async function getTokenHoldings(chain: ChainKey, address: string): Promise<Holding[]> {
  const page = await getJson<BsPage<BsTokenBalance>>(
    api(chain, `/addresses/${address}/tokens?type=ERC-20`),
    { ttl: 120, staleWhileRevalidate: 600, timeoutMs: 30_000, priority: "low" },
  );
  return page.items.map((item) => {
    const token = tokenRef(chain, item.token);
    const amount = toNumber(item.value, token.decimals);
    return {
      chain,
      token,
      amount,
      usd: token.priceUsd !== null ? amount * token.priceUsd : null,
    };
  });
}

// ---------------------------------------------------------------- search

export interface BsSearchItem {
  type: string;
  address_hash?: string;
  name?: string | null;
  symbol?: string | null;
  ens_info?: { name: string } | null;
  is_smart_contract_verified?: boolean;
  exchange_rate?: string | null;
  icon_url?: string | null;
}

export async function searchChain(chain: ChainKey, q: string): Promise<BsSearchItem[]> {
  try {
    const res = await getJson<BsPage<BsSearchItem>>(
      buildUrl(api(chain, "/search"), { q }),
      { ttl: 300, timeoutMs: 8000, retries: 0 },
    );
    return res.items;
  } catch {
    return [];
  }
}
