# 02 — Architecture

> Part of the [Fleet Console concept](README.md) · prev: [01 Vision](01-vision.md) · next: [03 UI design](03-ui-design.md)

## 1. Topology

```mermaid
flowchart LR
    subgraph Browser
        UI[Dashboard SPA]
    end
    subgraph ControlPlane["Control plane (Node process)"]
        API[REST API]
        WS[WebSocket event bus]
        SUP[Bot supervisor]
        RING[(Per-bot event ring buffers)]
    end
    subgraph Runner1["Bot runner: HelperBot"]
        B1[mineflayer bot] --> N1[createNavigation]
        B1 --> P1[getPerception]
        B1 --> C1[commands map]
    end
    subgraph Runner2["Bot runner: HelperBot2"]
        B2[mineflayer bot]
    end
    V1["prismarine-viewer :3007"]:::opt
    MC[("Minecraft server<br/>localhost:25565")]

    UI -->|"REST: lifecycle + dispatch"| API
    WS -->|events| UI
    API --> SUP
    SUP --> RING --> WS
    SUP -->|"in-process v0/v1, IPC v2"| Runner1
    SUP -.-> Runner2
    B1 <-->|minecraft protocol| MC
    B2 <-.-> MC
    B1 -.->|world state| V1
    UI -.->|iframe| V1

    classDef opt stroke-dasharray: 5 5
```

Dashed pieces are optional/deferred: the second runner arrives at v2, the
viewer only if the v1 spike succeeds ([05 Feasibility](05-feasibility.md), R1).

## 2. Reuse, not reinvention

The control plane **imports AgentCraft's modules and wires them exactly as
`index.js` and the e2e harness already do**:

```text
createBot(config)
  → bot.loadPlugin(pathfinder)
  → createNavigation(bot)
  → createMemory()
  → createCommands(bot, navigation, getPerception, memory)
  → registerChatHandler(bot, commands)
```

`test-harness/e2e-agent.js` in this repo is the existence proof: it imports
`createNavigation`, `createCommands`, `getPerception`, and
`registerChatHandler` from the agent repo, drives a real bot through a real
Paper server, and asserts on outcomes. The console is that same pattern
running persistently with an HTTP surface. **Nothing about bot behavior is
reimplemented.**

## 3. Bot supervision model

The key structural decision. Two options:

| | In-process (one Node process hosts N bots) | Child process per bot |
|---|---|---|
| Complexity | Low — direct function calls | Medium — IPC protocol + lifecycle mgmt |
| Crash isolation | None: one hard protocol error can take down the fleet | Full: a bot crash is a card turning red |
| Per-bot env/version | Fine (version is per-`createBot`) | Fine, plus clean env separation |
| Restart semantics | Fragile (module state) | `kill` + respawn, trivially clean |
| Viewer ports | Shared process serves all | One port per runner, natural fit |
| Event transport | EventEmitter | `process.send` / socket |

**Recommendation: in-process for v0/v1 (one bot — fastest path to value),
child-process-per-bot from v2 (fleet).** The 26.x protocol work in this fork
is direct evidence that hard crashes inside minecraft-protocol happen; a fleet
must not share that fate across bots.

To make the v2 migration mechanical, the **event envelope is IPC-shaped from
day one**: plain JSON, no live object references:

```json
{ "ts": 1767662696000, "botId": "helperbot", "seq": 4182,
  "type": "command.outcome", "payload": { "commandId": "c-291", "command": "come here", "outcome": "success", "elapsedMs": 7800 } }
```

Event types: `status`, `chat.in`, `chat.out`, `command.dispatched`,
`command.outcome`, `perception.snapshot`, `viewer.state`, `log`.

## 4. API split: REST for lifecycle, WebSocket for telemetry

- **REST** — request/response with a definite answer now:
  - `GET /bots` roster; `POST /bots` add; `DELETE /bots/:id` remove
  - `POST /bots/:id/session` connect; `DELETE /bots/:id/session` disconnect
  - `POST /bots/:id/commands` `{command: "come here"}` → `202 {commandId}`
  - `GET /server/status` — the roster's server chip, reusing the status-ping
    pattern `index.js` already has (MOTD, version, protocol, players).
- **WebSocket** — one stream, envelope events, client-side `botId` filter.
  A newly opened dashboard back-fills from the per-bot **ring buffer**
  (bounded, e.g. last 500 events) so refresh doesn't blank the log.

**Command dispatch is REST-in, outcome-over-WS.** `POST` returns a
`commandId` immediately; the terminal outcome arrives later as a
`command.outcome` event. This mirrors the bounded-lifecycle design
`createNavigation` already has — every journey terminates in exactly one of
the real outcome strings:

`success · no_target · no_path · stuck · timeout · readiness_failed · cancelled · lost_target · error`

