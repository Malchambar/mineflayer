/**
 * Regenerates the minecraft-data datasets for MC Java 26.1 and 26.2 in
 * local-26x/data/. Nothing here is hand-maintained except the wire facts encoded
 * below; every output file is derived from the inputs you pass on the CLI.
 *
 * Run `node local-26x/build-26x.js --help` for the exact commands that produce
 * each input (Mojang data generator, upstream branch fetch). All inputs must be
 * supplied explicitly — the script fails immediately, listing what is missing,
 * rather than silently reusing stale local copies.
 *
 * Wire facts established from the reports + MCProtocolLib(775) + minecraft.wiki:
 *   - 26.1 and 26.2 share one packet-id table (validated: MCPL codec == 26.2 report).
 *   - vs 1.21.11: +5 packets (game_rule_values, low_disk_space_warning, attack,
 *     set_game_rule, spectator_action), 165 id shifts, all in play state.
 *   - 26.1 rewrote update_time (multi-clock), shifted entity-metadata type ids and
 *     particle ids, reworked SlotDisplay, added a chunk fluid count, and changed
 *     enchant_item's enchantment field i8 -> varint.
 *   - 26.2 adds sessionId (UUID) to login success and onlineMode (bool) to the
 *     play login packet, and ships new block/item/entity/particle registries.
 */
const fs = require('fs')
const path = require('path')

const HERE = __dirname

const USAGE = `Regenerate the local 26.1/26.2 minecraft-data datasets.

  node local-26x/build-26x.js \\
    --data-26-1   <dir>   upstream pc_26_1 dataset (generator-produced JSON)
    --reports-26-2 <dir>  vanilla 26.2 data-generator reports directory
    --reports-1-21-11 <dir> vanilla 1.21.11 data-generator reports directory
    [--protocol-1-21-11 <file>]  nmp-convention 1.21.11 protocol.json
                                 (default: from the installed minecraft-data)
    [--out <dir>]                default: local-26x/data

Producing the inputs
--------------------
1. Vanilla data-generator reports (needs the vanilla server jar; Paper keeps a
   copy of it under <paper-server>/cache/mojang_<version>.jar):

     java -DbundlerMainClass=net.minecraft.data.Main -jar mojang_26.2.jar \\
       --reports --output /tmp/dg-26.2
     java -DbundlerMainClass=net.minecraft.data.Main -jar mojang_1.21.11.jar \\
       --reports --output /tmp/dg-1.21.11

   Pass the directory that CONTAINS reports/ (e.g. /tmp/dg-26.2/reports).

2. The upstream 26.1 dataset from the minecraft-data staging branch:

     mkdir -p /tmp/mcd-26.1 && cd /tmp/mcd-26.1
     for f in attributes biomes blockCollisionShapes blocks effects enchantments \\
              entities foods instruments items language materials particles \\
              protocol recipes sounds tints version; do
       curl -sO https://raw.githubusercontent.com/PrismarineJS/minecraft-data/pc_26_1/data/pc/26.1/$f.json
     done

Example
-------
  node local-26x/build-26x.js \\
    --data-26-1 /tmp/mcd-26.1 \\
    --reports-26-2 /tmp/dg-26.2/reports \\
    --reports-1-21-11 /tmp/dg-1.21.11/reports`

function parseArgs () {
  const argv = process.argv.slice(2)
  if (argv.includes('--help') || argv.includes('-h')) { console.log(USAGE); process.exit(0) }
  const args = {}
  for (let i = 0; i < argv.length; i += 2) {
    if (!argv[i].startsWith('--')) { console.error(`unexpected argument: ${argv[i]}`); process.exit(2) }
    args[argv[i].slice(2)] = argv[i + 1]
  }
  return args
}

const args = parseArgs()
const defaultProtocol11 = (() => {
  try {
    return require.resolve('minecraft-data/minecraft-data/data/pc/1.21.11/protocol.json', { paths: [path.join(HERE, '..')] })
  } catch { return null }
})()

