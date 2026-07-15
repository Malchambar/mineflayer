# 06 — Roadmap

> Part of the [Fleet Console concept](README.md) · prev: [05 Feasibility](05-feasibility.md)

```mermaid
flowchart TD
    v0["v0 — Read-only dashboard<br/>(one bot, watch perception live)"]
    v1["v1 — Command & control<br/>(dispatch from GUI, outcomes back)"]
    v2["v2 — Fleet<br/>(N bots, child processes, roster)"]
    v3["v3 — LLM decision seam<br/>(queue + approval)"]
    v0 -->|"gate: response-sink +<br/>operator-allowlist refactors land"| v1
    v1 -->|"gate: viewer spike decided;<br/>dispatcher stable"| v2
    v2 -->|"gate: M014 memory +<br/>capability catalog exist"| v3
```

All phases target the supported AgentCraft platform: **Paper/Minecraft
1.21.11 (protocol 774)**. 26.x bots may appear as flagged compatibility
experiments from v2 on, never as the demo path.

---

## v0 — Read-only dashboard

- **Goal:** watch HelperBot's perception update live in a browser while
  commanding it from in-game chat.
- **Scope:** in-process control plane hosting one bot (the e2e-harness wiring
  pattern); WS event stream (`status`, `chat.in/out`, `perception.snapshot`,
  `log`); one page: bot header + perception panel + event log. Server status
  chip via the existing ping.
- **Non-goals:** no commands from the GUI, no roster, no viewer, no queue.
- **Entry criteria:** none — everything needed exists today.
- **Exit demo:** walk Malchambar around HelperBot and watch
  `entities.players[0].distance` change in the browser in near-real-time.

## v1 — Command & control

- **Goal:** click `come here` in the browser; watch the outcome chip turn
  `success`.
- **Scope:** source-aware dispatcher extraction; **response sink** and
  **operator allowlist** refactors in minecraft-agent;
  `POST /bots/:id/commands` returning `commandId`, outcomes over WS; Console
  tab (full command catalog: exact buttons + parameterized prefix inputs +
  catalog-match free text); **prismarine-viewer spike** and keep-or-drop
  decision.
- **Non-goals:** no multiple bots, no fuzzy input.
- **Entry criteria:** the two agent-repo refactors are agreed (they touch
  AgentCraft's dispatch philosophy, so they deserve their own tiny design
  note there).
- **Exit demo:** the same command issued from in-game chat and from the GUI
  produces identical behavior and identical audit events, distinguished only
  by source tag.

## v2 — Fleet

- **Goal:** a roster of three bots on two servers, each restartable from the
  dashboard.
- **Scope:** child-process-per-bot supervision (event envelope unchanged —
  it was IPC-shaped from day one); roster CRUD + add-bot flow; per-server
  unique-username enforcement; viewer port allocation (if viewer survived
  v1); fleet overview screen; operator-initiated retry.
- **Non-goals:** **no bot-to-bot coordination** — that is a far-future
  AgentCraft roadmap item, and the console deliberately stays a supervisor
  of independent bots.
- **Entry criteria:** v1 dispatcher stable; a second test bot identity
  (e.g. `HelperBot2`) provisioned.
- **Exit demo:** kill one bot's process; its card goes red while the other
  bots' journeys continue unaffected; one click reconnects it.

## v3 — LLM decision seam

- **Goal:** type "go to the village"; approve the LLM's proposed bounded
  action before the bot moves.
- **Scope:** decision-request queue + state machine
  ([04](04-llm-integration.md)); approval UX; ambiguity-resolution trigger
  only; audit rail; safety rules enforced in the capability layer.
- **Non-goals:** no proactive goal decomposition; no auto-approval of
  anything; no LLM access to the Minecraft client, ever.
- **Entry criteria (blocked-on):** AgentCraft **M014 Persistent World
  Memory** complete (in progress — location memory has landed); a
  **capability catalog with arg schemas** (the first structured-arg
  capability, e.g. `navigate.to({x,y,z})`, is part of this gate); v1
  dispatcher + response sink in production shape.
- **Exit demo:** the ambiguous-command flow end-to-end, including a rejection
  (bot does nothing) and an expiry (bot does nothing) — the *no* paths are
  the demo as much as the *yes* path.

---

## Relationship to the AgentCraft roadmap

- **M014 (memory)** and the **capability catalog** are agent-repo milestones
  the console *consumes*, not work it introduces. v3's gate points at them.
- **Multi-agent coordination** remains where `docs/roadmap.md` put it (Agent
  Coordination phase, far future). v2 "fleet" here is strictly supervision —
  the distinction is stated in both repos' terms to prevent scope confusion.
- The two v1 refactors (response sink, operator allowlist) are the only
  changes this roadmap asks of the agent repo before v3.

## Open questions

1. Should v0 be built against the current milestone codebase immediately, or
   after M014 to avoid concurrent churn in the agent repo?
2. Is there appetite to fold the console phases into the AgentCraft milestone
   numbering (M0xx), or keep it a separately-versioned side project?
