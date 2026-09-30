import type { ChainKey } from "./chains";

export type EntityType =
  | "exchange"
  | "individual"
  | "fund"
  | "market-maker"
  | "defi"
  | "bridge"
  | "stablecoin"
  | "government"
  | "hacker"
  | "mixer"
  | "other";

export interface EntityRef {
  slug: string;
  name: string;
  type: EntityType;
}

export interface Entity extends EntityRef {
  website: string | null;
  twitter: string | null;
  description: string | null;
  source: LabelSource;
  addressCount?: number;
}

export type LabelSource = "user" | "seed" | "blockscout";

/** Everything we know about who controls an address. */
export interface AddressLabel {
  address: string;
  /** Specific name, e.g. "Binance 14" or "Hot Wallet". */
  name: string | null;
  entity: EntityRef | null;
  /** Generic classifiers such as "Exchange" or "Deposit Address". */
  tags: string[];
  source: LabelSource | null;
  ens: string | null;
  isContract: boolean;
}

export type LabelMap = Record<string, AddressLabel>;

export interface TokenRef {
  /** null for the chain's native coin. */
  address: string | null;
  symbol: string;
  name: string;
  decimals: number;
  icon: string | null;
  priceUsd: number | null;
  /** True when the explorer flags the token or it has no market price. */
  suspicious: boolean;
}

export interface Transfer {
  id: string;
  chain: ChainKey;
  hash: string;
  /** Unix milliseconds. */
  timestamp: number;
  block: number;
  from: string;
  to: string | null;
  kind: "native" | "erc20";
  token: TokenRef;
  amount: number;
  usd: number | null;
  method: string | null;
}

export interface TransfersPage {
  transfers: Transfer[];
  labels: LabelMap;
  /** Opaque cursor for the next page, or null when every chain is exhausted. */
  cursor: string | null;
  /** Chains that failed to load, so the UI can say the list is incomplete. */
  errors: ChainKey[];
  /**
   * Paging is per stream (one address on one chain, key "<chain>:<n>").
   * `streams` lists every stream of the request.
   */
  streams?: string[];
  /**
   * For each stream fetched in this call that has more pages: the timestamp of
   * the oldest item loaded. Streams merge correctly only down to the newest
   * of these values.
   */
  frontier?: Record<string, number>;
  /** Streams fetched in this call that have no more pages. */
  done?: string[];
  /** Streams that failed in this call (retried on the next one). */
  failed?: string[];
  /** Streams still loading when the response was sent; fetch them again to get them. */
  deferred?: string[];
}

export interface Holding {
  chain: ChainKey;
  token: TokenRef;
  amount: number;
  usd: number | null;
}

export interface ChainSummary {
  chain: ChainKey;
  nativeBalance: number;
  usd: number;
  tokenCount: number;
  active: boolean;
}

export interface AddressProfile {
  address: string;
  label: AddressLabel;
  totalUsd: number;
  chains: ChainSummary[];
  holdings: Holding[];
  errors: ChainKey[];
}

export interface Counterparty {
  address: string;
  inUsd: number;
  outUsd: number;
  count: number;
  chains: ChainKey[];
  lastSeen: number;
}

/** A priced, non-spam transfer in the compact form the visualizer works with. */
export interface FlowTransfer {
  id: string;
  chain: ChainKey;
  hash: string;
  timestamp: number;
  /** Lower-case. */
  from: string;
  /** Lower-case. */
  to: string;
  token: string;
  tokenAddress: string | null;
  amount: number;
  usd: number;
}

export interface FlowsResponse {
  transfers: FlowTransfer[];
  /** Only addresses that have a label. */
  labels: LabelMap;
  errors: ChainKey[];
  /** History is complete from this time on (null: all of it was loaded). */
  completeSince: number | null;
}

export type AlertDirection = "any" | "in" | "out";

export interface AlertRule {
  id: number;
  name: string;
  targetType: "address" | "entity";
  target: string;
  chains: ChainKey[] | null;
  direction: AlertDirection;
  minUsd: number;
  token: string | null;
  webhookUrl: string | null;
  enabled: boolean;
  createdAt: number;
  lastCheckedAt: number | null;
  lastError: string | null;
}

export interface AlertEvent {
  id: number;
  ruleId: number;
  ruleName: string;
  transfer: Transfer;
  labels: LabelMap;
  read: boolean;
  createdAt: number;
}
