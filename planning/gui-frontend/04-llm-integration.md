# 04 — LLM Integration Concept

> Part of the [Fleet Console concept](README.md) · prev: [03 UI design](03-ui-design.md) · next: [05 Feasibility](05-feasibility.md)

## 1. Alignment

This doc **instantiates** — does not replace or extend —
`minecraft-agent/docs/architecture/future-llm.md`. That doc defines the
pipeline:

```text
structured perception + memory + human goal
  → LLM planner
  → proposed bounded action
  → capability manager / safety policy
  → deterministic execution
  → verification result
```

with its governing rule: *the planner receives facts and available tools,
never the Minecraft client.* Deterministic code owns permission checks,
action arguments, execution, logging, and outcome verification. Nothing here
changes that.

## 2. What the console adds: the human gate

The future-llm.md pipeline has no explicit human step. The console supplies
it, between "proposed bounded action" and "capability manager":

```mermaid
sequenceDiagram
    participant T as Trigger
    participant CTX as Context assembly
    participant LLM as LLM planner
    participant Q as Decision queue (console)
    participant H as Human operator
    participant CAP as Capability / safety layer
    participant EX as Deterministic execution

    T->>CTX: ambiguous input or standing goal
    CTX->>LLM: perception snapshot + memory + goal + capability catalog
    LLM->>Q: proposal {capability, args, rationale, confidence}
    Q->>H: card in decision queue (with expiry)
    H->>Q: approve / reject / edit args
    Q->>CAP: approved proposal (source: llm:<proposalId>)
    CAP->>EX: validated, bounded action
    EX-->>Q: outcome (one of the 9 navigation outcomes / command result)
    Note over CTX,EX: everything except the Q→H→Q hop already exists in future-llm.md
```

The queue is *interposition*, not intelligence: the console never generates
or mutates proposals, only routes and records them.

## 3. Decision-request queue

A decision request is a plain record:

```json
{
  "id": "dq-107",
  "botId": "helperbot",
  "trigger": "ambiguous_command",
  "context": {
    "input": "go to the village",
    "source": "gui:session-1",
    "perceptionRef": "snapshot seq 4180",
    "goal": null
  },
  "proposal": {
    "capability": "navigate.to",
    "args": { "x": -89, "y": 64, "z": 120 },
    "rationale": "nearest village feature: white_bed at 34.2m (perception.blocks.village)",
    "confidence": 0.82
  },
  "state": "proposed",
  "expiresAt": "…"
}
```

```mermaid
stateDiagram-v2
    [*] --> pending: trigger fires
    pending --> proposed: LLM returns a proposal
    pending --> expired: LLM timeout
    proposed --> approved: operator approves
    proposed --> rejected: operator rejects
    proposed --> expired: countdown elapses
    approved --> executing: dispatched (source llm:id)
    executing --> verified: outcome success
    executing --> failed: outcome stuck/timeout/error/...
    rejected --> [*]
    expired --> [*]
    verified --> [*]
    failed --> [*]
```

**Expiry never auto-approves.** An ignored proposal dies.

### Trigger classes, in delivery order

1. **Ambiguity resolution** (build first). The operator typed something that
   is not an exact catalog match (`go to the village`). Instead of today's
   silent ignore, the input becomes a decision request; the LLM maps it to
   the nearest catalog capability with bounded args and the operator
   confirms. This is the cheapest, highest-value LLM feature: it turns the
   existing "exact match only" limitation into a supervised feature.
2. **Proactive proposal** (far future). Goal decomposition ("collect wood")
   producing capability sequences. Deliberately unspecified here beyond the
   record shape — it depends on a capability catalog and planning work that
   do not exist yet.

## 4. Safety boundaries

Three rules, enforced in deterministic code, restated on the queue screen
itself:

1. **LLM output is data, never code.** A proposal names a capability from the
   catalog with typed, bounded args. Anything else is auto-rejected before it
   reaches the queue.
2. **The catalog is closed.** Proposals referencing capabilities not in the
   catalog, or args outside their schema bounds, are rejected by the
   capability manager even if a human approved them (defense in depth — the
   human gate is *additional to*, not instead of, the safety policy).
3. **Every decision is audited.** Proposal, operator identity, verdict, and
   execution outcome all land in the event stream with the
   `llm:<proposalId>` source tag.

Per-capability approval *policy* (e.g. read-only `scan` pre-approved,
movement always gated) is presented as an option in the mockup, not a
decision — it belongs to the planning discussion.

## 5. Approval UX

See [`mockups/03-decision-queue.html`](mockups/03-decision-queue.html): one
card per proposal — what (capability + args), why (rationale), context
(perception excerpt it cited), confidence, expiry countdown; Approve /
Reject / Edit-args buttons. Edit-args implies capabilities with *structured*
args; today's parameterized commands (`remember <name>` etc.) take only a
string suffix, so structured editing is shown as future-flavored and tagged
accordingly in the mockup.

## 6. What must exist first (blocked-on markers)

- **M014 Persistent World Memory** — now landing in the agent repo
  (`capabilities/memory.js`, persistent named locations with
  `remember`/`where is`/`forget` commands). The pipeline's "memory" input.
- **A capability catalog with machine-readable arg schemas.** The
  parameterized memory commands are the first arg-bearing step (string
  suffix); `navigate.to({x,y,z})`-style capabilities with typed, bounded args
  are the catalog's growth path. The catalog also gives the LLM its tool
  list — same artifact, two consumers.
- **v1 command dispatch** ([06 Roadmap](06-roadmap.md)) — the queue reuses
  the dispatcher, response sink, and outcome plumbing.

v3 is deliberately unspecifiable in implementation detail today. This doc
pins down the *seam* — record shape, state machine, safety rules, UX — so
that everything built in v0–v2 remains compatible with it.

## Open questions

1. Which LLM, and local vs API? (Cost/latency/privacy tradeoff — a planning
   discussion, not an architecture constraint; the seam is model-agnostic.)
2. Where does a *goal* come from in the proactive case — an operator text
   box per bot, standing goals in config, or not at all until much later?
3. Confirm ambiguity-resolution-first ordering (recommended above).
4. Per-capability approval policy: should any capability ever be
   pre-approved, or does everything gate through the queue initially?
5. Should rejected proposals feed back to the LLM as few-shot counterexamples
   (a learning loop), or is that premature?
