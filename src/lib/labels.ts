import { getDb } from "./db";
import { slugify } from "./format";
import { getJson } from "./http";
import { SEED_ENTITIES } from "./seed";
import type {
  AddressLabel,
  Entity,
  EntityRef,
  EntityType,
  LabelMap,
  LabelSource,
} from "./types";

const METADATA_URL = (
  process.env.BLOCKSCOUT_METADATA_URL ?? "https://metadata.services.blockscout.com"
).replace(/\/+$/, "");

/** Blockscout-derived labels older than this are fetched again. */
const LABEL_MAX_AGE_MS = 7 * 24 * 3600_000;
/** How long to remember that an address has no Blockscout label. */
const NEGATIVE_TTL_MS = 6 * 3600_000;
const METADATA_BATCH = 50;

// ---------------------------------------------------------------- rows

interface LabelRow {
  address: string;
  chain_id: number;
  label: string | null;
  entity_slug: string | null;
  tags: string;
  source: LabelSource;
  updated_at: number;
  e_name: string | null;
  e_type: EntityType | null;
}

interface EntityRow {
  slug: string;
  name: string;
  type: EntityType;
  website: string | null;
  twitter: string | null;
  description: string | null;
  source: LabelSource;
  address_count?: number;
}

function rowToEntity(row: EntityRow): Entity {
  return {
    slug: row.slug,
    name: row.name,
    type: row.type,
    website: row.website,
    twitter: row.twitter,
    description: row.description,
    source: row.source,
    addressCount: row.address_count,
  };
}

const LABEL_SELECT = `
  SELECT l.*, e.name AS e_name, e.type AS e_type
  FROM address_labels l LEFT JOIN entities e ON e.slug = l.entity_slug`;

function rowToLabel(row: LabelRow, hint?: LabelHint): AddressLabel {
  const entity: EntityRef | null =
    row.entity_slug && row.e_name
      ? { slug: row.entity_slug, name: row.e_name, type: row.e_type ?? "other" }
      : null;
  return {
    address: row.address,
    name: row.label,
    entity,
    tags: JSON.parse(row.tags) as string[],
    source: row.source,
    ens: hint?.ens ?? null,
    isContract: hint?.isContract ?? false,
  };
}

export function emptyLabel(address: string, hint?: LabelHint): AddressLabel {
  return {
    address: address.toLowerCase(),
    name: null,
    entity: null,
    tags: [],
    source: null,
    ens: hint?.ens ?? null,
    isContract: hint?.isContract ?? false,
  };
}

/** Lower number wins. */
function rowPriority(row: LabelRow, chainId: number) {
  if (row.source === "user") return 0;
  if (row.source === "seed") return 1;
  if (row.chain_id === chainId) return 2;
  if (row.chain_id === 1) return 3;
  return 4;
}

function selectRows(addresses: string[]): LabelRow[] {
  if (!addresses.length) return [];
  const db = getDb();
  const out: LabelRow[] = [];
  for (let i = 0; i < addresses.length; i += 500) {
    const chunk = addresses.slice(i, i + 500);
    out.push(
      ...(db
        .prepare(`${LABEL_SELECT} WHERE l.address IN (${chunk.map(() => "?").join(",")})`)
        .all(...chunk) as LabelRow[]),
    );
  }
  return out;
}

// ---------------------------------------------------------------- blockscout tags

interface MetaTag {
  slug: string;
  name: string;
  tagType: string;
  ordinal: number;
  meta: string | Record<string, unknown> | null;
}

interface MetadataResponse {
  addresses: Record<string, { tags: MetaTag[] }>;
}

// First match wins. A bare "hack" tag comes last because victims get tagged too
// (e.g. Wintermute's compromised vanity wallet).
const TYPE_HINTS: [RegExp, EntityType][] = [
  [/exploiter|hacker|drainer|phisher|scammer/i, "hacker"],
  [/mixer/i, "mixer"],
  [/exchange|fiat gateway|deposit address|hot wallet|cold wallet/i, "exchange"],
  [/market maker/i, "market-maker"],
  [/bridge|layer 2/i, "bridge"],
  [/\bfund\b|\bvc\b|venture/i, "fund"],
  [/dex|defi|router|liquid staking|lending/i, "defi"],
  [/celebrity|individual/i, "individual"],
  [/stablecoin/i, "stablecoin"],
  [/exploit|hack|phish|scam/i, "hacker"],
];

