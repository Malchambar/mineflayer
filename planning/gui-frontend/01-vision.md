# 01 — Vision

> Part of the [Fleet Console concept](README.md) · next: [02 Architecture](02-architecture.md)

## Problem

Today the only way to command an AgentCraft bot is in-game chat from one
hardcoded player (`Malchambar`), and the only way to observe it is a terminal
log. That was the right shape for milestones M001–M013 — the point was to build
deterministic capabilities, not operator tooling. But the next ambitions strain
it:

- **Observability.** The bot now builds a structured world model
  (`getPerception`, schema v1) that no human ever sees rendered. Debugging
  perception through `scan` chat messages is squinting through a keyhole.
- **Fleet.** The goal is *a bunch of bots*. In-game chat scales to one bot in
  front of you; it does not scale to five bots on two servers.
- **LLM supervision.** The planned LLM integration
  (`minecraft-agent/docs/architecture/future-llm.md`) has a planner proposing
  bounded actions — but no surface where a human reviews, approves, or rejects
  those proposals. A GUI is that surface.

**Fleet Console** (working codename — see open questions) is a local web
dashboard for starting, watching, and commanding N mineflayer bots, designed
from day one with the seam where an LLM later plugs in.

## Form factor (decided)

A local Node **control plane** process that supervises bots and serves a
**browser dashboard** on localhost. Recorded alternatives, not up for debate
here: an Electron app adds packaging cost for no capability gain on a
single-user LAN tool; a terminal TUI cannot embed the prismarine-viewer 3D
view or render a fleet at a glance; a cloud deployment adds auth/tenancy
problems this project does not have.

## Fleet-first principle

Everything is designed around N bots. The roster is the home screen; a single
bot is the N=1 degenerate case, not a separate mode. Consequences:

- every event is stamped with a `botId`;
- configuration is per-bot (host/port/username/version — the same
  `MC_HOST`/`MC_PORT`/`MC_USERNAME`/`MC_VERSION` contract `index.js` already
  honors);
- the UI's information hierarchy is Fleet → Bot → Panel
  (see [03 UI design](03-ui-design.md)).

Fleet here means **supervision of independent bots**, not coordination
*between* bots. Multi-agent coordination stays where the AgentCraft roadmap
put it — far future. The console can watch five bots; it does not make them
cooperate.

## Guiding principles (inherited)

These come straight from AgentCraft's philosophy docs
(`minecraft-agent/docs/philosophy.md`,
`docs/concepts/why-deterministic-before-llm.md`) and this concept must not
violate them:

1. **Deterministic before LLM.** The console dispatches the same command
   catalog the chat handler does — exact strings plus the prefix-parameterized
   memory commands (`remember <name>`, `where is <name>`, `forget <name>`).
   No fuzzy matching, no natural language — until the LLM seam (v3) makes
   ambiguity resolution an explicit, gated feature.
2. **The GUI is an observer and dispatcher, never a second brain.** It renders
   perception and dispatches catalog commands. It computes nothing about the
   world itself.
3. **One dispatch seam.** In-game chat, GUI buttons, and future LLM proposals
   all funnel through the same commands map
   (`minecraft-agent/commands/index.js`). The console must not grow a parallel
   command path.
4. **LLM proposes, deterministic code executes, human approves.** The console
   supplies the human-approval gate that `future-llm.md`'s pipeline implies
   but does not yet draw.

## Version targets

The supported AgentCraft target is **Paper/Minecraft 1.21.11 (protocol 774)**.
The 26.x servers are local compatibility-test environments, not supported
targets. The console concept follows that line: design and demos target
1.21.11; a 26.x bot may appear in the roster as an explicitly flagged
compatibility experiment.

## Non-goals

- No cloud hosting, multi-tenancy, or authentication beyond localhost binding.
- No mobile layout.
- No replacement of in-game chat control — chat and GUI coexist permanently.
- No bot-to-bot coordination (see fleet-first section).
- No LLM in the runtime before the deterministic milestones it depends on
  exist (M014 persistent memory — now landing in the agent repo — and a
  capability catalog with arg schemas).

## What "done" looks like

One line per phase; details in [06 Roadmap](06-roadmap.md):

- **v0** — watch HelperBot's perception update live in a browser while
  commanding it from in-game chat.
- **v1** — click `come here` in the browser and watch the outcome chip turn
  `success`.
- **v2** — a roster of three bots on two servers, each restartable from the
  dashboard.
- **v3** — type "go to the village", and approve the LLM's proposed bounded
  action before the bot moves.

## Open questions

1. **Codename.** "Fleet Console" is a placeholder. Keep, rename, or let the
   planning discussion decide?
2. **Where does the console code live** when it gets built — a new repo, a
   directory in `minecraft-agent`, or elsewhere? (This concept doc lives in
   the mineflayer fork only because that's where planning material was
   wanted; the runtime it wraps is AgentCraft.)
3. Should v0 bind strictly to localhost, or to the LAN so another machine can
   watch?