const INPUTS = {
  data261: args['data-26-1'],
  reports262: args['reports-26-2'],
  reports11: args['reports-1-21-11'],
  protocol11: args['protocol-1-21-11'] || defaultProtocol11
}
const OUT = args.out || path.join(HERE, 'data')

const missing = []
const need = (label, p, ...children) => {
  if (!p) return missing.push(`${label} (not given)`)
  if (!fs.existsSync(p)) return missing.push(`${label}: ${p} does not exist`)
  for (const c of children) {
    if (!fs.existsSync(path.join(p, c))) missing.push(`${label}: ${path.join(p, c)} is missing`)
  }
}
need('--data-26-1', INPUTS.data261, 'protocol.json', 'blocks.json', 'items.json', 'entities.json', 'blockCollisionShapes.json', 'particles.json', 'effects.json', 'attributes.json', 'sounds.json', 'biomes.json')
need('--reports-26-2', INPUTS.reports262, 'packets.json', 'registries.json', 'blocks.json')
need('--reports-1-21-11', INPUTS.reports11, 'packets.json')
need('--protocol-1-21-11', INPUTS.protocol11)
if (missing.length) {
  console.error('Cannot regenerate — missing inputs:\n')
  for (const m of missing) console.error('  - ' + m)
  console.error('\nRun with --help for the commands that produce them.')
  process.exit(2)
}

const out261 = path.join(OUT, '26.1')
const out262 = path.join(OUT, '26.2')
fs.mkdirSync(out261, { recursive: true })
fs.mkdirSync(out262, { recursive: true })

const J = f => JSON.parse(fs.readFileSync(f))
const W = (f, o) => fs.writeFileSync(f, JSON.stringify(o, null, 2) + '\n')
const short = n => n.replace('minecraft:', '')

const pj11 = J(INPUTS.protocol11)
const pj261up = J(path.join(INPUTS.data261, 'protocol.json'))
const rep11 = J(path.join(INPUTS.reports11, 'packets.json'))
const rep262 = J(path.join(INPUTS.reports262, 'packets.json'))
const registries = J(path.join(INPUTS.reports262, 'registries.json'))
const repBlocks = J(path.join(INPUTS.reports262, 'blocks.json'))

// ---------------------------------------------------------------- protocol
const STATES = [['play', 'play'], ['configuration', 'configuration'], ['login', 'login'], ['status', 'status']]
const DIRS = [['toClient', 'clientbound'], ['toServer', 'serverbound']]

// New packets in 26.1 (fields from MCProtocolLib @775 / minecraft.wiki @776)
const NEW_PACKETS = {
  'game_rule_values': ['container', [{ name: 'values', type: ['array', { countType: 'varint', type: ['container', [{ name: 'key', type: 'string' }, { name: 'value', type: 'string' }]] }] }]],
  'low_disk_space_warning': ['container', []],
  'attack': ['container', [{ name: 'entityId', type: 'varint' }]],
  'set_game_rule': ['container', [{ name: 'entries', type: ['array', { countType: 'varint', type: ['container', [{ name: 'key', type: 'string' }, { name: 'value', type: 'string' }]] }] }]],
  'spectator_action': ['container', [{ name: 'entityId', type: 'varint' }]]
}