// Tags that describe the address rather than who owns it.
const IGNORED_TAGS = /^(note_\d+|credible token|token contract|smart contract)$/i;

/** Category words that must never become an entity of their own. */
const GENERIC_NAMES =
  /^(market maker|mev bot|bot|arbitrage bot|fund|fee recipient|wrapped|mapper|exchange|dex|bridge|router|hot wallet|cold wallet|deposit|deposit address|token|token contract|smart contract|contract|proxy|multisig|safe|eoa|whale|deployer|burn|treasury|airdrop|staking|validator|miner|null|unknown|phish \/ hack|exploit|hacker)$/i;

/** Blockscout name tags like "Market Maker: 0x51c7...2a7f" carry no real name. */
const HEX_IN_NAME = /0x[0-9a-f]{2,}/i;

function titleCase(value: string) {
  if (value !== value.toUpperCase()) return value;
  return value.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
}

function metaOf(tag: MetaTag): Record<string, unknown> {
  if (!tag.meta) return {};
  if (typeof tag.meta === "string") {
    try {
      return JSON.parse(tag.meta) as Record<string, unknown>;
    } catch {
      return {};
    }
  }
  return tag.meta;
}

/** "Binance Dep" → "Binance", "Wintermute_1" → "Wintermute", "Kraken: Hot Wallet" → "Kraken". */
function cleanEntityName(name: string) {
  return name
    .replace(/[:_].*$/, "")
    .replace(/\s+(dep|deposits?|hot wallets?|cold wallets?)$/i, "")
    .replace(/[\s-]*\d+$/, "")
    .trim();
}

function isGeneric(name: string) {
  return GENERIC_NAMES.test(name.trim()) || HEX_IN_NAME.test(name);
}

function findEntityByName(name: string): { slug: string; name: string; type: EntityType } | null {
  const db = getDb();
  const lower = name.toLowerCase().trim();
  if (!lower) return null;
  return (
    (db
      .prepare(
        `SELECT e.slug, e.name, e.type FROM entity_aliases a JOIN entities e ON e.slug = a.slug WHERE a.alias = ?`,
      )
      .get(lower) as EntityRef | undefined) ??
    (db
      .prepare(`SELECT slug, name, type FROM entities WHERE slug = ?`)
      .get(slugify(name)) as EntityRef | undefined) ??
    null
  );
}

function ensureEntity(name: string, type: EntityType): EntityRef {
  const existing = findEntityByName(name);
  if (existing) return existing;
  const db = getDb();
  const slug = slugify(name) || `entity-${Date.now()}`;
  const now = Date.now();
  db.prepare(
    `INSERT OR IGNORE INTO entities (slug, name, type, source, created_at, updated_at)
     VALUES (?, ?, ?, 'blockscout', ?, ?)`,
  ).run(slug, name, type, now, now);
  db.prepare(`INSERT OR IGNORE INTO entity_aliases (alias, slug) VALUES (?, ?)`).run(
    name.toLowerCase(),
    slug,
  );
  return { slug, name, type };
}

