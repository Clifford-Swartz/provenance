<div align="center">

# Provenance

**On-chain intelligence for EVM chains: who's behind an address, where the money went, and an AI analyst that investigates for you.**

No API keys. It runs on free public block explorers and your own Claude subscription.

![Next.js](https://img.shields.io/badge/Next.js-16-000?logo=nextdotjs)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6?logo=typescript&logoColor=white)
![Chains](https://img.shields.io/badge/chains-7%20EVM-8a92b2)
![API keys](https://img.shields.io/badge/API%20keys-none-2ecc8f)
![AI](https://img.shields.io/badge/AI-Claude%20Code%20CLI-d97757)

<img src="docs/demo-graph.gif" alt="The AI analyst tracing the Bybit exploiter's funds on the fund-flow graph" width="100%">

<sub>Asked where the Bybit exploiter sent the stolen funds, the AI drives the graph itself — tracing two hops,
focusing the biggest destination, highlighting the flow — while it writes up the evidence. (2× speed)</sub>

</div>

## Features

- **Address profiles.** Shows portfolio value across 7 chains, holdings, top counterparties, and a transfer history merged across every chain in true time order.
- **Entity attribution.** Addresses are tied to owners like Binance, Wintermute or Lazarus Group. Labels come from a curated list, Blockscout's public labels (including OLI) and your own. New entities are discovered as you browse.
- **Fund-flow visualizer.** A force-directed graph of who paid whom:
  - Click a line to see the individual transfers behind it.
  - Filter by token or time window instantly.
  - Group addresses into entities.
  - **Follow the money** for several hops. Tracing stops at exchanges, DeFi, bridges and mixers.
- **Live whale feed.** Shows large stablecoin, WETH/WBTC and native-coin transfers across chains, with net flow per entity.
- **Alerts.** Watch an address or entity for transfers over a threshold. Alerts are checked in the background and delivered in-app, as desktop notifications, or to a Discord/Slack webhook.
- **AI analyst.** Ask questions on any address or entity, on the Ask page, or in the visualizer, where Claude drives the graph for you. [How it works ↓](#the-ai-analyst)

<table>
  <tr>
    <td width="50%"><img src="docs/feed.png" alt="Live feed of large transfers with entity net flows"></td>
    <td width="50%"><img src="docs/entity.png" alt="Binance entity page with portfolio and labeled transfers"></td>
  </tr>
  <tr>
    <td align="center"><sub>Live feed: labeled whale transfers and entity net flow</sub></td>
    <td align="center"><sub>Entity page: Binance's main wallets, portfolio and labeled transfers</sub></td>
  </tr>
</table>

Supported chains: Ethereum, Base, Arbitrum, Optimism, Polygon, zkSync Era, Unichain.

## Quick start

Requires Node.js 20+.

```bash
git clone https://github.com/Clifford-Swartz/provenance.git
cd provenance
npm install
npm run dev
```

Open http://localhost:3000. Everything works without configuration. Optional settings are in [`.env.example`](.env.example).

The AI features need [Claude Code](https://claude.com/claude-code) installed and logged in on the same machine. The copy bundled with the VS Code extension counts. [Hosting elsewhere?](#hosted-app-claude-on-your-desktop)

## The AI analyst

<img src="docs/demo-analyst.gif" alt="The AI analyst answering 'who controls this address?' on Vitalik's address page" width="100%">

<sub>"Who controls this address, and is anything unusual going on?" on vitalik.eth. The analyst checks the profile, transfers and
counterparties, then explains that most of the "portfolio" is unsolicited airdrops. (2× speed)</sub>

### How it works (the Claude Code CLI trick)

The AI runs on your **Claude subscription**, not a paid API key. The server drives the Claude Code CLI headlessly:

```
claude -p --output-format stream-json --include-partial-messages ...
```

It then streams the text and tool calls to the browser as they happen.

Claude reads the app's data through an **MCP server that the app itself serves** at `/api/mcp`:

| Tools | What they do |
| --- | --- |
| `address_profile`, `address_transfers`, `counterparties` | Balances, recent flows and top counterparties for an address |
| `entity`, `entity_transfers`, `list_entities`, `labels`, `search` | Who owns what |
| `whale_feed` | Recent large transfers across chains |
| `graph_show`, `graph_trace`, `graph_expand`, `graph_focus`, `graph_highlight`, `graph_filter` | Drive the visualizer the user is looking at. Only offered when the question comes from the graph. |

Graph tool calls are routed back to the right browser tab through the chat's event stream. `graph_trace` also runs the same
trace on the server, so Claude's written answer is grounded in the same data drawn on screen.

**Safety.** On-chain text such as token names, ENS names and public labels is attacker-controlled. So Claude gets only the
read-only tools above, plus WebSearch and WebFetch. It gets **no** shell, file or edit tools, and your own Claude Code
settings, hooks and MCP servers are not loaded.

### Hosted app, Claude on your desktop

If the app runs somewhere without Claude Code (for example a server), use the bridge:

1. On the server, set `AI_BRIDGE_TOKEN` to a long random secret.
2. On a machine with Claude Code, copy `.env.bridge.example` to `.env.bridge` and fill in `SITE_URL` and the token.
3. Run `npm run bridge`.

The bridge holds a connection open to the app, runs each question with your local `claude`, and streams the answer back.
`AI_MODE=auto` (the default) uses local Claude when it's installed and waits for a bridge otherwise.

> **Heads up:** anyone who can reach the app can spend your Claude usage. Put a hosted instance behind a login.

## How it works

```
src/
  app/                  pages and API routes (Next.js App Router)
  components/
    visualizer/         graph state, filters, tracing, inspectors
    ai/                 chat UI (streaming, Markdown, graph bridge)
  lib/
    blockscout.ts       Blockscout client, normalised Transfer / Holding
    labels.ts, seed.ts  attribution: curated + public + your labels
    services/           transfer paging, profiles, flows & traces, whale feed
    alerts/             alert rules and the background poller
    ai/
      claude-cli.mjs    spawns `claude -p` and parses its stream (shared with the bridge)
      tools.ts          the MCP tools, including graph_* actions
      engine.ts         local vs bridge mode
      runs.ts           live runs: streaming, stop, resume, graph events
scripts/ai-bridge.mjs   `npm run bridge`
```

Implementation notes:

- **Data.** On-chain data comes from [Blockscout](https://www.blockscout.com/)'s keyless REST API. Labels come from Blockscout's metadata service. Everything you create (labels, entities, alerts, chats) lives in SQLite at `data/provenance.db`.
- **Transfer history** is paged per address *per chain* and merged, so lists are always in true time order. Busy chains don't hide quieter ones.
- **Very busy wallets** (big exchange hot wallets) are too slow for Blockscout's combined filter. They fall back to per-address endpoints automatically, and the app remembers which wallets need it.
- **Graph lines** are built in the browser from individual transfers. That's why filters are instant and every line can list the transfers behind it.

## Limitations

- **Recent history only.** Each address loads its latest 50–200 transfers per chain, depending on the History setting. Each address shows how far back its history reaches.
- **Today's prices.** USD values use current prices, not the price at the time of the transfer.
- **Heuristic labels.** Public labels and entity matching are heuristics. You can override any label yourself.
- **Shared rate limits.** Public explorers are rate-limited, so first loads of big entities take a few seconds.
