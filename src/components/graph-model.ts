import type { ChainKey } from "@/lib/chains";
import type { EntityType } from "@/lib/types";

// Kept apart from GraphCanvas so importing these doesn't pull the
// browser-only graph library into server rendering.

export interface RenderNode {
  id: string;
  name: string;
  sub: string | null;
  type: EntityType | null;
  labeled: boolean;
  root: boolean;
  expanded: boolean;
  loading: boolean;
  /** Underlying addresses (more than one when grouped by entity). */
  members: string[];
  volume: number;
  x?: number;
  y?: number;
  fx?: number;
  fy?: number;
}

export interface RenderLink {
  /** "<source id>><target id>" — stable across renders. */
  key: string;
  source: string | RenderNode;
  target: string | RenderNode;
  usd: number;
  count: number;
  tokens: string[];
  chains: ChainKey[];
  curvature: number;
  /** The transfers this line sums up. */
  transferIds: string[];
}

// The graph library moves nodes by mutating x/y on these objects, and holds a
// node still wherever fx/fy are set.

/** Fixes every settled node where it is. */
export function pinNodes(nodes: RenderNode[]) {
  for (const n of nodes) {
    if (n.fx === undefined && n.x !== undefined) {
      n.fx = n.x;
      n.fy = n.y;
    }
  }
}

/** Lets every node move again. */
export function unpinNodes(nodes: RenderNode[]) {
  for (const n of nodes) {
    n.fx = undefined;
    n.fy = undefined;
  }
}

/** The graph library replaces link endpoints with node objects after its first tick. */
export function idOf(end: string | RenderNode | number | undefined) {
  return typeof end === "object" && end !== null ? end.id : String(end);
}