/** Turns Blockscout's flat tag list into a name, an owning entity and classifiers. */
function interpretTags(tags: MetaTag[]) {
  const nameTags = tags
    .filter((t) => t.tagType === "name")
    .sort((a, b) => b.ordinal - a.ordinal);
  const protocolTags = tags.filter((t) => t.tagType === "protocol");
  const genericTags = tags.filter(
    (t) => (t.tagType === "generic" || t.tagType === "classifier") && !IGNORED_TAGS.test(t.name),
  );

  const mainEntity = tags
    .map((t) => metaOf(t).main_entity)
    .find((v): v is string => typeof v === "string" && v.length > 0);

  const allText = [...genericTags, ...nameTags].map((t) => t.name).join(" | ");
  const type = TYPE_HINTS.find(([re]) => re.test(allText))?.[1] ?? "other";

  // Strong signals may create a new entity; weak ones only match existing entities.
  let entity: EntityRef | null = null;
  const strong = [mainEntity, ...protocolTags.map((t) => t.name)].filter(
    (n): n is string => !!n && !isGeneric(n) && !isGeneric(cleanEntityName(n)),
  );
  const weak = [
    ...genericTags.map((t) => t.name),
    ...nameTags.map((t) => cleanEntityName(t.name)),
  ].filter((n) => n && !isGeneric(n));

  for (const candidate of [...strong, ...weak]) {
    const found = findEntityByName(candidate) ?? findEntityByName(cleanEntityName(candidate));
    if (found) {
      entity = found;
      break;
    }
  }
  if (!entity && strong.length) {
    const name = cleanEntityName(strong[0]);
    if (name && !isGeneric(name)) entity = ensureEntity(name, type);
  }

  // Prefer a real name ("Binance 14") over placeholders ("MEV Bot: 0x51C…a7F").
  const usable = nameTags.filter((t) => !HEX_IN_NAME.test(t.name));
  let name: string | null = (usable[0] ?? nameTags[0])?.name ?? null;
  name = name ? titleCase(name) : null;
  if (name && entity) {
    const lowerEntity = entity.name.toLowerCase();
    const head = name.includes(":") ? name.slice(0, name.indexOf(":")) : null;
    if (head && findEntityByName(head)?.slug === entity.slug) {
      // "Coinbase Exchange: Hot Wallet" under Coinbase → "Hot Wallet".
      name = name.slice(head.length + 1).trim();
    } else if (
      name.toLowerCase().startsWith(lowerEntity) &&
      /^ [a-z]/i.test(name.slice(lowerEntity.length))
    ) {
      // "Binance Deposit" under Binance → "Deposit"; "Coinbase 10" stays as is.
      name = name.slice(lowerEntity.length).trim();
    }
    if (name.toLowerCase() === lowerEntity) {
      name = usable.find((t) => t.name.toLowerCase() !== lowerEntity)?.name ?? null;
    }
  }

  const seen = new Set<string>([entity?.name.toLowerCase() ?? ""]);
  const tagNames: string[] = [];
  for (const t of genericTags) {
    const n = titleCase(t.name);
    if (!seen.has(n.toLowerCase())) {
      seen.add(n.toLowerCase());
      tagNames.push(n);
    }
  }

  return { name, entity, tags: tagNames.slice(0, 6) };
}

const g = globalThis as unknown as { __labelMisses?: Map<string, number> };
const misses = (g.__labelMisses ??= new Map<string, number>());

async function fetchBlockscoutLabels(chainId: number, addresses: string[]) {
  const db = getDb();
  const upsert = db.prepare(`
    INSERT INTO address_labels (address, chain_id, label, entity_slug, tags, source, updated_at)
    VALUES (?, ?, ?, ?, ?, 'blockscout', ?)
    ON CONFLICT(address, chain_id) DO UPDATE SET
      label = excluded.label, entity_slug = excluded.entity_slug,
      tags = excluded.tags, updated_at = excluded.updated_at
    WHERE address_labels.source = 'blockscout'
  `);

  const batches: string[][] = [];
  for (let i = 0; i < addresses.length; i += METADATA_BATCH) {
    batches.push(addresses.slice(i, i + METADATA_BATCH));
  }

  await Promise.all(
    batches.map(async (batch) => {
      let data: MetadataResponse;
      try {
        data = await getJson<MetadataResponse>(
          `${METADATA_URL}/api/v1/metadata?addresses=${batch.join(",")}&chainId=${chainId}`,
          { ttl: 3600, timeoutMs: 8000, retries: 1 },
        );
      } catch {
        return; // Labels are enrichment; a failed lookup just means no label.
      }
      const found = new Map(
        Object.entries(data.addresses ?? {}).map(([a, v]) => [a.toLowerCase(), v.tags]),
      );
      const now = Date.now();
      for (const address of batch) {
        const tags = found.get(address);
        const parsed = tags?.length ? interpretTags(tags) : null;
        if (!parsed || (!parsed.name && !parsed.entity && !parsed.tags.length)) {
          misses.set(`${chainId}:${address}`, now + NEGATIVE_TTL_MS);
          continue;
        }
        upsert.run(
          address,
          chainId,
          parsed.name,
          parsed.entity?.slug ?? null,
          JSON.stringify(parsed.tags),
          now,
        );
      }
    }),
  );
}

