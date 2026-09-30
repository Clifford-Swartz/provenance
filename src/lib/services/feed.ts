import { getLargeTransfers } from "../blockscout";
import type { ChainKey } from "../chains";
import { resolveLabels, type LabelRequest } from "../labels";
import type { Transfer, TransfersPage } from "../types";

const MAX_ITEMS = 150;

/** Recent large transfers of major tokens and native coins across chains. */
export async function getWhaleFeed(chains: ChainKey[], minUsd: number): Promise<TransfersPage> {
  const settled = await Promise.allSettled(chains.map((c) => getLargeTransfers(c, minUsd)));

  const transfers: Transfer[] = [];
  const hints: LabelRequest[] = [];
  const errors: ChainKey[] = [];
  settled.forEach((r, i) => {
    if (r.status === "rejected") {
      errors.push(chains[i]);
      return;
    }
    transfers.push(...r.value.transfers);
    hints.push(...r.value.hints);
  });

  const seen = new Set<string>();
  const filtered = transfers
    .filter((t) => (t.usd ?? 0) >= minUsd && !seen.has(t.id) && seen.add(t.id))
    .sort((a, b) => b.timestamp - a.timestamp)
    .slice(0, MAX_ITEMS);

  const needed = new Set(filtered.flatMap((t) => [t.from.toLowerCase(), t.to?.toLowerCase()]));
  const labels = await resolveLabels(hints.filter((h) => needed.has(h.address.toLowerCase())));

  return { transfers: filtered, labels, cursor: null, errors };
}