function buildProtocol () {
  // deep copy of the 1.21.11 protocol as base (== upstream 26.1 except enchant_item)
  const proto = JSON.parse(JSON.stringify(pj11))
  // 26.1 upstream's verified field change
  proto.play.toServer.types.packet_enchant_item = pj261up.play.toServer.types.packet_enchant_item

  const report = { added: [], gaps: [], dropped: [] }
  for (const [pjState, repState] of STATES) {
    for (const [dir, repDir] of DIRS) {
      const mapperNode = proto[pjState][dir].types.packet[1][0].type[1]
      const switchNode = proto[pjState][dir].types.packet[1][1].type[1]
      // rename table via id-join on 1.21.11
      const rename = {}
      const old = mapperNode.mappings
      for (const [mojang, def] of Object.entries(rep11[repState][repDir])) {
        const key = '0x' + def.protocol_id.toString(16).padStart(2, '0')
        if (old[key] !== undefined) rename[short(mojang)] = old[key]
      }
      // rebuild mapper from the 26.x report
      const mappings = {}
      const fields = switchNode.fields
      for (const [mojang, def] of Object.entries(rep262[repState][repDir])) {
        const s = short(mojang)
        const nmpName = rename[s] ?? (NEW_PACKETS[s] ? s : null)
        const key = '0x' + def.protocol_id.toString(16).padStart(2, '0')
        if (nmpName === null) { report.gaps.push(`${pjState}/${dir}/${s}@${key}`); continue }
        mappings[key] = nmpName
        if (NEW_PACKETS[s]) {
          proto[pjState][dir].types['packet_' + s] = NEW_PACKETS[s]
          if (!fields[s]) fields[s] = 'packet_' + s
          report.added.push(`${pjState}/${dir}/${s}@${key}`)
        }
      }
      // keep nmp-only mapper entries that have no mojang counterpart id-space (none expected in play/config/login/status)
      for (const [key, name] of Object.entries(old)) {
        if (!Object.values(rep262[repState][repDir]).some(d => '0x' + d.protocol_id.toString(16).padStart(2, '0') === key) &&
            !Object.values(mappings).includes(name)) report.dropped.push(`${pjState}/${dir}/${name}@${key}`)
      }
      mapperNode.mappings = mappings
    }
  }
  return { proto, report }
}

const { proto: proto261, report: protoReport } = buildProtocol()
// 26.1+ rewrote update_time (multi-clock system): gameTime + clock states
// (source: MCProtocolLib@775 ClientboundSetTimePacket / ClockNetworkState)
proto261.play.toClient.types.packet_update_time = ['container', [
  { name: 'gameTime', type: 'i64' },
  { name: 'clockUpdates', type: ['array', { countType: 'varint', type: ['container', [
    { name: 'clockType', type: 'varint' },
    { name: 'totalTicks', type: 'varlong' },
    { name: 'partialTick', type: 'f32' },
    { name: 'rate', type: 'f32' }
  ]] }] }
]]
// 26.x item-stack template: id + count + component patch (MCProtocolLib
// readItemStackTemplate). Replaces full Slot in SlotDisplay and item particles.
const ITEM_STACK_TEMPLATE = ['container', [
  { name: 'itemId', type: 'varint' },
  { name: 'count', type: 'varint' },
  { name: 'addedComponentCount', type: 'varint' },
  { name: 'removedComponentCount', type: 'varint' },
  { name: 'components', type: ['array', { count: 'addedComponentCount', type: 'SlotComponent' }] },
  { name: 'removeComponents', type: ['array', { count: 'removedComponentCount', type: ['container', [{ name: 'type', type: 'SlotComponentType' }]] }] }
]]

// The Particle type embeds a hardcoded id->name mapper in protocol.json; 26.1
// and 26.2 each shifted/added particle ids, so rebuild the mapper per version.
// Payload switch entries are keyed by name and carried over; every new 26.x
// particle is payload-free per MCProtocolLib@775 readParticleData; the item
// particle payload became an item-stack template (was full Slot).
function patchParticles (proto, particles) {
  const P = proto.types.Particle
  const mapper = P[1][0].type[1]
  const sw = P[1][1].type[1].fields
  mapper.mappings = Object.fromEntries(particles.map(p => [String(p.id), p.name]))
  for (const p of particles) if (!(p.name in sw)) sw[p.name] = 'void'
  for (const n of Object.keys(sw)) if (!particles.some(p => p.name === n)) delete sw[n]
  sw.item = ITEM_STACK_TEMPLATE
}
patchParticles(proto261, J(path.join(INPUTS.data261, 'particles.json')))