// ---------------------------------------------------------------- resolve

export interface LabelHint {
  ens?: string | null;
  isContract?: boolean;
}

export interface LabelRequest extends LabelHint {
  address: string;
  chainId: number;
}

/**
 * Resolves labels for many addresses at once: user labels, then the curated
 * seed list, then Blockscout's public labels (fetched and stored on first sight).
 */
export async function resolveLabels(requests: LabelRequest[]): Promise<LabelMap> {
  const byAddress = new Map<string, LabelRequest>();
  const chainsFor = new Map<string, Set<number>>();
  for (const r of requests) {
    if (!r.address) continue;
    const address = r.address.toLowerCase();
    const prev = byAddress.get(address);
    byAddress.set(address, {
      ...r,
      address,
      // The first request decides which chain's label is preferred.
      chainId: prev?.chainId ?? r.chainId,
      ens: r.ens ?? prev?.ens ?? null,
      isContract: r.isContract || prev?.isContract || false,
    });
    if (!chainsFor.has(address)) chainsFor.set(address, new Set());
    chainsFor.get(address)!.add(r.chainId);
  }
  const addresses = [...byAddress.keys()];

  const group = (rows: LabelRow[]) => {
    const map = new Map<string, LabelRow[]>();
    for (const row of rows) {
      if (!map.has(row.address)) map.set(row.address, []);
      map.get(row.address)!.push(row);
    }
    return map;
  };

  let grouped = group(selectRows(addresses));

  const now = Date.now();
  const toFetch = new Map<number, string[]>();
  for (const address of addresses) {
    const rows = grouped.get(address) ?? [];
    if (rows.some((r) => r.chain_id === 0)) continue;
    for (const chainId of chainsFor.get(address)!) {
      const row = rows.find((r) => r.chain_id === chainId);
      if (row && now - row.updated_at < LABEL_MAX_AGE_MS) continue;
      const miss = misses.get(`${chainId}:${address}`);
      if (miss && miss > now) continue;
      if (!toFetch.has(chainId)) toFetch.set(chainId, []);
      toFetch.get(chainId)!.push(address);
    }
  }

  if (toFetch.size) {
    await Promise.all(
      [...toFetch].map(([chainId, list]) => fetchBlockscoutLabels(chainId, list)),
    );
    grouped = group(selectRows(addresses));
  }

  const result: LabelMap = {};
  for (const [address, req] of byAddress) {
    const rows = grouped.get(address);
    if (!rows?.length) {
      result[address] = emptyLabel(address, req);
      continue;
    }
    const best = [...rows].sort(
      (a, b) => rowPriority(a, req.chainId) - rowPriority(b, req.chainId),
    )[0];
    result[address] = rowToLabel(best, req);
  }
  return result;
}

// ---------------------------------------------------------------- entities

export function listEntities(opts: { q?: string; limit?: number; type?: string } = {}): Entity[] {
  const db = getDb();
  const where: string[] = [];
  const args: unknown[] = [];
  if (opts.q) {
    where.push(`(e.name LIKE ? OR e.slug IN (SELECT slug FROM entity_aliases WHERE alias LIKE ?))`);
    args.push(`%${opts.q}%`, `%${opts.q.toLowerCase()}%`);
  }
  if (opts.type) {
    where.push(`e.type = ?`);
    args.push(opts.type);
  }
  const rows = db
    .prepare(
      `SELECT e.*, (SELECT COUNT(DISTINCT address) FROM address_labels l WHERE l.entity_slug = e.slug) AS address_count
       FROM entities e
       ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
       ORDER BY CASE e.source WHEN 'user' THEN 0 WHEN 'seed' THEN 1 ELSE 2 END, address_count DESC, e.name
       LIMIT ?`,
    )
    .all(...args, opts.limit ?? 200) as EntityRow[];
  return rows.map(rowToEntity);
}

export function getEntity(slug: string): Entity | null {
  const row = getDb()
    .prepare(
      `SELECT e.*, (SELECT COUNT(DISTINCT address) FROM address_labels l WHERE l.entity_slug = e.slug) AS address_count
       FROM entities e WHERE slug = ?`,
    )
    .get(slug) as EntityRow | undefined;
  return row ? rowToEntity(row) : null;
}