(from `capabilities/navigation.js` `OUTCOMES`; journeys are bounded by
`JOURNEY_TIMEOUT_MS = 30s`).

## 5. Command flow — chat and GUI share one seam

```mermaid
sequenceDiagram
    participant M as Malchambar (in-game chat)
    participant G as Dashboard
    participant D as Dispatcher (source-aware)
    participant CM as commands map
    participant NAV as navigation
    participant WS as WS event bus

    G->>D: POST /bots/helperbot/commands {command:"come here"}  [source: gui:session-1]
    M-->>D: chat "come here"  [source: chat:Malchambar]
    D->>CM: commands["come here"]()
    CM->>NAV: navigateToPlayer(...)
    NAV-->>D: outcome: success (7.8s)
    D->>WS: command.outcome event
    WS-->>G: chip turns green
    Note over M: chat replies still reach the player via bot.chat
```

The dispatcher extraction is already half-done in the agent repo:
`handlers/chat.js` exports `dispatchCommand(commands, message)`, which routes
exact matches (`commands.exact`) and prefix-parameterized routes
(`commands.parameterized` — `remember <name>`, `where is <name>`,
`forget <name>`) and **returns whether anything matched**. What remains is
making it source-aware (`chat:<player>`, `gui:<session>`, later
`llm:<proposalId>`) and auditing every dispatch to the event stream. The
`false` return on an unmatched input — a silent ignore today — is precisely
where v3's ambiguity-resolution hook lands ([04](04-llm-integration.md)).
The `Malchambar` gate stays in the chat handler, generalized to an operator
allowlist (below).

### Two required AgentCraft refactors (named honestly)

The console needs two small changes **in the minecraft-agent repo** — this
concept is not implementable without them:

1. **Response sink.** Commands currently reply *only* via `bot.chat(...)`
   (`hello` literally says "Hello, Malchambar!"). The GUI needs those replies
   too. Proposal: commands emit responses to a sink that fans out to in-game
   chat **and** the event stream (`chat.out`). Small mechanical refactor of
   `commands/index.js` + the command factories.
2. **Operator allowlist.** The hardcoded `'Malchambar'` in `handlers/chat.js`
   becomes a configured operator list; a GUI session is simply another
   operator principal. ~5 lines, but philosophically load-bearing: *who may
   command the bot* becomes explicit configuration.

## 6. Bot session state model

Aligned with the connection flow that already exists in
`minecraft-agent/index.js` + `lib/connection-log.js` (pre-connect status ping,
spawn summary, classified connection errors):

```mermaid
stateDiagram-v2
    [*] --> configured
    configured --> pinging: session start
    pinging --> connecting: server responds
    pinging --> ended: ECONNREFUSED (concise error)
    connecting --> spawned: spawn event
    connecting --> ended: kicked / version unsupported
    spawned --> ready: navigation.configure()
    ready --> executing: command dispatched
    executing --> ready: outcome (any of the 9)
    ready --> disconnected: end event
    executing --> disconnected: end event
    disconnected --> pinging: retry (operator-initiated)
    disconnected --> ended: give up
    ended --> [*]
```

Retry is **operator-initiated** (a button), not automatic — the agent
deliberately has no reconnect loop today and the console should not invent one
silently.

## 7. Per-bot viewer embed

prismarine-viewer serves a per-bot HTTP port (the fork's `examples/viewer/`
pattern, default 3007); the dashboard embeds it in an `<iframe>`; the
supervisor allocates ports (3007+n) and starts viewers on demand (they cost
real CPU). **Risk-flagged:** the viewer is not installed in either repo and
its supported-version ceiling very likely excludes 26.x and possibly recent
1.21.x. Treat as: placeholder box in v0 → spike in v1 → keep-or-drop decision.
Fallback that can't fail: a 2D top-down canvas drawn from
`perception.blocks`/`entities` data the console already streams.

## 8. Technology notes (deliberately thin)

Plain Node + `ws` + any minimal static file serving is sufficient; no
framework is required by the design. The dashboard can be a single static
page with vanilla JS talking to REST/WS. Framework choice (if any) is an
implementation decision, not an architecture one — flagged as an open
question.

## Open questions

1. JavaScript (matching AgentCraft's standard style) or TypeScript for the
   control plane?
2. Does the control plane own periodic server-status pinging for the roster
   chip, or only ping on demand?
3. Roster persistence: a `fleet.json` config file, or in-memory only for
   v0–v1?
4. Dashboard build: zero-build vanilla JS forever, or adopt a framework at v2
   when the roster UI grows?
5. Should `POST /bots/:id/commands` accept only catalog strings (strict), or
   also free text that errors with "unknown command" (friendlier, and the
   natural place the v3 LLM hook lands)?