// 26.x entity metadata type registry inserted cat/cow/pig/chicken sound
// variants (all varints), shifting every type id >= 22. Order verified against
// MCProtocolLib@775 MetadataTypes registration order.
{
  const META_TYPES = ['byte', 'int', 'long', 'float', 'string', 'component', 'optional_component', 'item_stack', 'boolean', 'rotations', 'block_pos', 'optional_block_pos', 'direction', 'optional_uuid', 'block_state', 'optional_block_state', 'particle', 'particles', 'villager_data', 'optional_unsigned_int', 'pose', 'cat_variant', 'cat_sound_variant', 'cow_variant', 'cow_sound_variant', 'wolf_variant', 'wolf_sound_variant', 'frog_variant', 'pig_variant', 'pig_sound_variant', 'chicken_variant', 'chicken_sound_variant', 'zombie_nautilus_variant', 'optional_global_pos', 'painting_variant', 'sniffer_state', 'armadillo_state', 'copper_golem_state', 'weathering_copper_golem_state', 'vector3', 'quaternion', 'resolvable_profile', 'humanoid_arm']
  const entry = proto261.types.entityMetadataEntry[1]
  entry.find(f => f.name === 'type').type[1].mappings = Object.fromEntries(META_TYPES.map((n, i) => [String(i), n]))
  const sw = entry.find(f => f.name === 'value').type[1].fields
  for (const n of ['cat_sound_variant', 'cow_sound_variant', 'pig_sound_variant', 'chicken_sound_variant']) sw[n] = 'varint'
}

// 26.x reworked SlotDisplay (used by recipe_book_add / declare_recipes /
// place_ghost_recipe): 3 new variants (with_any_potion, only_with_component,
// dyed) inserted, shifting ids, and item_stack switched from full Slot to an
// item-stack template (id, count, component patch). Source: MCProtocolLib@775
// RecipeSlotType + MinecraftTypes.readSlotDisplay/readItemStackTemplate.
const sd11 = proto261.play.toClient.types.SlotDisplay[1][1].type[1].fields
proto261.play.toClient.types.SlotDisplay = ['container', [
  { name: 'type', type: ['mapper', { type: 'varint', mappings: { 0: 'empty', 1: 'any_fuel', 2: 'with_any_potion', 3: 'only_with_component', 4: 'item', 5: 'item_stack', 6: 'tag', 7: 'dyed', 8: 'smithing_trim', 9: 'with_remainder', 10: 'composite' } }] },
  { name: 'data', type: ['switch', { compareTo: 'type', fields: {
    empty: 'void',
    any_fuel: 'void',
    with_any_potion: 'SlotDisplay',
    only_with_component: ['container', [{ name: 'source', type: 'SlotDisplay' }, { name: 'component', type: 'SlotComponentType' }]],
    item: 'varint',
    item_stack: ITEM_STACK_TEMPLATE,
    tag: 'string',
    dyed: ['container', [{ name: 'dye', type: 'SlotDisplay' }, { name: 'target', type: 'SlotDisplay' }]],
    smithing_trim: sd11.smithing_trim,
    with_remainder: sd11.with_remainder,
    composite: sd11.composite
  } }] }
]]
// recipe book categories are open-ended in 26.x (MCPL reads a plain varint);
// keep the raw id instead of a closed mapper that throws on new categories
const rba = proto261.play.toClient.types.packet_recipe_book_add[1][0].type[1].type[1]
const recipeContainer = rba.find(f => f.name === 'recipe').type[1]
recipeContainer.find(f => f.name === 'category').type = 'varint'

const proto262 = JSON.parse(JSON.stringify(proto261))
// 26.2: Login Success gains trailing sessionId UUID (minecraft.wiki protocol history, 775->776)
proto262.login.toClient.types.packet_success[1].push({ name: 'sessionId', type: 'UUID' })
// 26.2: play login packet gains an Online Mode bool between worldState and
// enforcesSecureChat (minecraft.wiki Login (play) @ protocol 776; verified
// against a live Paper 26.2 server — 775 clients lack this byte)
const login262 = proto262.play.toClient.types.packet_login[1]
const escIdx = login262.findIndex(f => f.name === 'enforcesSecureChat')
login262.splice(escIdx, 0, { name: 'onlineMode', type: 'bool' })
// 26.2 particle registry differs from 26.1 (10 added, 2 renamed, ids shifted)
const particles262 = Object.entries(registries['minecraft:particle_type'].entries)
  .map(([n, v]) => ({ id: v.protocol_id, name: short(n) }))
  .sort((a, b) => a.id - b.id)