export interface EntityAddress {
  address: string;
  label: string | null;
  chainId: number;
  source: LabelSource;
  tags: string[];
}

export function getEntityAddresses(slug: string, limit = 500): EntityAddress[] {
  const rows = getDb()
    .prepare(
      `SELECT address, chain_id, label, source, tags FROM address_labels
       WHERE entity_slug = ?
       ORDER BY CASE source WHEN 'user' THEN 0 WHEN 'seed' THEN 1 ELSE 2 END, label
       LIMIT ?`,
    )
    .all(slug, limit) as {
    address: string;
    chain_id: number;
    label: string | null;
    source: LabelSource;
    tags: string;
  }[];
  const seen = new Set<string>();
  const out: EntityAddress[] = [];
  for (const r of rows) {
    if (seen.has(r.address)) continue;
    seen.add(r.address);
    out.push({
      address: r.address,
      label: r.label,
      chainId: r.chain_id,
      source: r.source,
      tags: JSON.parse(r.tags),
    });
  }
  return out;
}

export interface EntityInput {
  name: string;
  type: EntityType;
  website?: string | null;
  twitter?: string | null;
  description?: string | null;
}

export function saveEntity(input: EntityInput, slug?: string): Entity {
  const db = getDb();
  const now = Date.now();
  const finalSlug = slug ?? (slugify(input.name) || `entity-${now}`);
  db.prepare(
    `INSERT INTO entities (slug, name, type, website, twitter, description, source, created_at, updated_at)
     VALUES (@slug, @name, @type, @website, @twitter, @description, 'user', @now, @now)
     ON CONFLICT(slug) DO UPDATE SET
       name = excluded.name, type = excluded.type, website = excluded.website,
       twitter = excluded.twitter, description = excluded.description,
       source = 'user', updated_at = excluded.updated_at`,
  ).run({
    slug: finalSlug,
    name: input.name.trim(),
    type: input.type,
    website: input.website || null,
    twitter: input.twitter || null,
    description: input.description || null,
    now,
  });
  db.prepare(`INSERT OR IGNORE INTO entity_aliases (alias, slug) VALUES (?, ?)`).run(
    input.name.trim().toLowerCase(),
    finalSlug,
  );
  return getEntity(finalSlug)!;
}

export function deleteEntity(slug: string) {
  getDb().prepare(`DELETE FROM entities WHERE slug = ?`).run(slug);
}

// ---------------------------------------------------------------- user labels

export function setUserLabel(
  address: string,
  input: { label: string | null; entitySlug: string | null },
) {
  getDb()
    .prepare(
      `INSERT INTO address_labels (address, chain_id, label, entity_slug, tags, source, updated_at)
       VALUES (?, 0, ?, ?, '[]', 'user', ?)
       ON CONFLICT(address, chain_id) DO UPDATE SET
         label = excluded.label, entity_slug = excluded.entity_slug,
         source = 'user', updated_at = excluded.updated_at`,
    )
    .run(address.toLowerCase(), input.label || null, input.entitySlug || null, Date.now());
}

export function deleteUserLabel(address: string) {
  const db = getDb();
  const lower = address.toLowerCase();
  db.prepare(`DELETE FROM address_labels WHERE address = ? AND chain_id = 0 AND source = 'user'`).run(
    lower,
  );
  // Restore the curated label if the user had overridden one.
  for (const e of SEED_ENTITIES) {
    const hit = e.addresses.find(([a]) => a.toLowerCase() === lower);
    if (hit) {
      db.prepare(
        `INSERT OR IGNORE INTO address_labels (address, chain_id, label, entity_slug, tags, source, updated_at)
         VALUES (?, 0, ?, ?, '[]', 'seed', ?)`,
      ).run(lower, hit[1], e.slug, Date.now());
    }
  }
}

/** Free-text search over stored labels, for the search bar. */
export function searchLabels(q: string, limit = 8) {
  const rows = getDb()
    .prepare(
      `${LABEL_SELECT}
       WHERE l.label LIKE ?
       ORDER BY CASE l.source WHEN 'user' THEN 0 WHEN 'seed' THEN 1 ELSE 2 END
       LIMIT ?`,
    )
    .all(`%${q}%`, limit) as LabelRow[];
  return rows.map((r) => rowToLabel(r));
}
