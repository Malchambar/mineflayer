# 03 — UI Design

> Part of the [Fleet Console concept](README.md) · prev: [02 Architecture](02-architecture.md) · next: [04 LLM integration](04-llm-integration.md)

Static mockups of everything described here are in [`mockups/`](mockups/) —
open them in a browser; they are non-functional HTML.

## 1. Information hierarchy

```text
Fleet (roster)  →  Bot (detail)  →  Panel (perception | console | viewer | events)
```

- The **fleet overview** is the home screen. Everything starts from the
  roster.
- The **decision queue** ([04](04-llm-integration.md)) is fleet-level: one
  queue for all bots, surfaced everywhere as a badge.
- No global settings screen in the concept; per-bot config lives on the bot
  card / add-bot flow.

## 2. Screen inventory

### Fleet overview — [`mockups/01-fleet-overview.html`](mockups/01-fleet-overview.html)

- **Top bar:** app name; server status chip (MOTD, version, protocol,
  players — the exact fields the existing status ping returns); decision-queue
  badge with pending count.
- **Roster:** one card per bot showing name, target server, Minecraft
  version, session state (colored), position, health/food, and the last
  event. The three cards in the mockup deliberately show the three
  interesting states:
  - `ready` (green) — idle, position + vitals live;
  - `executing` (blue) — `come here` in progress with elapsed / 30s budget
    (the real `JOURNEY_TIMEOUT_MS`);
  - `disconnected` (red) — concise error text in the style of
    `lib/connection-log.js` ("connection refused — no server listening").
- **Add bot** ghost card → name, host:port, version (default: auto), operator
  allowlist.
- **Footer:** fleet event ticker — the last few envelope events across all
  bots.

### Bot detail — [`mockups/02-bot-detail.html`](mockups/02-bot-detail.html)

Header: identity + session state + connection summary — the same fields the
terminal spawn summary prints today (target, remote, version, protocol,
brand, MOTD), plus live position and vitals.

Four tabs:

1. **Perception** — the star of the screen: a human-readable rendering of the
   real `getPerception()` schema v1. Left column: Self (position/health/food),
   Players with distances, Mobs with summary counts, Block features by
   category (trees/ores/water/lava/village/workstations/storage — each with
   count and nearest), terrain flag chips (`hasWater`, `hasTrees`, ...).
   Right column: the raw JSON snapshot in a collapsible `<pre>`, because the
   structured world model *is* the future LLM input and seeing it verbatim
   matters.
2. **Console** — the real command catalog as buttons: the twelve exact
   commands (`hello`, `where are you`, `come here`, `follow me`, `scan`,
   `what do you see`, `look at me`, `stop`, `remember`, `where is`,
   `list memories`, `forget`) plus the three parameterized prefixes
   (`remember <name>`, `where is <name>`, `forget <name>`) rendered as
   button-with-input; a free-text field that accepts **catalog matches
   only** with helper text noting that fuzzy input is deliberately a v3 LLM
   feature; a scrollback showing dispatches, outcomes, and chat traffic with
   source tags (`gui:session-1`, `chat:Malchambar`).
3. **Viewer** — 16:9 placeholder box for the prismarine-viewer iframe,
   labeled with its risk status (pending v1 spike; see
   [05 Feasibility](05-feasibility.md) R1).
4. **Events** — the raw envelope stream, filter pills per event type.

### Decision queue — [`mockups/03-decision-queue.html`](mockups/03-decision-queue.html)

Layout only here; semantics in [04 LLM integration](04-llm-integration.md).
Proposal cards (what / why / context / confidence / expiry countdown) with
Approve / Reject / Edit-args actions; an audit rail of past decisions; a
safety-boundaries panel restating the three rules from doc 04.

## 3. Interaction flows

**Dispatch a command and watch its outcome**
1. Operator opens bot detail → Console tab, clicks `come here`.
2. UI POSTs the command, gets `commandId`, appends a `dispatched` line.
3. Navigation events stream in (`command.dispatched` → pathfinder progress
   via `log` events).
4. Terminal `command.outcome` event arrives → outcome chip renders
   (`success` green / `stuck` `timeout` `no_path` amber / `error` red /
   `cancelled` gray / `lost_target` `no_target` `readiness_failed` gray-amber).
5. The same journey is visible in-game: chat replies still go to the player.

**Add a bot to the roster**
1. Fleet overview → Add bot card → name/host/port/version.
2. Card appears `configured`; operator hits Connect.
3. Card walks the session state machine (`pinging → connecting → spawned →
   ready`), live.

**Approve an LLM proposal** (v3, forward reference)
1. Badge shows pending count; operator opens the queue.
2. Card shows proposal + rationale + perception context + confidence +
   countdown.
3. Approve → dispatches through the same dispatcher with source
   `llm:<proposalId>`; Reject → audited, nothing executes; ignore → expires,
   nothing executes.

## 4. Design language

- Dark console aesthetic (the mockups' `shared.css`): near-black background,
  high-contrast panels, monospace for coordinates, events, and JSON.
- Color is semantic and matches the outcome vocabulary the navigation layer
  actually emits: green `success`; amber `stuck`/`timeout`/`no_path`; red
  `error` and connection failures; gray `cancelled` and neutral states; blue
  `executing`.
- Timestamps in `HH:MM:SS`, mirroring the agent's existing log style.
- Every screen keeps the "which server am I on" answer one glance away — the
  MOTD is the disambiguator for multiple local test servers (documented in
  `minecraft-agent/README.md`).

## Open questions

1. Single-page app with client-side routing, or three plain pages? (Mockups
   are three pages linked together; either works.)
2. Perception refresh: live throttled push (1–2 s) always, or on-demand with
   a refresh button to keep bot CPU cost at zero when nobody is watching?
3. Should the Console tab include a raw "chat as bot" input (GUI can make the
   bot say arbitrary text), or is that out of scope for v1?
4. Event retention in the UI: cap the visible log at the ring-buffer size, or
   allow export?
