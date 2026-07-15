# Fleet Console — GUI Front-End Concept for Mineflayer Bots

**Status: concept & feasibility study, not a spec.** Nothing here is
committed-to; this deliverable exists to be discussed (with Martin's planning
chatbot and otherwise) before any build decision. Produced 2026-07-14.
"Fleet Console" is a placeholder codename.

## What this is

A design study for a **local web dashboard** that starts, watches, and
commands N AgentCraft bots (the mineflayer-based agent in
`~/dev/minecraft-agent`), with a first-class seam for a **future LLM** that
resolves ambiguity and proposes actions under human approval. No working code
is included or implied by this directory.

## Reading order

| Doc | One line |
|---|---|
| [01-vision.md](01-vision.md) | Why a GUI, the fleet-first principle, inherited philosophy, non-goals |
| [02-architecture.md](02-architecture.md) | Control plane, supervision model, REST/WS split, event envelope, the shared dispatch seam, two required agent-repo refactors |
| [03-ui-design.md](03-ui-design.md) | Screens, information hierarchy, interaction flows, design language |
| [04-llm-integration.md](04-llm-integration.md) | The decision queue: how the LLM plugs in, safety boundaries, approval UX |
| [05-feasibility.md](05-feasibility.md) | Exists-vs-build matrix, effort tiers, risk register, verdict |
| [06-roadmap.md](06-roadmap.md) | v0 read-only → v1 command & control → v2 fleet → v3 LLM seam |

## Mockups

Static, non-functional HTML — open directly in a browser:

```bash
open planning/gui-frontend/mockups/01-fleet-overview.html
```

- [`01-fleet-overview.html`](mockups/01-fleet-overview.html) — the roster
- [`02-bot-detail.html`](mockups/02-bot-detail.html) — perception / console / viewer / events (tabs switch; nothing else works)
- [`03-decision-queue.html`](mockups/03-decision-queue.html) — the v3 LLM approval queue (furthest-future screen)

All data in the mockups is fake but **shaped real**: the actual command
catalog, `getPerception` schema v1 fields, navigation outcome strings, and
connection-status fields from the agent codebase.

## Relationship to the AgentCraft repo

This study lives in the mineflayer fork (planning material only); the runtime
it wraps lives in `~/dev/minecraft-agent`. These docs **cross-reference,
never duplicate**, that repo's documentation:

| Topic | Canonical source (in minecraft-agent) |
|---|---|
| Philosophy / deterministic-first | `docs/philosophy.md`, `docs/concepts/why-deterministic-before-llm.md` |
| System architecture | `docs/architecture/system-overview.md` |
| LLM boundary | `docs/architecture/future-llm.md` — doc 04 here *instantiates* it |
| Milestones & status | `PROJECT_STATUS.md` (M014 memory in progress at time of writing) |
| Roadmap (incl. far-future multi-agent coordination) | `docs/roadmap.md` |

The concept asks exactly two small refactors of that repo (see
[02 §5](02-architecture.md)): a **response sink** (command replies reach the
event stream, not only `bot.chat`) and an **operator allowlist** (generalize
the hardcoded `Malchambar`).

## Consolidated open questions

The working list for the planning discussion, grouped by source doc.

**Identity & placement (01)**
1. Keep the codename "Fleet Console", or rename?
2. Where does console *code* eventually live — new repo, a directory in
   minecraft-agent, or elsewhere?
3. Localhost-only, or LAN-reachable from other machines?

**Architecture (02)**
4. JavaScript (matching AgentCraft's standard style) or TypeScript?
5. Periodic server-status pinging for the roster chip, or ping on demand?
6. Roster persistence (`fleet.json`) or in-memory config for v0–v1?
7. Zero-build vanilla JS forever, or adopt a framework at v2?
8. Should the command endpoint accept only catalog strings, or free text that
   errors politely (the natural v3 hook)?

**UI (03)**
9. Single-page app or plain linked pages?
10. Perception: throttled live push always, or on-demand refresh?
11. Include a raw "chat as bot" input, or out of scope for v1?
12. Event retention: ring-buffer cap only, or export to disk?

**LLM (04)**
13. Which LLM — local vs API (cost/latency/privacy)?
14. Where do *goals* come from in the proactive case, if ever?
15. Confirm ambiguity-resolution-first delivery order (recommended).
16. Should any capability ever be pre-approved (e.g. read-only `scan`), or
    does everything gate through the queue at first?
17. Feed rejected proposals back to the LLM as counterexamples, or premature?

**Feasibility & sequencing (05, 06)**
18. Viewer spike worth a weekend, or make the 2D perception canvas the plan
    of record from the start?
19. Other consumers for the event envelope worth designing in now (e.g.
    session recording for milestone videos)?
20. Build v0 immediately, or after M014 lands to avoid concurrent churn?
21. Fold console phases into AgentCraft milestone numbering, or keep it a
    separately-versioned side project?