patchParticles(proto262, particles262)

W(path.join(out261, 'protocol.json'), proto261)
W(path.join(out262, 'protocol.json'), proto262)
console.log('protocol: new packets added:', protoReport.added.join(', '))
console.log('protocol: unmapped report packets (same holes as 1.21.11 nmp):', protoReport.gaps.join(', ') || 'none')
console.log('protocol: nmp names dropped (no id in 26.x):', protoReport.dropped.join(', ') || 'none')

// ---------------------------------------------------------------- 26.1 data files (verbatim upstream)
for (const f of fs.readdirSync(INPUTS.data261)) {
  if (f === 'protocol.json') continue // corrected version written above
  fs.copyFileSync(path.join(INPUTS.data261, f), path.join(out261, f))
}

// ---------------------------------------------------------------- 26.2 registries
const regMap = key => {
  const m = {}
  for (const [n, v] of Object.entries(registries['minecraft:' + key].entries)) m[short(n)] = v.protocol_id
  return m
}
const pretty = n => n.split('_').map(w => w[0].toUpperCase() + w.slice(1)).join(' ')

// ---- items (needed early: block drops/harvestTools remap via item names)
const old = {}
for (const f of ['blocks', 'items', 'entities', 'particles', 'effects', 'attributes', 'sounds', 'blockCollisionShapes', 'biomes']) {
  old[f] = J(path.join(INPUTS.data261, f + '.json'))
}
const oldItemById = new Map(old.items.map(i => [i.id, i]))
const oldItemByName = new Map(old.items.map(i => [i.name, i]))
const itemsReg = regMap('item')
const items = Object.entries(itemsReg).sort((a, b) => a[1] - b[1]).map(([name, id]) => {
  const o = oldItemByName.get(name)
  if (o) return { ...o, id }
  return { id, name, displayName: pretty(name), stackSize: 64 }
})
const newItems = items.filter(i => !oldItemByName.has(i.name)).map(i => i.name)
W(path.join(out262, 'items.json'), items)
const itemId262 = new Map(items.map(i => [i.name, i.id]))
console.log('items: total', items.length, '| new in 26.2:', newItems.join(', '))

// ---- blocks
const blocksReg = regMap('block')
const oldBlockByName = new Map(old.blocks.map(b => [b.name, b]))
const remapItemIds = ids => (ids || []).map(id => {
  const o = oldItemById.get(id)
  return o ? itemId262.get(o.name) : undefined
}).filter(x => x !== undefined)

function statesFromReport (def) {
  if (!def.properties) return []
  return Object.entries(def.properties).map(([name, values]) => {
    const isBool = values.length === 2 && values.includes('true') && values.includes('false')
    const isInt = values.every(v => /^\d+$/.test(v))
    const st = { name, type: isBool ? 'bool' : (isInt ? 'int' : 'enum'), num_values: values.length }
    if (!isBool) st.values = values
    return st
  })
}

