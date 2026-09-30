import { getTransfers, type PageParams } from "../blockscout";
import { CHAIN_KEYS, type ChainKey } from "../chains";
import { formatAmount, formatUsd, shortAddress } from "../format";
import { getEntityAddresses, resolveLabels } from "../labels";
import type { AlertRule, LabelMap, Transfer } from "../types";
import { getCursor, insertEvent, listRules, markChecked, setCursor } from "./store";

const POLL_SECONDS = Math.max(15, Number(process.env.ALERT_POLL_SECONDS ?? 45));
/** Pages to walk back per check, so busy addresses don't skip transfers. */
const MAX_PAGES = 4;
/** Each address is checked separately on every chain, so cap entity size. */
const MAX_ENTITY_ADDRESSES = 10;

function ruleAddresses(rule: AlertRule): string[] {
  if (rule.targetType === "address") return [rule.target];
  return getEntityAddresses(rule.target, MAX_ENTITY_ADDRESSES).map((a) => a.address);
}

function matches(rule: AlertRule, t: Transfer, watched: Set<string>) {
  if (t.token.suspicious) return false;
  if ((t.usd ?? 0) < rule.minUsd) return false;
  if (rule.token && t.token.symbol.toLowerCase() !== rule.token.toLowerCase()) return false;
  const outgoing = watched.has(t.from.toLowerCase());
  const incoming = !!t.to && watched.has(t.to.toLowerCase());
  if (outgoing && incoming && rule.targetType === "entity") return false; // internal shuffle
  if (rule.direction === "in") return incoming;
  if (rule.direction === "out") return outgoing;
  return incoming || outgoing;
}

function describe(t: Transfer, labels: LabelMap) {
  const name = (a: string | null) => {
    if (!a) return "contract creation";
    const l = labels[a.toLowerCase()];
    return l?.entity?.name ?? l?.name ?? l?.ens ?? shortAddress(a);
  };
  return `${formatAmount(t.amount)} ${t.token.symbol} (${formatUsd(t.usd)}) ${name(t.from)} → ${name(t.to)} on ${t.chain}`;
}

async function sendWebhook(rule: AlertRule, t: Transfer, labels: LabelMap) {
  if (!rule.webhookUrl) return;
  const text = `🔔 ${rule.name}: ${describe(t, labels)}`;
  try {
    // `content` is what Discord reads, `text` is what Slack reads.
    await fetch(rule.webhookUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: text, text, transfer: t }),
      signal: AbortSignal.timeout(8000),
    });
  } catch (err) {
    console.warn(`[alerts] webhook for rule ${rule.id} failed:`, (err as Error).message);
  }
}

async function checkChain(rule: AlertRule, chain: ChainKey, addresses: string[]) {
  const cursor = getCursor(rule.id, chain);
  const watched = new Set(addresses.map((a) => a.toLowerCase()));

  const byId = new Map<string, Transfer>();
  const hints: Parameters<typeof resolveLabels>[0] = [];
  // One address at a time: Blockscout is slow with many busy addresses per query.
  for (const address of addresses) {
    let page: PageParams | null = null;
    for (let i = 0; i < MAX_PAGES; i++) {
      const res = await getTransfers(chain, { addresses: [address], direction: rule.direction, page });
      for (const t of res.transfers) byId.set(t.id, t);
      hints.push(...res.hints);
      // First check only records a starting point; we don't alert on history.
      if (cursor === null || !res.next || (res.oldest ?? 0) < cursor) break;
      page = res.next;
    }
  }
  const collected = [...byId.values()];

  const newest = collected.reduce((m, t) => Math.max(m, t.timestamp), 0);
  if (cursor === null) {
    setCursor(rule.id, chain, newest || Date.now());
    return 0;
  }

  // ">=" plus the unique index lets transfers from the cursor's own second through.
  const fresh = collected.filter((t) => t.timestamp >= cursor && matches(rule, t, watched));
  if (fresh.length) {
    const labels = await resolveLabels(hints);
    let created = 0;
    for (const t of fresh.sort((a, b) => a.timestamp - b.timestamp)) {
      if (insertEvent(rule.id, t, labels)) {
        created++;
        await sendWebhook(rule, t, labels);
      }
    }
    if (created) console.log(`[alerts] rule "${rule.name}": ${created} new on ${chain}`);
  }
  if (newest) setCursor(rule.id, chain, newest);
  return fresh.length;
}

export async function checkRule(rule: AlertRule) {
  const addresses = ruleAddresses(rule);
  if (!addresses.length) {
    markChecked(rule.id, "No addresses to watch");
    return;
  }
  const chains = rule.chains ?? CHAIN_KEYS;
  const results = await Promise.allSettled(chains.map((c) => checkChain(rule, c, addresses)));
  const failed = results
    .map((r, i) => (r.status === "rejected" ? chains[i] : null))
    .filter(Boolean);
  markChecked(rule.id, failed.length ? `Failed to check: ${failed.join(", ")}` : null);
}

const g = globalThis as unknown as {
  __alertTimer?: NodeJS.Timeout;
  __alertRunning?: boolean;
};

export async function runAlertsOnce() {
  if (g.__alertRunning) return;
  g.__alertRunning = true;
  try {
    for (const rule of listRules().filter((r) => r.enabled)) {
      try {
        await checkRule(rule);
      } catch (err) {
        markChecked(rule.id, (err as Error).message);
      }
    }
  } finally {
    g.__alertRunning = false;
  }
}

export function startAlertPoller() {
  if (g.__alertTimer) return;
  const tick = () => void runAlertsOnce().catch((e) => console.error("[alerts]", e));
  g.__alertTimer = setInterval(tick, POLL_SECONDS * 1000);
  // Don't hold the process open (e.g. during builds).
  g.__alertTimer.unref();
  setTimeout(tick, 5000).unref();
  console.log(`[alerts] poller started, every ${POLL_SECONDS}s`);
}
