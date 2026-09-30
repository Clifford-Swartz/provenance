import type { ChainKey } from "@/lib/chains";
import { isLabeled, labelParts } from "@/lib/display";
import type { LabelMap } from "@/lib/types";
import type { RenderLink, RenderNode } from "../graph-model";
import type { Direction, Flow } from "./useFlowGraph";

/*
 * Turns the visible addresses and flows into the node and link objects the
 * graph library draws. The objects are cached here, outside React state, and
 * reused on every build: the library stores positions on them and only
 * restarts its layout when the set of objects changes.
 */

export interface LayoutInput {
  addresses: string[];
  flows: Flow[];
  labels: LabelMap;
  group: boolean;
  roots: Set<string>;
  expanded: Map<string, Direction>;
  loading: Set<string>;
}

const linkKey = (s: string, t: string) => `${s}>${t}`;

/** Stable pseudo-random angle for a node id, so layouts don't depend on Math.random. */
function angleFor(id: string) {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return ((h >>> 0) / 4294967296) * Math.PI * 2;
}

export class LayoutModel {
  private nodeCache = new Map<string, RenderNode>();
  private linkCache = new Map<string, RenderLink>();

  clear() {
    this.nodeCache.clear();
    this.linkCache.clear();
  }

  build(input: LayoutInput): { nodes: RenderNode[]; links: RenderLink[] } {
    const { labels } = input;
    const groupOf = (address: string) => {
      const entity = labels[address]?.entity;
      return input.group && entity ? `entity:${entity.slug}` : address;
    };

    const members = new Map<string, string[]>();
    for (const a of input.addresses) {
      const g = groupOf(a);
      if (!members.has(g)) members.set(g, []);
      members.get(g)!.push(a);
    }

    type Agg = { s: string; t: string; usd: number; count: number; tokens: string[]; chains: ChainKey[]; ids: string[] };
    const flows = new Map<string, Agg>();
    const volume = new Map<string, number>();
    for (const f of input.flows) {
      const s = groupOf(f.source);
      const t = groupOf(f.target);
      if (s === t) continue;
      volume.set(s, (volume.get(s) ?? 0) + f.usd);
      volume.set(t, (volume.get(t) ?? 0) + f.usd);
      const key = linkKey(s, t);
      let agg = flows.get(key);
      if (!agg) {
        agg = { s, t, usd: 0, count: 0, tokens: [], chains: [], ids: [] };
        flows.set(key, agg);
      }
      agg.usd += f.usd;
      agg.count += f.count;
      for (const tk of f.tokens) if (!agg.tokens.includes(tk)) agg.tokens.push(tk);
      for (const c of f.chains) if (!agg.chains.includes(c)) agg.chains.push(c);
      agg.ids.push(...f.transferIds);
    }

    const links: RenderLink[] = [];
    for (const [key, f] of flows) {
      // Reused objects keep the endpoints the library resolved; only stats change.
      const obj = this.linkCache.get(key) ?? ({ key, source: f.s, target: f.t } as RenderLink);
      Object.assign(obj, {
        usd: f.usd,
        count: f.count,
        tokens: f.tokens,
        chains: f.chains,
        transferIds: f.ids,
        curvature: flows.has(linkKey(f.t, f.s)) ? 0.22 : 0,
      });
      this.linkCache.set(key, obj);
      links.push(obj);
    }
    for (const key of [...this.linkCache.keys()]) if (!flows.has(key)) this.linkCache.delete(key);

    const nodes: RenderNode[] = [];
    const fresh: RenderNode[] = [];
    for (const [id, addrs] of members) {
      const first = addrs[0];
      const label = labels[first];
      const entity = label?.entity;
      const isGroup = id.startsWith("entity:");
      const parts = labelParts(label, first);
      const obj = this.nodeCache.get(id) ?? ({ id } as RenderNode);
      Object.assign(obj, {
        name: isGroup ? entity!.name : parts.primary,
        sub: isGroup ? `${addrs.length} address${addrs.length === 1 ? "" : "es"}` : parts.secondary,
        type: entity?.type ?? null,
        labeled: isLabeled(label),
        root: addrs.some((a) => input.roots.has(a)),
        expanded: addrs.every((a) => input.expanded.get(a) === "any"),
        loading: addrs.some((a) => input.loading.has(a)),
        members: addrs,
        volume: volume.get(id) ?? 0,
      });
      if (obj.x === undefined) {
        // A new entity group starts where its addresses were.
        const placed = addrs
          .map((a) => this.nodeCache.get(a))
          .filter((o): o is RenderNode => o?.x !== undefined);
        if (isGroup && placed.length) {
          obj.x = placed.reduce((s, o) => s + o.x!, 0) / placed.length;
          obj.y = placed.reduce((s, o) => s + (o.y ?? 0), 0) / placed.length;
        } else {
          fresh.push(obj);
        }
      }
      this.nodeCache.set(id, obj);
      nodes.push(obj);
    }

    // Fan new nodes out in a ring around the node they're connected to, so they
    // don't start stacked on each other and get flung apart.
    const byAnchor = new Map<RenderNode, RenderNode[]>();
    for (const obj of fresh) {
      const flow = [...flows.values()].find((f) => f.s === obj.id || f.t === obj.id);
      const anchor = flow ? this.nodeCache.get(flow.s === obj.id ? flow.t : flow.s) : undefined;
      if (anchor?.x === undefined) continue;
      if (!byAnchor.has(anchor)) byAnchor.set(anchor, []);
      byAnchor.get(anchor)!.push(obj);
    }
    for (const [anchor, ring] of byAnchor) {
      const start = angleFor(anchor.id + ring.length);
      const radius = 70 + ring.length * 4;
      ring.forEach((obj, i) => {
        const angle = start + (i / ring.length) * Math.PI * 2;
        obj.x = anchor.x! + Math.cos(angle) * radius;
        obj.y = (anchor.y ?? 0) + Math.sin(angle) * radius;
      });
    }

    return { nodes, links };
  }
}