const newBlockNames = []
const changedStateBlocks = []
const blocks = Object.entries(blocksReg).sort((a, b) => a[1] - b[1]).map(([name, id]) => {
  const def = repBlocks['minecraft:' + name]
  const ids = def.states.map(s => s.id)
  const minStateId = Math.min(...ids)
  const maxStateId = Math.max(...ids)
  const defaultState = def.states.find(s => s.default)?.id ?? minStateId
  const o = oldBlockByName.get(name)
  if (!o) {
    newBlockNames.push(name)
    return {
      id, name, displayName: pretty(name), hardness: 1.5, resistance: 6, stackSize: 64,
      diggable: true, material: 'default', transparent: false, emitLight: 0, filterLight: 15,
      defaultState, minStateId, maxStateId, states: statesFromReport(def), drops: [], boundingBox: 'block'
    }
  }
  const nStatesOld = o.maxStateId - o.minStateId + 1
  if (nStatesOld !== ids.length) changedStateBlocks.push(`${name} (${nStatesOld}->${ids.length})`)
  const b = { ...o, id, defaultState, minStateId, maxStateId, states: statesFromReport(def), drops: remapItemIds(o.drops) }
  if (o.harvestTools) {
    const ht = {}
    for (const k of Object.keys(o.harvestTools)) {
      const oi = oldItemById.get(+k)
      const nid = oi && itemId262.get(oi.name)
      if (nid !== undefined) ht[nid] = true
    }
    b.harvestTools = ht
  }
  return b
})
W(path.join(out262, 'blocks.json'), blocks)
console.log('blocks: total', blocks.length, '| new:', newBlockNames.join(', '))
console.log('blocks with changed state counts:', changedStateBlocks.join(', ') || 'none')

// ---- blockCollisionShapes (name-keyed; ids stable across versions)
const bcs = { blocks: {}, shapes: old.blockCollisionShapes.shapes }
// new blocks: borrow the shape of a geometrically identical vanilla block when
// the state count matches (stairs/slabs/walls have per-state shape arrays)
const SHAPE_ANALOG = [
  [/_stairs$/, 'cobblestone_stairs'],
  [/_slab$/, 'stone_slab'],
  [/_wall$/, 'cobblestone_wall']
]
for (const b of blocks) {
  const oldShape = old.blockCollisionShapes.blocks[b.name]
  const nStates = b.maxStateId - b.minStateId + 1
  if (oldShape !== undefined) {
    if (Array.isArray(oldShape) && oldShape.length !== nStates) {
      console.log('bcs: state-count drift on', b.name, oldShape.length, '->', nStates, '- using first shape for all states')
      bcs.blocks[b.name] = oldShape[0]
    } else bcs.blocks[b.name] = oldShape
    continue
  }
  const analog = SHAPE_ANALOG.find(([re]) => re.test(b.name))
  if (analog) {
    const src = old.blockCollisionShapes.blocks[analog[1]]
    const srcStates = Array.isArray(src) ? src.length : nStates
    if (srcStates === nStates) {
      bcs.blocks[b.name] = src
      console.log('bcs: new block', b.name, '-> shape of', analog[1])
      continue
    }
    console.log('bcs: analog state mismatch for', b.name, '(analog', srcStates, 'vs', nStates + ') - full cube')
  }
  bcs.blocks[b.name] = 1
  console.log('bcs: new block', b.name, '-> full cube (heuristic)')
}
W(path.join(out262, 'blockCollisionShapes.json'), bcs)

// ---- entities
const entReg = regMap('entity_type')
const oldEntByName = new Map(old.entities.map(e => [e.name, e]))
const entities = Object.entries(entReg).sort((a, b) => a[1] - b[1]).map(([name, id]) => {
  const o = oldEntByName.get(name)
  if (o) return { ...o, id, internalId: id }
  console.log('entities: new in 26.2:', name)
  return { id, internalId: id, name, displayName: pretty(name), width: 0.6, height: 1.8, type: 'other', category: 'UNKNOWN' }
})
W(path.join(out262, 'entities.json'), entities)

// ---- particles
const partReg = regMap('particle_type')
const particles = Object.entries(partReg).sort((a, b) => a[1] - b[1]).map(([name, id]) => ({ id, name }))
W(path.join(out262, 'particles.json'), particles)

