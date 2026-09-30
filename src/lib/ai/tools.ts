import { isAddress } from "viem";
import { CHAIN_KEYS, isChainKey, type ChainKey } from "../chains";
import { ENTITY_TYPES } from "../entity-types";
import { formatAmount, formatUsd } from "../format";
import { getEntity, getEntityAddresses, listEntities, resolveLabels } from "../labels";
import { getWhaleFeed } from "../services/feed";
import { getAddressProfile } from "../services/profile";
import { search } from "../services/search";
import { traceFlows } from "../services/graph";
import { aggregateCounterparties, fetchRecentTransfers } from "../services/transfers";
import type { AddressLabel, LabelMap, Transfer } from "../types";
import type { GraphAction } from "./graph-actions";
import { emitGraphAction } from "./runs";

/*
 * Read-only tools that give Claude this app's data, served over MCP from
 * /api/mcp. Output is compact text: full addresses (so Claude can chain
 * calls), labels, and amounts. Strings that come from the chain (token
 * names, ENS names, public labels) are cleaned and truncated because they
 * are attacker-controlled.
 */

/** Who is calling: the chat run (from the x-provenance-run header), if any. */
export interface ToolContext {
  runId: string | null;
  /** The run was started from the visualizer, so graph_* tools may drive it. */
  graph: boolean;
}

export interface ToolDef {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  run: (args: Record<string, unknown>, ctx: ToolContext) => Promise<string>;
  /** Only offered when the question came from the visualizer. */
  graphOnly?: boolean;
}

class ToolError extends Error {}

// ---------------------------------------------------------------- formatting

