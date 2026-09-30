/*
 * Actions the AI analyst can take on the visualizer the user is looking at.
 * Claude calls graph_* MCP tools; the server forwards each call to the
 * browser through the chat's event stream, and the visualizer applies it.
 */

export type GraphAction =
  | { kind: "show"; addresses: string[] }
  | { kind: "expand"; address: string; direction: "any" | "in" | "out" }
  | {
      kind: "trace";
      address: string;
      direction: "in" | "out";
      hops: number;
      minUsd: number;
      branches: number;
      pages: number;
    }
  | { kind: "focus"; address: string }
  | { kind: "highlight"; from: string; to: string }
  | { kind: "filter"; tokens: string[] | null; days: number | null }
  | { kind: "clear" };

/** What the visualizer shows when the user asks a question, so Claude knows the starting point. */
export interface GraphContext {
  roots: string[];
  /** Addresses on screen (capped), most relevant first. */
  visible: string[];
  nodeCount: number;
  selected: string | null;
  tokens: string[] | null;
  days: number | null;
}