// ---- effects (26.1 names are CamelCase of registry keys)
const effReg = regMap('mob_effect')
const effKey = n => n.toLowerCase().replace(/[_\s]/g, '')
const oldEffByLower = new Map(old.effects.map(e => [effKey(e.name), e]))
const effects = Object.entries(effReg).sort((a, b) => a[1] - b[1]).map(([name, id]) => {
  const o = oldEffByLower.get(effKey(name))
  if (o) return { ...o, id }
  console.log('effects: new in 26.2:', name)
  return { id, name: pretty(name).replace(/\s/g, ''), displayName: pretty(name), type: 'good' }
})
W(path.join(out262, 'effects.json'), effects)

// ---- attributes (join on resource)
const attrReg = regMap('attribute')
const oldAttrByResource = new Map(old.attributes.map(a => [a.resource, a]))
const attributes = Object.keys(attrReg).sort((a, b) => attrReg[a] - attrReg[b]).map(name => {
  const o = oldAttrByResource.get('minecraft:' + name)
  if (o) return o
  console.log('attributes: new in 26.2:', name)
  return { name, resource: 'minecraft:' + name, min: 0, max: 2048, default: 0 }
})
W(path.join(out262, 'attributes.json'), attributes)

// ---- sounds
const sndReg = regMap('sound_event')
const sounds = Object.entries(sndReg).sort((a, b) => a[1] - b[1]).map(([name, id]) => ({ id, name }))
W(path.join(out262, 'sounds.json'), sounds)
console.log('sounds: total', sounds.length, '(26.1 had', old.sounds.length + ')')

// ---- biomes: static file only feeds bit-count fallbacks; runtime registry is network-synced.
const datapack = J(path.join(INPUTS.reports262, 'datapack.json'))
const biomeList = datapack['minecraft:worldgen/biome'] || Object.entries(datapack).find(([k]) => k.includes('biome'))?.[1]
let biomeCount = null
if (Array.isArray(biomeList)) biomeCount = biomeList.length
else if (biomeList && typeof biomeList === 'object') biomeCount = Object.keys(biomeList.entries || biomeList).length
console.log('biomes: 26.2 datapack count =', biomeCount, '| 26.1 file count =', old.biomes.length)
if (biomeCount && biomeCount !== old.biomes.length) {
  const biomes = old.biomes.slice()
  const names = new Set(biomes.map(b => b.name))
  const list = Array.isArray(biomeList) ? biomeList : Object.keys(biomeList.entries || biomeList)
  let nextId = Math.max(...biomes.map(b => b.id)) + 1
  for (const n of list.map(short)) {
    if (!names.has(n)) {
      console.log('biomes: new in 26.2:', n)
      biomes.push({ id: nextId++, name: n, category: 'none', temperature: 0.5, precipitation: 'none', dimension: 'overworld', displayName: pretty(n), color: 0, rainfall: 0.5 })
    }
  }
  W(path.join(out262, 'biomes.json'), biomes)
} else {
  fs.copyFileSync(path.join(INPUTS.data261, 'biomes.json'), path.join(out262, 'biomes.json'))
}

// ---- loginPacket (fixture used by server-side code and mineflayer's own tests)
// 26.2's play login packet gained onlineMode before enforcesSecureChat; the
// 1.21.11 fixture would serialize one field short and desync the stream.
const loginPacket11Path = path.join(path.dirname(INPUTS.protocol11), 'loginPacket.json')
if (fs.existsSync(loginPacket11Path)) {
  const base = J(loginPacket11Path)
  const lp = {}
  for (const k of Object.keys(base)) {
    if (k === 'enforcesSecureChat') lp.onlineMode = true
    lp[k] = base[k]
  }
  if (!('onlineMode' in lp)) lp.onlineMode = true
  W(path.join(out262, 'loginPacket.json'), lp)
  console.log('loginPacket: 26.2 fixture written (1.21.11 + onlineMode)')
} else {
  console.log('loginPacket: WARNING — no 1.21.11 loginPacket.json next to the protocol input; 26.2 fixture NOT regenerated')
}

// ---- version.json
W(path.join(out262, 'version.json'), { version: 776, minecraftVersion: '26.2', majorVersion: '26.2', releaseType: 'release' })

console.log('\nDone. Outputs in', OUT)