/** Untrusted on-chain text: single line, no markup characters, bounded length. */
function clean(value: string | null | undefined, max = 48) {
  if (!value) return "";
  const s = value.replace(/[\u0000-\u001f\u007f<>`|[\]]/g, " ").replace(/\s+/g, " ").trim();
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

function who(address: string | null, labels: LabelMap) {
  if (!address) return "(contract creation)";
  const l: AddressLabel | undefined = labels[address.toLowerCase()];
  const parts = [
    l?.entity ? `${clean(l.entity.name)} {entity:${l.entity.slug}}` : null,
    l?.name ? clean(l.name) : null,
    !l?.entity && !l?.name && l?.ens ? clean(l.ens) : null,
  ].filter(Boolean);
  return `${parts.length ? parts.join(" / ") : "unlabeled"} [${address.toLowerCase()}]`;
}

function iso(ms: number) {
  return new Date(ms).toISOString().replace("T", " ").slice(0, 19) + "Z";
}

function transferLine(t: Transfer, labels: LabelMap, focal?: Set<string>) {
  const dir = !focal
    ? ""
    : focal.has(t.from.toLowerCase())
      ? "OUT "
      : t.to && focal.has(t.to.toLowerCase())
        ? "IN  "
        : "";
  return [
    iso(t.timestamp),
    t.chain,
    `${dir}${formatAmount(t.amount)} ${clean(t.token.symbol, 16)} (${formatUsd(t.usd)})`,
    `${who(t.from, labels)} -> ${who(t.to, labels)}`,
    `tx ${t.hash}`,
  ].join(" | ");
}

// ---------------------------------------------------------------- args

function str(args: Record<string, unknown>, key: string, required = true): string {
  const v = args[key];
  if (typeof v === "string" && v.trim()) return v.trim();
  if (required) throw new ToolError(`"${key}" is required`);
  return "";
}

function address(args: Record<string, unknown>, key = "address") {
  const v = str(args, key);
  if (!isAddress(v, { strict: false })) throw new ToolError(`"${v}" is not a valid EVM address`);
  return v.toLowerCase();
}

function num(args: Record<string, unknown>, key: string, fallback: number, min: number, max: number) {
  const v = Number(args[key]);
  return Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;
}

function chains(args: Record<string, unknown>): ChainKey[] {
  const v = args.chain;
  if (typeof v === "string" && isChainKey(v)) return [v];
  return CHAIN_KEYS;
}

function direction(args: Record<string, unknown>) {
  return args.direction === "in" || args.direction === "out" ? args.direction : "any";
}

const chainProp = {
  type: "string",
  enum: CHAIN_KEYS,
  description: "Limit to one chain. Omit for all chains.",
};

// ---------------------------------------------------------------- shared transfer listing

async function listTransfers(
  addresses: string[],
  args: Record<string, unknown>,
): Promise<{ text: string; transfers: Transfer[]; labels: LabelMap }> {
  const limit = num(args, "limit", 40, 1, 150);
  const minUsd = num(args, "min_usd", 0, 0, 1e13);
  const pages = Math.min(4, Math.ceil(limit / 50) + (minUsd > 0 ? 1 : 0));
  const { transfers, labels, errors, completeSince } = await fetchRecentTransfers(
    { addresses, chains: chains(args), direction: direction(args) },
    pages,
  );
  // Only rows inside the window that's complete on every chain, so nothing is silently missing.
  const complete = completeSince === null ? transfers : transfers.filter((t) => t.timestamp >= completeSince);
  const priced = complete.filter((t) => !t.token.suspicious && t.usd !== null && t.usd >= Math.max(minUsd, 0.01));
  const shown = priced.slice(0, limit);
  const focal = new Set(addresses);
  const header = [
    `${shown.length} transfers${priced.length > shown.length ? ` (newest of ${priced.length})` : ""}; spam, dust and unpriced tokens removed${minUsd ? `; only >= ${formatUsd(minUsd)}` : ""}.`,
    completeSince === null
      ? "This is the full history available."
      : `Complete since ${iso(completeSince)}; older activity was not loaded (raise "limit" to look further back).`,
    errors.length ? `Could not load: ${errors.join(", ")} — results may be incomplete.` : "",
    "USD uses current prices.",
  ]
    .filter(Boolean)
    .join(" ");
  return {
    text: [header, "", ...shown.map((t) => transferLine(t, labels, focal))].join("\n"),
    transfers,
    labels,
  };
}

// ---------------------------------------------------------------- tools

export const TOOLS: ToolDef[] = [
  {
    name: "search",
    description:
      "Find addresses, entities, labels, ENS names, tokens or a transaction by free text (e.g. 'binance', 'vitalik.eth', a token name, a tx hash).",
    inputSchema: {
      type: "object",
      properties: { query: { type: "string" } },
      required: ["query"],
    },
    run: async (args) => {
      const results = await search(str(args, "query"));
      if (!results.length) return "No matches.";
      return results
        .map((r) => {
          const target = r.href.startsWith("/address/")
            ? `address ${r.href.slice(9).toLowerCase()}`
            : r.href.startsWith("/entity/")
              ? `entity slug ${r.href.slice(8)}`
              : r.href;
          return `- [${r.kind}] ${clean(r.title, 60)}${r.subtitle ? ` — ${clean(r.subtitle, 80)}` : ""} → ${target}`;
        })
        .join("\n");
    },
  },
  {
    name: "address_profile",
    description:
      "Who owns an address (label/entity), its portfolio value, balances per chain and top holdings.",
    inputSchema: {
      type: "object",
      properties: { address: { type: "string" } },
      required: ["address"],
    },
    run: async (args) => {
      const a = address(args);
      const p = await getAddressProfile(a, CHAIN_KEYS);
      const l = p.label;
      const lines = [
        `Address: ${a}`,
        `Label: ${l.entity ? `${clean(l.entity.name)} (entity ${l.entity.slug}, ${l.entity.type})` : "no entity"}${l.name ? `; name "${clean(l.name)}"` : ""}${l.ens ? `; ENS ${clean(l.ens)}` : ""}${l.source ? `; source ${l.source}` : ""}`,
        l.tags.length ? `Tags: ${l.tags.map((t) => clean(t, 30)).join(", ")}` : "",
        `Contract: ${l.isContract ? "yes" : "no"}`,
        `Portfolio: ${formatUsd(p.totalUsd, { full: true })} (current prices; spam excluded)`,
        `Chains: ${p.chains
          .filter((c) => c.active)
          .map((c) => `${c.chain} ${formatUsd(c.usd)}`)
          .join(", ") || "none active"}`,
        p.errors.length ? `Could not load: ${p.errors.join(", ")}` : "",
        "",
        "Top holdings:",
        ...p.holdings
          .filter((h) => !h.token.suspicious && (h.usd ?? 0) >= 1)
          .slice(0, 15)
          .map((h) => `- ${h.chain} ${formatAmount(h.amount)} ${clean(h.token.symbol, 16)} = ${formatUsd(h.usd)}`),
      ];
      return lines.filter((x) => x !== "").join("\n");
    },
  },
  {
    name: "address_transfers",
    description:
      "Recent native-coin and ERC-20 transfers of an address, newest first, with counterparties labeled. Filter by chain, direction and minimum USD.",
    inputSchema: {
      type: "object",
      properties: {
        address: { type: "string" },
        chain: chainProp,
        direction: { type: "string", enum: ["any", "in", "out"] },
        min_usd: { type: "number", description: "Only transfers worth at least this much." },
        limit: { type: "number", description: "Rows to return (default 40, max 150)." },
      },
      required: ["address"],
    },
    run: async (args) => (await listTransfers([address(args)], args)).text,
  },
  {
    name: "counterparties",
    description:
      "Who an address transacts with most, by USD volume in its recent history: inflow, outflow, count, chains.",
    inputSchema: {
      type: "object",
      properties: {
        address: { type: "string" },
        chain: chainProp,
        depth: { type: "number", description: "Pages of history per chain, 1-4 (default 2)." },
      },
      required: ["address"],
    },
    run: async (args) => {
      const a = address(args);
      const { transfers, labels, errors } = await fetchRecentTransfers(
        { addresses: [a], chains: chains(args) },
        num(args, "depth", 2, 1, 4),
      );
      const cps = aggregateCounterparties(transfers, new Set([a])).slice(0, 25);
      if (!cps.length) return "No priced transfers with other addresses in the loaded history.";
      return [
        `Top ${cps.length} counterparties from ${transfers.length} recent transfers${errors.length ? ` (could not load ${errors.join(", ")})` : ""}:`,
        ...cps.map(
          (c) =>
            `- ${who(c.address, labels)} | received from: ${formatUsd(c.inUsd)} | sent to: ${formatUsd(c.outUsd)} | ${c.count} transfers | ${c.chains.join(",")} | last ${iso(c.lastSeen)}`,
        ),
      ].join("\n");
    },
  },
  {
    name: "labels",
    description: "Labels/entities for up to 50 addresses at once.",
    inputSchema: {
      type: "object",
      properties: { addresses: { type: "array", items: { type: "string" } } },
      required: ["addresses"],
    },
    run: async (args) => {
      const list = (Array.isArray(args.addresses) ? args.addresses : [])
        .filter((a): a is string => typeof a === "string" && isAddress(a, { strict: false }))
        .slice(0, 50);
      if (!list.length) throw new ToolError("Provide at least one valid address");
      const labels = await resolveLabels(list.map((a) => ({ address: a, chainId: 1 })));
      return list.map((a) => `- ${who(a, labels)}`).join("\n");
    },
  },
  {
    name: "entity",
    description: "An entity (exchange, fund, person, protocol…) and its known addresses.",
    inputSchema: {
      type: "object",
      properties: { slug: { type: "string", description: "Entity slug, e.g. 'binance'. Use search to find it." } },
      required: ["slug"],
    },
    run: async (args) => {
      const slug = str(args, "slug");
      const e = getEntity(slug);
      if (!e) throw new ToolError(`No entity "${slug}". Use search or list_entities.`);
      const addrs = getEntityAddresses(slug, 40);
      return [
        `${clean(e.name)} (slug ${e.slug}, type ${e.type}, source ${e.source})`,
        e.website ? `Website: ${clean(e.website, 80)}` : "",
        e.description ? `Notes: ${clean(e.description, 300)}` : "",
        `${e.addressCount ?? addrs.length} known addresses${addrs.length < (e.addressCount ?? 0) ? `; first ${addrs.length}` : ""}:`,
        ...addrs.map((a) => `- ${a.address}${a.label ? ` "${clean(a.label)}"` : ""} (${a.source})`),
      ]
        .filter(Boolean)
        .join("\n");
    },
  },
  {
    name: "entity_transfers",
    description:
      "Recent transfers across an entity's main addresses (up to 8), newest first. Moves between the entity's own addresses are included.",
    inputSchema: {
      type: "object",
      properties: {
        slug: { type: "string" },
        chain: chainProp,
        direction: { type: "string", enum: ["any", "in", "out"] },
        min_usd: { type: "number" },
        limit: { type: "number", description: "Rows to return (default 40, max 150)." },
      },
      required: ["slug"],
    },
    run: async (args) => {
      const slug = str(args, "slug");
      const addrs = getEntityAddresses(slug, 8).map((a) => a.address);
      if (!addrs.length) throw new ToolError(`Entity "${slug}" has no known addresses`);
      return (await listTransfers(addrs, args)).text;
    },
  },
  {
    name: "list_entities",
    description: "Browse known entities by name and/or type.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string" },
        type: { type: "string", enum: ENTITY_TYPES.map((t) => t.value) },
      },
    },
    run: async (args) => {
      const list = listEntities({
        q: str(args, "query", false) || undefined,
        type: str(args, "type", false) || undefined,
        limit: 60,
      });
      if (!list.length) return "No entities match.";
      return list.map((e) => `- ${clean(e.name)} (slug ${e.slug}, ${e.type}, ${e.addressCount ?? 0} addresses)`).join("\n");
    },
  },
  {
    name: "whale_feed",
    description:
      "Most recent large transfers (stablecoins, WETH/WBTC, and native coin on Ethereum & Polygon) across chains.",
    inputSchema: {
      type: "object",
      properties: {
        min_usd: { type: "number", description: "Default 1,000,000; minimum 10,000." },
        chain: chainProp,
        limit: { type: "number", description: "Rows (default 40, max 100)." },
      },
    },
    run: async (args) => {
      const feed = await getWhaleFeed(
        typeof args.chain === "string" && isChainKey(args.chain)
          ? [args.chain]
          : ["ethereum", "base", "arbitrum", "optimism", "polygon"],
        num(args, "min_usd", 1_000_000, 10_000, 1e13),
      );
      const rows = feed.transfers.slice(0, num(args, "limit", 40, 1, 100));
      if (!rows.length) return "No transfers above that size right now.";
      return [
        `${rows.length} most recent large transfers${feed.errors.length ? ` (could not load ${feed.errors.join(", ")})` : ""}:`,
        ...rows.map((t) => transferLine(t, feed.labels)),
      ].join("\n");
    },
  },
];

// ---------------------------------------------------------------- graph tools

function drive(ctx: ToolContext, action: GraphAction) {
  if (!ctx.graph || !ctx.runId || !emitGraphAction(ctx.runId, action)) {
    throw new ToolError("Graph tools only work when the question is asked from the visualizer.");
  }
}

function addressList(args: Record<string, unknown>, key: string, max: number) {
  const raw = Array.isArray(args[key]) ? (args[key] as unknown[]) : [args[key]];
  const list = raw
    .filter((a): a is string => typeof a === "string" && isAddress(a, { strict: false }))
    .map((a) => a.toLowerCase());
  if (!list.length) throw new ToolError(`"${key}" needs at least one valid address`);
  return [...new Set(list)].slice(0, max);
}

export const GRAPH_TOOLS: ToolDef[] = [
  {
    name: "graph_show",
    graphOnly: true,
    description:
      "Put addresses on the user's graph as starting points, each with its largest counterparties. Up to 6 at a time.",
    inputSchema: {
      type: "object",
      properties: { addresses: { type: "array", items: { type: "string" } } },
      required: ["addresses"],
    },
    run: async (args, ctx) => {
      const list = addressList(args, "addresses", 6);
      drive(ctx, { kind: "show", addresses: list });
      const labels = await resolveLabels(list.map((a) => ({ address: a, chainId: 1 })));
      return ["Added to the graph:", ...list.map((a) => `- ${who(a, labels)}`)].join("\n");
    },
  },
  {
    name: "graph_expand",
    graphOnly: true,
    description: "Open one node on the graph: show its largest counterparties (optionally only inflows or outflows).",
    inputSchema: {
      type: "object",
      properties: { address: { type: "string" }, direction: { type: "string", enum: ["any", "in", "out"] } },
      required: ["address"],
    },
    run: async (args, ctx) => {
      const a = address(args);
      drive(ctx, { kind: "expand", address: a, direction: direction(args) });
      return `Expanded ${a} on the graph.`;
    },
  },
  {
    name: "graph_trace",
    graphOnly: true,
    description:
      "Follow money from an address for several hops and draw the path on the graph. At each hop the largest flows (at least min_usd, top `branches`) are followed; exchanges, DeFi, bridges and mixers end a branch. Returns the path found.",
    inputSchema: {
      type: "object",
      properties: {
        address: { type: "string" },
        direction: { type: "string", enum: ["out", "in"], description: "out: where money went; in: where it came from." },
        hops: { type: "number", description: "1-4 (default 3)." },
        min_usd: { type: "number", description: "Smallest flow to follow (default 10,000)." },
        branches: { type: "number", description: "Flows followed per address per hop, 1-8 (default 5)." },
        depth: { type: "number", description: "History loaded per address and chain, in pages of 50 (1-4, default 2)." },
      },
      required: ["address"],
    },
    run: async (args, ctx) => {
      const a = address(args);
      const dir: "in" | "out" = args.direction === "in" ? "in" : "out";
      const opts = {
        address: a,
        direction: dir,
        hops: num(args, "hops", 3, 1, 4),
        minUsd: num(args, "min_usd", 10_000, 0, 1e13),
        branches: num(args, "branches", 5, 1, 8),
        pages: num(args, "depth", 2, 1, 4),
        stopAtServices: true,
      };
      drive(ctx, {
        kind: "trace",
        address: a,
        direction: dir,
        hops: opts.hops,
        minUsd: opts.minUsd,
        branches: opts.branches,
        pages: opts.pages,
      });
      const { edges, labels, stoppedAt, errors } = await traceFlows(opts);
      const what = dir === "out" ? "outflows" : "inflows";
      if (!edges.length) {
        return `No ${what} of at least ${formatUsd(opts.minUsd)} from ${who(a, labels)} in the loaded history (${opts.pages * 50} transfers per chain). Try a lower min_usd or more depth.`;
      }
      const lines = [
        `Traced ${what} from ${who(a, labels)}: ${opts.hops} hops, >= ${formatUsd(opts.minUsd)}, top ${opts.branches} per address. The graph on screen now shows this path.`,
      ];
      for (let hop = 1; hop <= opts.hops; hop++) {
        const hopEdges = edges.filter((e) => e.hop === hop);
        if (!hopEdges.length) break;
        lines.push("", `Hop ${hop}:`);
        for (const e of hopEdges) {
          lines.push(
            `- ${who(e.from, labels)} -> ${who(e.to, labels)} | ${formatUsd(e.usd)} | ${e.count} transfers | ${e.tokens.map((t) => clean(t, 16)).join(", ")}`,
          );
        }
      }
      if (stoppedAt.length) {
        lines.push("", `Branches ended at services: ${stoppedAt.map((x) => who(x, labels)).join("; ")}`);
      }
      if (errors.length) lines.push("", `Could not load: ${errors.join(", ")}.`);
      return lines.join("\n");
    },
  },
  {
    name: "graph_focus",
    graphOnly: true,
    description: "Select a node on the graph to point the user at it.",
    inputSchema: { type: "object", properties: { address: { type: "string" } }, required: ["address"] },
    run: async (args, ctx) => {
      const a = address(args);
      drive(ctx, { kind: "focus", address: a });
      return `Selected ${a} on the graph.`;
    },
  },
  {
    name: "graph_highlight",
    graphOnly: true,
    description: "Select the flow line from one address to another; the user sees its individual transfers.",
    inputSchema: {
      type: "object",
      properties: { from: { type: "string" }, to: { type: "string" } },
      required: ["from", "to"],
    },
    run: async (args, ctx) => {
      const from = address(args, "from");
      const to = address(args, "to");
      drive(ctx, { kind: "highlight", from, to });
      return `Highlighted the flow ${from} -> ${to}.`;
    },
  },
  {
    name: "graph_filter",
    graphOnly: true,
    description: "Filter the graph to certain token symbols and/or the last N days. Pass nothing to clear filters.",
    inputSchema: {
      type: "object",
      properties: {
        tokens: { type: "array", items: { type: "string" }, description: "Token symbols, e.g. USDT, ETH." },
        days: { type: "number" },
      },
    },
    run: async (args, ctx) => {
      const tokens = (Array.isArray(args.tokens) ? (args.tokens as unknown[]) : [])
        .filter((t): t is string => typeof t === "string" && !!t.trim())
        .map((t) => t.trim());
      const days = Number(args.days) > 0 ? Math.min(3650, Number(args.days)) : null;
      drive(ctx, { kind: "filter", tokens: tokens.length ? tokens : null, days });
      if (!tokens.length && !days) return "Graph filters cleared.";
      return `Graph filtered${tokens.length ? ` to ${tokens.join(", ")}` : ""}${days ? ` over the last ${days} days` : ""}.`;
    },
  },
  {
    name: "graph_clear",
    graphOnly: true,
    description: "Remove everything from the graph. Only when the user asks for a fresh start.",
    inputSchema: { type: "object", properties: {} },
    run: async (_args, ctx) => {
      drive(ctx, { kind: "clear" });
      return "Graph cleared.";
    },
  },
];

/** Tools offered to this caller: graph tools only for questions asked from the visualizer. */
export function listTools(ctx: ToolContext) {
  return [...TOOLS, ...(ctx.graph ? GRAPH_TOOLS : [])];
}

export async function callTool(name: string, args: Record<string, unknown>, ctx: ToolContext) {
  const tool = listTools(ctx).find((t) => t.name === name);
  if (!tool) return { text: `Unknown tool "${name}"`, isError: true };
  try {
    return { text: await tool.run(args ?? {}, ctx), isError: false };
  } catch (err) {
    const message = err instanceof ToolError ? err.message : `Tool failed: ${(err as Error).message}`;
    if (!(err instanceof ToolError)) console.warn(`[mcp] ${name} failed:`, err);
    return { text: message, isError: true };
  }
}
