export type ChainKey =
  | "ethereum"
  | "base"
  | "arbitrum"
  | "optimism"
  | "polygon"
  | "zksync"
  | "unichain";

export interface FeedToken {
  address: string;
  symbol: string;
  /** "usd" tokens are filtered by USD directly; "eth"/"btc" need a price conversion. */
  peg: "usd" | "eth" | "btc";
}

export interface Chain {
  key: ChainKey;
  id: number;
  name: string;
  short: string;
  nativeSymbol: string;
  color: string;
  /** Blockscout instance, no trailing slash. Override with BLOCKSCOUT_URL_<KEY>. */
  host: string;
  /** Large, liquid tokens the whale feed watches on this chain. */
  feedTokens: FeedToken[];
  /**
   * Whether the whale feed scans native-coin transfers. Unfiltered native scans
   * time out on busy L2 explorers, so those chains only watch tokens.
   */
  feedNative: boolean;
}

const RAW_CHAINS: Chain[] = [
  {
    key: "ethereum",
    id: 1,
    name: "Ethereum",
    short: "ETH",
    nativeSymbol: "ETH",
    color: "#8a92b2",
    host: "https://eth.blockscout.com",
    feedNative: true,
    feedTokens: [
      { address: "0xdAC17F958D2ee523a2206206994597C13D831ec7", symbol: "USDT", peg: "usd" },
      { address: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48", symbol: "USDC", peg: "usd" },
      { address: "0x6B175474E89094C44Da98b954EedeAC495271d0F", symbol: "DAI", peg: "usd" },
      { address: "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2", symbol: "WETH", peg: "eth" },
      { address: "0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599", symbol: "WBTC", peg: "btc" },
    ],
  },
  {
    key: "base",
    id: 8453,
    name: "Base",
    short: "BASE",
    nativeSymbol: "ETH",
    color: "#2f6bff",
    host: "https://base.blockscout.com",
    feedNative: false,
    feedTokens: [
      { address: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", symbol: "USDC", peg: "usd" },
      { address: "0x4200000000000000000000000000000000000006", symbol: "WETH", peg: "eth" },
    ],
  },
  {
    key: "arbitrum",
    id: 42161,
    name: "Arbitrum",
    short: "ARB",
    nativeSymbol: "ETH",
    color: "#28a0f0",
    host: "https://arbitrum.blockscout.com",
    feedNative: false,
    feedTokens: [
      { address: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831", symbol: "USDC", peg: "usd" },
      { address: "0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9", symbol: "USDT0", peg: "usd" },
      { address: "0x82aF49447D8a07e3bd95BD0d56f35241523fBab1", symbol: "WETH", peg: "eth" },
    ],
  },
  {
    key: "optimism",
    id: 10,
    name: "Optimism",
    short: "OP",
    nativeSymbol: "ETH",
    color: "#ff0420",
    host: "https://explorer.optimism.io",
    feedNative: false,
    feedTokens: [
      { address: "0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85", symbol: "USDC", peg: "usd" },
      { address: "0x94b008aA00579c1307B0EF2c499aD98a8ce58e58", symbol: "USDT", peg: "usd" },
      { address: "0x4200000000000000000000000000000000000006", symbol: "WETH", peg: "eth" },
    ],
  },
  {
    key: "polygon",
    id: 137,
    name: "Polygon",
    short: "POL",
    nativeSymbol: "POL",
    color: "#8247e5",
    host: "https://polygon.blockscout.com",
    feedNative: true,
    feedTokens: [
      { address: "0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359", symbol: "USDC", peg: "usd" },
      { address: "0xc2132D05D31c914a87C6611C10748AEb04B58e8F", symbol: "USDT0", peg: "usd" },
      { address: "0x7ceB23fD6bC0adD59E62ac25578270cFf1b9f619", symbol: "WETH", peg: "eth" },
    ],
  },
  {
    key: "zksync",
    id: 324,
    name: "zkSync Era",
    short: "ZK",
    nativeSymbol: "ETH",
    color: "#a1a6ff",
    host: "https://zksync.blockscout.com",
    feedNative: false,
    feedTokens: [],
  },
  {
    key: "unichain",
    id: 130,
    name: "Unichain",
    short: "UNI",
    nativeSymbol: "ETH",
    color: "#f50db4",
    host: "https://unichain.blockscout.com",
    feedNative: false,
    feedTokens: [],
  },
];

function withOverrides(chain: Chain): Chain {
  const override =
    typeof process !== "undefined"
      ? process.env[`BLOCKSCOUT_URL_${chain.key.toUpperCase()}`]
      : undefined;
  return override ? { ...chain, host: override.replace(/\/+$/, "") } : chain;
}

export const CHAINS: Chain[] = RAW_CHAINS.map(withOverrides);

export const CHAIN_KEYS = CHAINS.map((c) => c.key);

const BY_KEY = new Map(CHAINS.map((c) => [c.key, c]));

export function getChain(key: ChainKey): Chain {
  const chain = BY_KEY.get(key);
  if (!chain) throw new Error(`Unknown chain: ${key}`);
  return chain;
}

export function isChainKey(value: unknown): value is ChainKey {
  return typeof value === "string" && BY_KEY.has(value as ChainKey);
}

/** Parses a comma-separated `chains` query param, falling back to every chain. */
export function parseChains(param: string | null | undefined): ChainKey[] {
  if (!param) return CHAIN_KEYS;
  const keys = param.split(",").filter(isChainKey);
  return keys.length ? keys : CHAIN_KEYS;
}

export function explorerTxUrl(chain: ChainKey, hash: string) {
  return `${getChain(chain).host}/tx/${hash}`;
}

export function explorerAddressUrl(chain: ChainKey, address: string) {
  return `${getChain(chain).host}/address/${address}`;
}
