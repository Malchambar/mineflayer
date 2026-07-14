# Local Minecraft Java 26.1 / 26.2 support

Support for MC Java **26.1** (protocol 775) and **26.2 "Chaos Cubed"** (protocol
776) in this mineflayer fork, built 2026-07-13 on branch
`experiment/minecraft-26-support` (baseline commit `8bb650ad`). Not upstreamed —
see [Upstream status](#upstream-status).

## What "supported" means here

Be precise about the three tiers; this is tier 1, not tier 2 or 3.

**1. Supported for the minecraft-agent use case — yes, verified.**
Version detection, handshake/login/configuration/play, spawn, chat (send and
receive), chunk and entity data, standing still without correction loops,
walking, pathfinding (flat, step-up, straight stairs, turning stairs, wall
detour, corner diagonal), knockback/velocity, and end-to-end "come here"
navigation with the real agent code — all pass against Paper 26.1 and Paper 26.2.

**2. Full mineflayer feature parity — no.**
See [Known limitations](#known-limitations). Crafting, digging times for the new
blocks, bouncy/friction blocks, and the new melee packet are not covered.

**3. Upstream-ready — not yet.**
The datasets and patches are correct and regenerable, but upstream wants data
produced by minecraft-data-generator, and several fixes belong in other
Prismarine repos. See [Upstream status](#upstream-status).

## Why this exists

The released Prismarine stack (minecraft-data 3.111.0, minecraft-protocol
1.66.2, mineflayer 4.37.1 — all latest as of 2026-07-13) stops at 1.21.11.
`createBot` against a Paper 26.2 server dies in autoVersion with
`No data available for version 26.2`: minecraft-data's `protocolVersions.json`
*lists* 26.1/26.2, but ships no datasets for them, so no serializer can be built.

Upstream state as of 2026-07-13 (nothing merged to any master):

| Repo | 26.x state |
| --- | --- |
| minecraft-data `pc_26_1` branch | Full generator-produced 26.1 dataset — **but its `protocol.json` is a stale 1.21.11 copy** missing every 26.1 wire change below. |
| minecraft-data `pc_26_2` branch | Bot boilerplate only: `protocol.json` is a 1.21.11 copy and all registries are aliased to 1.21.11 — **wrong**, 26.2 shifted 170 block-state ranges and ~1480 item ids. |
| prismarine-chunk #324 | 26.1 chunk fluid count — open, and gates on `majorVersion === '26.1'`, which leaves 26.2 broken. |
| prismarine-physics #133/#134 | Feature lists for 26.1 — open. |
| mineflayer #3854/#3879/#3926, nmp #1496 | Boilerplate/partial — open. |

## What changed on the wire (1.21.11 → 26.x)

Established from Mojang's own data-generator reports (vanilla 1.21.11 and 26.2
jars), GeyserMC's MCProtocolLib at protocol 775, and minecraft.wiki.

**26.1 (protocol 775)**

- 5 new packets — clientbound `game_rule_values` (0x27), `low_disk_space_warning`
  (0x32); serverbound `attack` (0x01), `set_game_rule` (0x39), `spectator_action`
  (0x3e) — and therefore **165 packet-id shifts**, all in play state.
- `update_time` rewritten: `gameTime` (i64) plus a list of per-clock states
  (multi-clock system) instead of `age`/`time`/`tickDayTime`. Clock 0 is the day
  clock. Clock entries are sent **only when a clock changes**; the client must
  extrapolate the day time in between (see `lib/plugins/time.js`).
- Entity-metadata type registry: 4 inserted types (cat/cow/pig/chicken
  `*_sound_variant`, all varints), shifting every type id ≥ 22.
- Particle registry ids shifted; the `item` particle payload became an item-stack
  template (id, count, component patch) rather than a full Slot.
- SlotDisplay (recipe UI): 3 variants inserted (`with_any_potion`,
  `only_with_component`, `dyed`), shifting ids; `item_stack` uses the item-stack
  template encoding.
- Chunk sections carry a fluid count (i16) after the solid block count.
- `enchant_item`'s enchantment field: i8 → varint.

**26.2 (protocol 776), on top of 26.1**

- Login Success (login state) gains a trailing `sessionId` (UUID).
- Login (play) gains an `onlineMode` (bool) before `enforcesSecureChat`.
- Same packet-id table as 26.1 (validated position-by-position against the
  vanilla 26.2 packet report).
- New registries: 28 new blocks inserted mid-registry (170 blocks' state ids shift
  by +2473), 31 new items (~1480 item ids shift), 1 new entity (`sulfur_cube`),
  12 particle changes, 5 new attributes.

## Tested dependency versions

The installer refuses to patch anything else (override with `--force`, unsupported):

| Package | Version |
| --- | --- |
| minecraft-data | 3.111.0 |
| minecraft-protocol | 1.66.2 |
| prismarine-chunk | 1.40.0 |
| prismarine-physics | 1.11.0 |

Node 22.8.0, npm 10.8.2, Java 25 (Temurin) for the data generator.

## Installing

`node_modules` is disposable: **any `npm install` / `npm ci` silently drops these
patches.** mineflayer re-applies them itself via `postinstall`; the other two
projects must be patched explicitly.

```bash
# mineflayer's own tree — automatic on npm install, or by hand:
npm run 26x:install

# other projects (paths are examples; they need not be siblings)
node local-26x/install.js --target /path/to/minecraft-agent/node_modules
node local-26x/install.js --target /path/to/mineflayer/test-harness/node_modules

# check any tree without modifying it (exit code 1 if not ready)
npm run 26x:verify
node local-26x/install.js --verify --target /path/to/minecraft-agent/node_modules
```

All three trees need patching because minecraft-agent and test-harness are
separate npm projects: npm gives each its own `minecraft-data` and
`prismarine-physics` copy, and mineflayer-pathfinder resolves block/item ids from
*those*. `minecraft-protocol` and `prismarine-chunk` exist only in mineflayer's
tree and are shared, hence "not present, skipped" for the other two.

`--force` disables the dependency-version check. It prints a prominent warning and
is never on by default; use it only to explore a new dependency version, then
re-validate with the full test matrix before trusting it.

### Restoring a clean, unpatched tree

The installer never deletes anything. To get back to stock dependencies:

```bash
rm -rf node_modules && npm install    # mineflayer re-patches itself via postinstall
npm ci                                # where a lockfile exists (e.g. minecraft-agent)
```

To keep a tree unpatched in mineflayer, run `npm install --ignore-scripts`.

### DEP0040 / whatwg-url override

mineflayer's `package.json` overrides node-fetch@2's `whatwg-url` to `^14.2.0`
so nothing loads Node's deprecated built-in `punycode` (the DEP0040 warning at
every bot startup). An *incremental* `npm install` has been seen ignoring the
override and leaving a stale `whatwg-url@5` + `tr46@0.0.3` nested under
`node_modules/node-fetch/node_modules/`. `--verify` detects this (it resolves
whatwg-url from node-fetch's own directory and rejects bare built-in punycode
imports); if it reports stale resolution, restore deterministically with:

```bash
rm -rf node_modules && npm install
```

## What the installer patches

| Package | Patch |
| --- | --- |
| minecraft-data | Adds `data/pc/26.1` + `26.2` datasets and the `dataPaths` / `versions.json` / generated `data.js` entries that make them loadable. |
| minecraft-protocol | Adds 26.1/26.2 to `supportedVersions`; adds `sessionId` to the server-side login `success` write (26.2 requires it — without this no bot can log in to an nmp-based 26.2 server, which is how mineflayer's own tests run). |
| prismarine-physics | Adds 26.1/26.2 to the feature version lists (it throws `No liquid gravity settings` for unknown major versions). |
| prismarine-chunk | Fluid-count handling for chunk sections, gated on `>= 26.1` (upstream #324 gates on `=== '26.1'`, which would leave 26.2 broken — the installer detects that form and reports a conflict rather than accepting it). |

The installer verifies patch **semantics**, not marker strings: it loads each
patched package, checks 26.1/26.2 resolve to protocols 775/776, that 26.2 carries
its own registries, that `loginPacket` has `onlineMode`, that login/play
serializers build, that the login success packet serializes, and that a 26.x chunk
survives a dump/load round-trip. If a future upstream release implements 26.x
differently, it stops with a conflict instead of silently skipping or overwriting.

## Files: generated vs maintained

| Path | Origin |
| --- | --- |
| `data/26.1/*` (except `protocol.json`) | Upstream `pc_26_1` branch, verbatim. |
| `data/26.1/protocol.json` | **Generated** — 1.21.11 protocol rebuilt against Mojang's packet report + the 26.1 wire changes. |
| `data/26.2/*` | **Generated** from the vanilla 26.2 jar's data-generator reports, enriched from 26.1 by name-join. `biomes.json` is 26.1's (the biome registry is network-synced at runtime). |
| `install.js`, `test/run.js`, `README.md` | Hand-maintained. |
| `build-26x.js` | Hand-maintained; it is what generates everything above. |

### Regenerating the datasets

`build-26x.js` takes every input explicitly and fails immediately, listing what is
missing, rather than reusing stale copies. `node local-26x/build-26x.js --help`
prints the exact commands; in short:

```bash
# 1. Mojang data-generator reports (Paper keeps the vanilla jar under cache/)
java -DbundlerMainClass=net.minecraft.data.Main -jar mojang_26.2.jar    --reports --output /tmp/dg-26.2
java -DbundlerMainClass=net.minecraft.data.Main -jar mojang_1.21.11.jar --reports --output /tmp/dg-1.21.11

# 2. Upstream 26.1 dataset from the minecraft-data staging branch (see --help for the loop)
#    -> /tmp/mcd-26.1

# 3. Regenerate (byte-for-byte identical to what is committed here)
node local-26x/build-26x.js \
  --data-26-1 /tmp/mcd-26.1 \
  --reports-26-2 /tmp/dg-26.2/reports \
  --reports-1-21-11 /tmp/dg-1.21.11/reports
```

## Tests

```bash
node local-26x/test/run.js            # focused, no server needed (npm run 26x:test)
npx mocha test/internalTest.js --exit # mineflayer's own suite (fake server, no Java)
npm test                              # lint + full internal suite

cd test-harness                       # real Paper servers (see test-harness/README)
node run.js 26.2 && node run.js 26.1 && node run.js 1.21.11 && node run.js 1.21.8
node e2e-agent.js 26.2                # real minecraft-agent code, "come here" over an obstacle
```

The focused suite covers legacy and 26.x `update_time` parsing (including
extrapolation, rate 0, empty clock lists and garbage fields), 26.1/26.2 version and
protocol recognition, the 26.2 `onlineMode` login round-trip, and the installer's
idempotency, version rejection and verify mode.

## Known limitations

- **`doDaylightCycle` is unreliable on 26.x.** Paper 26.x sends no clock update and
  no `game_rule_values` packet when the gamerule is toggled, so the flag reflects
  only the last clock rate actually announced (it is correct at join and after any
  explicit clock change). `bot.time.timeOfDay` / `age` are correct.
- **Very large tick counts.** nmp implements `readVarLong` as `readVarInt` (5-byte
  cap), so a day-clock `totalTicks` above 2³¹ (~3.4 years of continuous ticking)
  would fail to parse.
- **26.2 recipe data is aliased to 26.1**, so recipes referencing the 31 new items
  carry stale item ids. Crafting those items will not work.
- **26.2 language data is aliased to 26.1**; the 31 new items/blocks get
  prettified names rather than official ones.
- **Heuristic metadata for the 28 new blocks**: hardness/material are defaults and
  collision shapes are borrowed from geometric analogs (stairs/slabs/walls) or a
  full cube. Fine for pathfinding around them; wrong for digging times, and
  `sulfur_spike` is very likely not a full cube.
- **New physics attributes are not simulated**: `bounciness`, `friction_modifier`,
  `air_drag_modifier`, `below_name_distance`, `name_tag_distance` have guessed
  min/max/default and prismarine-physics ignores them, so bouncy/low-friction
  blocks will mis-simulate.
- **Melee still uses `use_entity`** rather than the new serverbound `attack`
  packet. Paper 26.x accepted `use_entity` in testing.
- **Dialog packets (`show_dialog` etc.) remain unmapped** — the same hole upstream
  has at 1.21.11. Receiving one kills that packet, not the connection.

## Upstream status

Nothing here is upstreamed. What belongs where:

- **minecraft-data** — the corrected 26.1 `protocol.json` (against `pc_26_1`), a
  real 26.2 dataset incl. `loginPacket` with `onlineMode` (against `pc_26_2`),
  `dataPaths` entries. Upstream will want these produced by
  minecraft-data-generator rather than by `build-26x.js`.
- **prismarine-chunk** — generalize #324's fluid-count gate from `=== '26.1'` to
  `>= 26.1`.
- **prismarine-physics** — add `26.2` to #133/#134.
- **minecraft-protocol** — `supportedVersions`, and `sessionId` on the server-side
  login success write.
- **mineflayer** — the multi-clock `update_time` handling in `lib/plugins/time.js`
  and the version list.
