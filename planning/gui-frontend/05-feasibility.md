# 05 — Feasibility & Effort

> Part of the [Fleet Console concept](README.md) · prev: [04 LLM integration](04-llm-integration.md) · next: [06 Roadmap](06-roadmap.md)

## 1. Exists vs must-build

Effort tiers: **S** = an evening · **M** = a weekend · **L** = a week+ ·
**XL** = open-ended research.

| Piece | Exists today? | Gap | Tier |
|---|---|---|---|
| Bot runtime (connect, spawn, capabilities) | ✅ `minecraft-agent/index.js` + capabilities, validated on 1.21.11 | none | — |
| Bounded navigation lifecycle w/ outcomes | ✅ `capabilities/navigation.js` (9 outcome strings, 30s budget) | none | — |
| Command dispatch | ✅ `dispatchCommand` already extracted (`handlers/chat.js`): exact map + parameterized prefixes, returns matched/unmatched | add source-awareness + audit | S |
| Command responses reachable outside chat | ❌ replies via `bot.chat()` only | **response sink refactor** (agent repo) | S–M |
| Operator identity | ❌ `'Malchambar'` hardcoded | allowlist config (agent repo) | S |
| Structured perception | ✅ `getPerception()` schema v1 | none — pure pull function, trivially streamable | — |
| Connection status/ping/error reporting | ✅ `lib/connection-log.js` | reuse for roster chip + session states | S |
| Driving bots programmatically | ✅ proven by `test-harness/e2e-agent.js` | none | — |
| Control plane (REST + WS + supervisor) | ❌ | build; plain Node + `ws` suffices | M |
| Dashboard UI (roster, detail, panels) | ❌ | build; static page + vanilla JS viable for v0/v1 | M |
| Per-bot event envelope + ring buffer | ❌ | build; deliberately trivial JSON design | S |
| 3D world viewer | ⚠️ prismarine-viewer exists in ecosystem (fork's `examples/viewer/`), **not installed** | spike; version ceiling likely below 1.21.11/26.x | M spike, unknown after |
| Multi-process supervision (v2) | ❌ | child process per bot, IPC, port allocation, roster persistence | L |
| LLM decision queue scaffolding (v3) | ❌ | ordinary engineering once v1 exists | M |
| LLM planner quality (v3) | ❌ | research; blocked on M014 + capability catalog | XL |
| Persistent memory (M014) | 🔄 landing now in AgentCraft (`capabilities/memory.js`, persistent named locations) | finish per agent roadmap | (agent repo) |

## 2. Per-phase verdicts

- **v0 read-only dashboard — Easy (S–M total).** Every hard part already
  exists; v0 is a wrapper: wire the e2e-harness pattern to a WS stream and
  one HTML page. Highest-confidence phase, and it delivers the single most
  valuable artifact — *seeing perception rendered live*.
- **v1 command & control — Easy-Moderate (M).** Dispatch itself is trivial
  (call the map). The honest cost is in the agent repo: response sink +
  operator allowlist + outcome plumbing to events. Includes the viewer spike.
- **v2 fleet — Moderate (L).** Process supervision, IPC, port allocation,
  roster persistence, N offline-mode logins (server allows distinct
  usernames; same-name collisions kick — the console should enforce unique
  usernames per server). UI grows real state management here.
- **v3 LLM seam — split verdict.** Queue + approval UX + audit: **M**,
  ordinary engineering on top of v1's dispatcher. Planner *quality*: **XL**,
  research-shaped, and gated on M014 + capability catalog — both of which are
  AgentCraft roadmap items independent of this GUI.

## 3. Risk register

| # | Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|---|
| R1 | prismarine-viewer incompatible with 1.21.11/26.x | High | Viewer tab dies | Spike early in v1; fallback = 2D top-down canvas from perception data (always feasible — the data is already streamed); worst case: drop the tab |
| R2 | 26.x protocol churn destabilizes compat-test bots | Medium (26.x explicitly unsupported for AgentCraft) | Red roster cards | Fleet targets 1.21.11; 26.x bots are flagged experiments; child-process isolation (v2) contains crashes |
| R3 | Event volume overwhelms naive WS fanout | Low | Laggy UI | Throttled perception snapshots (1–2 s), bounded ring buffer, per-`botId` filtering |
| R4 | Scope creep: fleet features ballooning before one bot works end-to-end | Medium | Stalled project | Phase gates in [06](06-roadmap.md); v0/v1 are deliberately single-bot |
| R5 | Skipping the response-sink refactor | Medium | GUI shows commands as fire-and-forget with no replies — misleading operators | Named as a v1 entry criterion, not an optional nicety |
| R6 | LLM phase attempted before M014/catalog exist | Low (docs are explicit) | Violates deterministic-first philosophy | Blocked-on markers in 04/06; queue scaffolding can be built and left empty |

## 4. Verdict

**Feasible, and cheap through v2 — precisely because AgentCraft was built
deterministic-first with clean seams.** The commands map, bounded navigation
outcomes, structured perception, and the proven wrap-don't-fork pattern from
the e2e harness mean the console is mostly *plumbing plus rendering*, not new
bot engineering. The two prerequisite refactors in the agent repo are small
and improve the agent regardless of the GUI. The genuinely expensive part —
LLM planner quality — is expensive on the AgentCraft roadmap already; the
console only adds the (cheap) queue and approval surface for it.

## Open questions

1. Is a v1 viewer spike worth a weekend, or should the 2D perception canvas
   be the plan of record from the start?
2. Does v2's fleet need roster persistence (`fleet.json`), or is
   reconfigure-on-start acceptable for a dev tool?
3. Are there other consumers for the event envelope (e.g. recording sessions
   to disk for milestone videos) worth designing in now?
