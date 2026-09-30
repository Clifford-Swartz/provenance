import { isChainKey, type ChainKey } from "../chains";
import { getDb } from "../db";
import type { AlertDirection, AlertEvent, AlertRule, LabelMap, Transfer } from "../types";

interface RuleRow {
  id: number;
  name: string;
  target_type: "address" | "entity";
  target: string;
  chains: string | null;
  direction: AlertDirection;
  min_usd: number;
  token: string | null;
  webhook_url: string | null;
  enabled: number;
  created_at: number;
  last_checked_at: number | null;
  last_error: string | null;
}

function rowToRule(r: RuleRow): AlertRule {
  const chains = r.chains ? (JSON.parse(r.chains) as string[]).filter(isChainKey) : null;
  return {
    id: r.id,
    name: r.name,
    targetType: r.target_type,
    target: r.target,
    chains: chains?.length ? chains : null,
    direction: r.direction,
    minUsd: r.min_usd,
    token: r.token,
    webhookUrl: r.webhook_url,
    enabled: !!r.enabled,
    createdAt: r.created_at,
    lastCheckedAt: r.last_checked_at,
    lastError: r.last_error,
  };
}

export function listRules(): AlertRule[] {
  return (getDb().prepare(`SELECT * FROM alert_rules ORDER BY created_at DESC`).all() as RuleRow[]).map(
    rowToRule,
  );
}

export function getRule(id: number): AlertRule | null {
  const row = getDb().prepare(`SELECT * FROM alert_rules WHERE id = ?`).get(id) as RuleRow | undefined;
  return row ? rowToRule(row) : null;
}

export interface RuleInput {
  name: string;
  targetType: "address" | "entity";
  target: string;
  chains: ChainKey[] | null;
  direction: AlertDirection;
  minUsd: number;
  token: string | null;
  webhookUrl: string | null;
  enabled: boolean;
}

export function createRule(input: RuleInput): AlertRule {
  const info = getDb()
    .prepare(
      `INSERT INTO alert_rules (name, target_type, target, chains, direction, min_usd, token, webhook_url, enabled, created_at)
       VALUES (@name, @targetType, @target, @chains, @direction, @minUsd, @token, @webhookUrl, @enabled, @now)`,
    )
    .run({
      ...input,
      target: input.targetType === "address" ? input.target.toLowerCase() : input.target,
      chains: input.chains ? JSON.stringify(input.chains) : null,
      enabled: input.enabled ? 1 : 0,
      now: Date.now(),
    });
  return getRule(Number(info.lastInsertRowid))!;
}

export function updateRule(id: number, input: Partial<RuleInput>): AlertRule | null {
  const current = getRule(id);
  if (!current) return null;
  const merged = { ...current, ...input };
  getDb()
    .prepare(
      `UPDATE alert_rules SET name = @name, chains = @chains, direction = @direction, min_usd = @minUsd,
         token = @token, webhook_url = @webhookUrl, enabled = @enabled WHERE id = @id`,
    )
    .run({
      id,
      name: merged.name,
      chains: merged.chains ? JSON.stringify(merged.chains) : null,
      direction: merged.direction,
      minUsd: merged.minUsd,
      token: merged.token,
      webhookUrl: merged.webhookUrl,
      enabled: merged.enabled ? 1 : 0,
    });
  return getRule(id);
}

export function deleteRule(id: number) {
  getDb().prepare(`DELETE FROM alert_rules WHERE id = ?`).run(id);
}

export function markChecked(id: number, error: string | null) {
  getDb()
    .prepare(`UPDATE alert_rules SET last_checked_at = ?, last_error = ? WHERE id = ?`)
    .run(Date.now(), error, id);
}

export function getCursor(ruleId: number, chain: ChainKey): number | null {
  const row = getDb()
    .prepare(`SELECT last_ts FROM alert_cursors WHERE rule_id = ? AND chain = ?`)
    .get(ruleId, chain) as { last_ts: number } | undefined;
  return row?.last_ts ?? null;
}

export function setCursor(ruleId: number, chain: ChainKey, ts: number) {
  getDb()
    .prepare(
      `INSERT INTO alert_cursors (rule_id, chain, last_ts) VALUES (?, ?, ?)
       ON CONFLICT(rule_id, chain) DO UPDATE SET last_ts = MAX(last_ts, excluded.last_ts)`,
    )
    .run(ruleId, chain, ts);
}

/** Returns true when the event is new (not a duplicate). */
export function insertEvent(ruleId: number, transfer: Transfer, labels: LabelMap): boolean {
  const info = getDb()
    .prepare(
      `INSERT OR IGNORE INTO alert_events (rule_id, transfer_id, ts, usd, payload, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(
      ruleId,
      transfer.id,
      transfer.timestamp,
      transfer.usd,
      JSON.stringify({ transfer, labels }),
      Date.now(),
    );
  return info.changes > 0;
}

interface EventRow {
  id: number;
  rule_id: number;
  rule_name: string;
  payload: string;
  read: number;
  created_at: number;
}

export function listEvents(opts: { limit?: number; ruleId?: number; unreadOnly?: boolean } = {}) {
  const where: string[] = [];
  const args: unknown[] = [];
  if (opts.ruleId) {
    where.push(`e.rule_id = ?`);
    args.push(opts.ruleId);
  }
  if (opts.unreadOnly) where.push(`e.read = 0`);
  const rows = getDb()
    .prepare(
      `SELECT e.id, e.rule_id, r.name AS rule_name, e.payload, e.read, e.created_at
       FROM alert_events e JOIN alert_rules r ON r.id = e.rule_id
       ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
       ORDER BY e.ts DESC, e.id DESC LIMIT ?`,
    )
    .all(...args, opts.limit ?? 100) as EventRow[];
  return rows.map((r): AlertEvent => {
    const { transfer, labels } = JSON.parse(r.payload) as { transfer: Transfer; labels: LabelMap };
    return {
      id: r.id,
      ruleId: r.rule_id,
      ruleName: r.rule_name,
      transfer,
      labels,
      read: !!r.read,
      createdAt: r.created_at,
    };
  });
}

export function unreadCount(): number {
  return (
    getDb().prepare(`SELECT COUNT(*) AS n FROM alert_events WHERE read = 0`).get() as { n: number }
  ).n;
}

export function markAllRead() {
  getDb().prepare(`UPDATE alert_events SET read = 1 WHERE read = 0`).run();
}
