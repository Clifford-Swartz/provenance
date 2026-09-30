export type ClaudeEvent = { type: "delta"; text: string } | { type: "tool"; label: string };

export interface McpServerConfig {
  type: "http";
  url: string;
  headers?: Record<string, string>;
}

export interface RunClaudeOptions {
  prompt: string;
  systemPrompt: string;
  model?: string;
  tools?: string[];
  mcpServers?: Record<string, McpServerConfig>;
  onEvent?: (event: ClaudeEvent) => void;
  signal?: AbortSignal;
  bin?: string;
}

export function resolveClaudeBin(configured?: string): string | null;
export function describeTool(name: string, input: unknown): string;
export function runClaude(opts: RunClaudeOptions): Promise<{ text: string; costUsd: number | null }>;
