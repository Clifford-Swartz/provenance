import { searchChain } from "../blockscout";
import { CHAINS } from "../chains";
import { isAddressLike, isTxHashLike, shortAddress } from "../format";
import { getJson } from "../http";
import { listEntities, resolveLabels, searchLabels } from "../labels";

export interface SearchResult {
  kind: "address" | "entity" | "label" | "token" | "ens" | "tx";
  title: string;
  subtitle?: string;
  href: string;
  external?: boolean;
  entityType?: string;
  icon?: string | null;
}

async function findTransaction(hash: string): Promise<SearchResult[]> {
  const hits = await Promise.all(
    CHAINS.map(async (c) => {
      try {
        await getJson(`${c.host}/api/v2/transactions/${hash}`, { ttl: 600, timeoutMs: 6000, retries: 0 });
        return {
          kind: "tx" as const,
          title: `Transaction on ${c.name}`,
          subtitle: shortAddress(hash, 8),
          href: `${c.host}/tx/${hash}`,
          external: true,
        };
      } catch {
        return null;
      }
    }),
  );
  return hits.filter((h) => h !== null);
}

/** Everything the search box can find: addresses, entities, labels, ENS names, tokens, txs. */
export async function search(query: string): Promise<SearchResult[]> {
  const q = query.trim();
  if (q.length < 2) return [];

  if (isAddressLike(q)) {
    const labels = await resolveLabels([{ address: q, chainId: 1 }]);
    const l = labels[q.toLowerCase()];
    return [
      {
        kind: "address",
        title: l?.entity?.name ?? l?.name ?? shortAddress(q, 6),
        subtitle: l?.name && l.entity ? `${l.name} · ${q}` : q,
        href: `/address/${q}`,
        entityType: l?.entity?.type,
      },
    ];
  }

  if (isTxHashLike(q)) return findTransaction(q);

  const results: SearchResult[] = [];

  for (const e of listEntities({ q, limit: 6 })) {
    results.push({
      kind: "entity",
      title: e.name,
      subtitle: `${e.type.replace("-", " ")} · ${e.addressCount ?? 0} known addresses`,
      href: `/entity/${e.slug}`,
      entityType: e.type,
    });
  }

  for (const l of searchLabels(q, 6)) {
    results.push({
      kind: "label",
      title: l.name ?? shortAddress(l.address),
      subtitle: `${l.entity ? `${l.entity.name} · ` : ""}${shortAddress(l.address, 6)}`,
      href: `/address/${l.address}`,
      entityType: l.entity?.type,
    });
  }

  // ENS names and token/contract names come from the Ethereum explorer.
  const remote = await searchChain("ethereum", q);
  for (const item of remote.slice(0, 8)) {
    if (!item.address_hash) continue;
    if (item.ens_info?.name) {
      results.unshift({
        kind: "ens",
        title: item.ens_info.name,
        subtitle: item.address_hash,
        href: `/address/${item.address_hash}`,
      });
    } else if (item.type === "token") {
      results.push({
        kind: "token",
        title: `${item.name ?? "Token"}${item.symbol ? ` (${item.symbol})` : ""}`,
        subtitle: `Token contract · ${shortAddress(item.address_hash, 6)}`,
        href: `/address/${item.address_hash}`,
        icon: item.icon_url,
      });
    } else if (item.type === "address" || item.type === "contract") {
      results.push({
        kind: "address",
        title: item.name ?? shortAddress(item.address_hash, 6),
        subtitle: item.address_hash,
        href: `/address/${item.address_hash}`,
      });
    }
  }

  const seen = new Set<string>();
  return results
    .filter((r) => {
      const key = r.href.toLowerCase();
      return !seen.has(key) && seen.add(key);
    })
    .slice(0, 14);
}
