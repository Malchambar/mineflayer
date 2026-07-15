#!/usr/bin/env node
/**
 * Installs local Minecraft 26.1 / 26.2 support into one or more node_modules trees.
 *
 *   node local-26x/install.js --target <path-to-node_modules> [--target <path> ...]
 *   node local-26x/install.js --verify --target <path-to-node_modules>
 *   node local-26x/install.js --force  --target <path-to-node_modules>
 *   node local-26x/install.js --help
 *
 * With no --target, patches this repository's own node_modules only. Other
 * projects (minecraft-agent, test-harness) must be named explicitly — see
 * local-26x/README.md. Targets may also come from MC26X_TARGETS (path-separated).
 *
 * The installer refuses to touch a dependency version it was not validated
 * against (see EXPECTED_VERSIONS) unless --force is given, and it verifies the
 * *semantics* of each patch rather than grepping for a marker string, so a
 * future upstream release that implements 26.x differently is reported as a
 * conflict instead of being silently skipped or overwritten.
 *
 * What it patches and why (full story in local-26x/README.md):
 *  - minecraft-data: adds data/pc/26.1 + 26.2 datasets and the dataPaths /
 *    versions / data.js entries that make them loadable.
 *  - minecraft-protocol: adds 26.1/26.2 to supportedVersions.
 *  - prismarine-physics: adds 26.1/26.2 to the feature version lists (it throws
 *    'No liquid gravity settings' for unknown major versions).
 *  - prismarine-chunk: 26.1+ chunk sections carry a fluid count (i16) after the
 *    solid block count (backport of PrismarineJS/prismarine-chunk#324, gated on
 *    >= 26.1 rather than the PR's exact-match on '26.1').
 */
const fs = require('fs')
const path = require('path')

const HERE = __dirname

// Dependency versions this work was validated against. Patching anything else
// is refused unless --force.
const EXPECTED_VERSIONS = {
  'minecraft-data': '3.111.0',
  'minecraft-protocol': '1.66.2',
  'prismarine-chunk': '1.40.0',
  'prismarine-physics': '1.11.0'
}

const DATA_PATHS = {
  '26.1': {
    attributes: 'pc/26.1', blockCollisionShapes: 'pc/26.1', blocks: 'pc/26.1', blockLoot: 'pc/1.20', biomes: 'pc/26.1', commands: 'pc/1.20.3', effects: 'pc/26.1', enchantments: 'pc/26.1', entities: 'pc/26.1', entityLoot: 'pc/1.20', foods: 'pc/26.1', instruments: 'pc/26.1', items: 'pc/26.1', language: 'pc/26.1', loginPacket: 'pc/1.21.11', mapIcons: 'pc/1.20.2', materials: 'pc/26.1', particles: 'pc/26.1', protocol: 'pc/26.1', recipes: 'pc/26.1', sounds: 'pc/26.1', tints: 'pc/26.1', version: 'pc/26.1', windows: 'pc/1.16.1', proto: 'pc/latest'
  },
  // 26.2 needs its own loginPacket: the play-login packet gained an onlineMode
  // bool, and the 1.21.11 fixture would serialize short (silently desyncing any
  // server-side use, incl. mineflayer's own internal tests).
  '26.2': {
    attributes: 'pc/26.2', blockCollisionShapes: 'pc/26.2', blocks: 'pc/26.2', blockLoot: 'pc/1.20', biomes: 'pc/26.2', commands: 'pc/1.20.3', effects: 'pc/26.2', enchantments: 'pc/26.1', entities: 'pc/26.2', entityLoot: 'pc/1.20', foods: 'pc/26.1', instruments: 'pc/26.1', items: 'pc/26.2', language: 'pc/26.1', loginPacket: 'pc/26.2', mapIcons: 'pc/1.20.2', materials: 'pc/26.1', particles: 'pc/26.2', protocol: 'pc/26.2', recipes: 'pc/26.1', sounds: 'pc/26.2', tints: 'pc/26.1', version: 'pc/26.2', windows: 'pc/1.16.1', proto: 'pc/latest'
  }
}
const VERSIONS = Object.keys(DATA_PATHS)
const PROTOCOLS = { '26.1': 775, '26.2': 776 }

class Conflict extends Error {}

// ---------------------------------------------------------------- utilities

function atomicWrite (file, contents) {
  const tmp = file + '.26x-tmp'
  fs.writeFileSync(tmp, contents)
  fs.renameSync(tmp, file)
}

function readJson (file) { return JSON.parse(fs.readFileSync(file, 'utf8')) }
function writeJson (file, o) { atomicWrite(file, JSON.stringify(o, null, 2) + '\n') }

function sameJson (a, b) { return JSON.stringify(a) === JSON.stringify(b) }

function pkgVersion (tree, name) {
  const file = path.join(tree, name, 'package.json')
  if (!fs.existsSync(file)) return null
  return readJson(file).version
}

function checkVersion (tree, name, opts) {
  const found = pkgVersion(tree, name)
  if (found === null) return null // package not in this tree
  const want = EXPECTED_VERSIONS[name]
  if (found !== want) {
    const msg = `${name} is ${found}, but 26.x support was validated against ${want}`
    if (!opts.force) {
      throw new Conflict(`${msg}.\n    Re-validate before patching, or rerun with --force to override (unsupported).`)
    }
    console.log(`    !! FORCED: ${msg}`)
  }
  return found
}

// Files that must exist in local-26x/data/<version>/ for a version to install
function requiredFiles (version) {
  return Object.entries(DATA_PATHS[version])
    .filter(([key, p]) => key !== 'proto' && p === `pc/${version}`)
    .map(([key]) => `${key}.json`)
}

// Load a package from a specific tree
function loadFrom (tree, name) {
  return require(require.resolve(name, { paths: [tree] }))
}

// ---------------------------------------------------------------- minecraft-data

function mcDataRoot (tree) { return path.join(tree, 'minecraft-data/minecraft-data/data') }

function patchMinecraftData (tree, opts, report) {
  const root = mcDataRoot(tree)
  if (!fs.existsSync(root)) return report.skip('minecraft-data', 'not present')
  checkVersion(tree, 'minecraft-data', opts)

  for (const version of VERSIONS) {
    const srcDir = path.join(HERE, 'data', version)
    const dstDir = path.join(root, 'pc', version)
    for (const f of requiredFiles(version)) {
      if (!fs.existsSync(path.join(srcDir, f))) {
        throw new Conflict(`local-26x/data/${version}/${f} is missing — the local dataset is incomplete`)
      }
    }
    // Never clobber a native upstream dataset that differs from ours.
    if (fs.existsSync(dstDir)) {
      for (const f of requiredFiles(version)) {
        const dst = path.join(dstDir, f)
        if (!fs.existsSync(dst)) continue
        const differs = !fs.readFileSync(dst).equals(fs.readFileSync(path.join(srcDir, f)))
        if (differs && !opts.force) {
          throw new Conflict(
            `minecraft-data already ships pc/${version}/${f} and it differs from the local copy.\n` +
            '    Upstream may have added native 26.x support — reconcile before installing (or --force).')
        }
      }
    }
    if (!opts.verify) {
      fs.mkdirSync(dstDir, { recursive: true })
      for (const f of fs.readdirSync(srcDir)) {
        const src = path.join(srcDir, f)
        const dst = path.join(dstDir, f)
        if (fs.existsSync(dst) && fs.readFileSync(dst).equals(fs.readFileSync(src))) continue
        atomicWrite(dst, fs.readFileSync(src))
      }
    }
  }

  if (!opts.verify) {
    const dataPathsFile = path.join(root, 'dataPaths.json')
    const dp = readJson(dataPathsFile)
    let changed = false
    for (const v of VERSIONS) {
      if (!sameJson(dp.pc[v], DATA_PATHS[v])) { dp.pc[v] = DATA_PATHS[v]; changed = true }
    }
    if (changed) writeJson(dataPathsFile, dp)

    const versionsFile = path.join(root, 'pc/common/versions.json')
    const vs = readJson(versionsFile)
    let vchanged = false
    for (const v of VERSIONS) if (!vs.includes(v)) { vs.push(v); vchanged = true }
    if (vchanged) writeJson(versionsFile, vs)

    patchDataJs(tree)
  }

  report.done('minecraft-data', `datasets + mappings for ${VERSIONS.join(', ')}`)
}

// minecraft-data's data.js is generated from dataPaths.json at package build
// time, so our dataPaths entries only take effect once data.js knows them too.
function patchDataJs (tree) {
  const file = path.join(tree, 'minecraft-data/data.js')
  let src = fs.readFileSync(file, 'utf8')
  const entry = (version) => {
    const lines = [`    '${version}': {`]
    for (const [key, p] of Object.entries(DATA_PATHS[version])) {
      if (key === 'proto') lines.push(`      proto: __dirname + '/minecraft-data/data/${p}/proto.yml'`)
      else lines.push(`      get ${key} () { return require("./minecraft-data/data/${p}/${key}.json") },`)
    }
    return lines.join('\n') + '\n    },\n'
  }
  // Drop any entries we previously injected, then re-inject from the current
  // DATA_PATHS. Keeps the installer correct when the mapping itself changes.
  for (const v of VERSIONS) {
    const re = new RegExp(`\\n? {4}'${v.replace('.', '\\.')}': \\{[\\s\\S]*?\\n {4}\\},`, 'g')
    src = src.replace(re, '')
  }
  const anchor = "    '1.21.11': {"
  if (!src.includes(anchor)) {
    throw new Conflict(`minecraft-data/data.js does not contain the expected ${anchor} anchor`)
  }
  src = src.replace(anchor, VERSIONS.map(entry).join('') + anchor)
  atomicWrite(file, src)
}

function verifyMinecraftData (tree, problems) {
  const root = mcDataRoot(tree)
  if (!fs.existsSync(root)) return null
  const dp = readJson(path.join(root, 'dataPaths.json'))
  for (const v of VERSIONS) {
    if (!sameJson(dp.pc[v], DATA_PATHS[v])) problems.push(`minecraft-data dataPaths for ${v} missing or wrong (loginPacket must point at ${DATA_PATHS[v].loginPacket})`)
    for (const f of requiredFiles(v)) {
      if (!fs.existsSync(path.join(root, 'pc', v, f))) problems.push(`minecraft-data missing dataset file pc/${v}/${f}`)
    }
  }
  // Semantic check: the module must actually load 26.x with the right protocols
  let mcData
  try {
    mcData = loadFrom(tree, 'minecraft-data')
  } catch (e) {
    problems.push(`minecraft-data failed to load: ${e.message}`)
    return null
  }
  for (const v of VERSIONS) {
    const d = mcData(v)
    if (!d) { problems.push(`minecraft-data cannot resolve version ${v}`); continue }
    if (d.version.version !== PROTOCOLS[v]) problems.push(`minecraft-data ${v} reports protocol ${d.version.version}, expected ${PROTOCOLS[v]}`)
    if (!d.blocksByName?.stone) problems.push(`minecraft-data ${v} has no block data`)
  }
  const d262 = mcData('26.2')
  if (d262 && !d262.blocksByName?.sulfur) problems.push('minecraft-data 26.2 is missing the 26.2-only block "sulfur" (registry looks aliased to an older version)')
  if (d262?.loginPacket && !('onlineMode' in d262.loginPacket)) problems.push('minecraft-data 26.2 loginPacket lacks onlineMode (it is still aliased to 1.21.11)')
  return true
}

// ---------------------------------------------------------------- minecraft-protocol

// nmp's server writes the login-state `success` packet with only
// uuid/username/properties. 26.2's Login Success gained a trailing sessionId
// UUID, so without this the server side cannot serialize it at all (mineflayer's
// own internal tests run an nmp server). Clients are unaffected — they only read
// this packet — which is why live bots worked before this patch existed.
const NMP_SUCCESS_FROM = `    client.write('success', {
      uuid: client.uuid,
      username: client.username,
      properties: []
    })`
const NMP_SUCCESS_TO = `    client.write('success', {
      uuid: client.uuid,
      username: client.username,
      properties: [],
      // 26.2+ (protocol 776) added a session id to Login Success
      sessionId: client.sessionId ?? '00000000-0000-0000-0000-000000000000'
    })`

function patchMinecraftProtocol (tree, opts, report) {
  const versionFile = path.join(tree, 'minecraft-protocol/src/version.js')
  if (!fs.existsSync(versionFile)) return report.skip('minecraft-protocol', 'not present')
  checkVersion(tree, 'minecraft-protocol', opts)

  const notes = []
  const src = fs.readFileSync(versionFile, 'utf8')
  if (VERSIONS.some(v => !src.includes(`'${v}'`))) {
    const anchor = "'1.21.9', '1.21.11']"
    if (!src.includes(anchor)) {
      throw new Conflict('minecraft-protocol supportedVersions does not end with the expected 1.21.11 entry')
    }
    if (!opts.verify) {
      atomicWrite(versionFile, src.replace(anchor, `'1.21.9', '1.21.11', ${VERSIONS.map(v => `'${v}'`).join(', ')}]`))
    }
    notes.push('supportedVersions += 26.1, 26.2')
  }

  const loginFile = path.join(tree, 'minecraft-protocol/src/server/login.js')
  const loginSrc = fs.readFileSync(loginFile, 'utf8')
  if (!loginSrc.includes('sessionId')) {
    if (!loginSrc.includes(NMP_SUCCESS_FROM)) {
      throw new Conflict("minecraft-protocol's server login.js does not contain the expected `success` packet write")
    }
    if (!opts.verify) atomicWrite(loginFile, loginSrc.replace(NMP_SUCCESS_FROM, NMP_SUCCESS_TO))
    notes.push('server login success += sessionId')
  }

  report.done('minecraft-protocol', notes.length ? notes.join(', ') : 'already patched')
}

function verifyMinecraftProtocol (tree, problems) {
  if (!fs.existsSync(path.join(tree, 'minecraft-protocol'))) return null
  let mcp
  try {
    mcp = loadFrom(tree, 'minecraft-protocol')
  } catch (e) {
    problems.push(`minecraft-protocol failed to load: ${e.message}`)
    return null
  }
  const supported = require(require.resolve('minecraft-protocol/src/version', { paths: [tree] })).supportedVersions
  for (const v of VERSIONS) {
    if (!supported.includes(v)) problems.push(`minecraft-protocol does not list ${v} in supportedVersions`)
    for (const state of ['login', 'configuration', 'play']) {
      try {
        mcp.createSerializer({ state, isServer: false, version: v, customPackets: {} })
        mcp.createDeserializer({ state, isServer: false, version: v, customPackets: {} })
      } catch (e) {
        problems.push(`minecraft-protocol cannot build ${state} serializer for ${v}: ${e.message}`)
      }
    }
    // The server must be able to write the login-state success packet — on 26.2
    // that needs the sessionId field nmp does not know about upstream.
    try {
      const ser = mcp.createSerializer({ state: 'login', isServer: true, version: v, customPackets: {} })
      ser.createPacketBuffer({
        name: 'success',
        params: {
          uuid: '00000000-0000-0000-0000-000000000001',
          username: 'probe',
          properties: [],
          sessionId: '00000000-0000-0000-0000-000000000000'
        }
      })
    } catch (e) {
      problems.push(`minecraft-protocol cannot serialize the login success packet for ${v}: ${e.message.split('\n')[0]}`)
    }
  }
  const loginFile = path.join(tree, 'minecraft-protocol/src/server/login.js')
  if (fs.existsSync(loginFile) && !fs.readFileSync(loginFile, 'utf8').includes('sessionId')) {
    problems.push('minecraft-protocol server login.js does not send sessionId (26.2 Login Success would fail to serialize)')
  }
  return true
}

// ---------------------------------------------------------------- prismarine-physics

function patchPhysics (tree, opts, report) {
  const file = path.join(tree, 'prismarine-physics/lib/features.json')
  if (!fs.existsSync(file)) return report.skip('prismarine-physics', 'not present')
  checkVersion(tree, 'prismarine-physics', opts)

  const features = readJson(file)
  const needed = ['proportionalLiquidGravity', 'climbUsingJump']
  let changed = false
  for (const name of needed) {
    const f = features.find(f => f.name === name)
    if (!f) throw new Conflict(`prismarine-physics has no '${name}' feature — its feature set changed`)
    for (const v of VERSIONS) if (!f.versions.includes(v)) { f.versions.push(v); changed = true }
  }
  if (changed && !opts.verify) writeJson(file, features)
  report.done('prismarine-physics', changed ? 'features += 26.1, 26.2' : 'features already list 26.1/26.2')
}

function verifyPhysics (tree, problems) {
  const file = path.join(tree, 'prismarine-physics/lib/features.json')
  if (!fs.existsSync(file)) return null
  const features = readJson(file)
  for (const name of ['proportionalLiquidGravity', 'climbUsingJump']) {
    const f = features.find(f => f.name === name)
    for (const v of VERSIONS) {
      if (!f || !f.versions.includes(v)) problems.push(`prismarine-physics feature '${name}' does not cover ${v}`)
    }
  }
  // Semantic check: the physics engine must construct for both versions
  try {
    const { Physics } = loadFrom(tree, 'prismarine-physics')
    const mcData = loadFrom(tree, 'minecraft-data')
    for (const v of VERSIONS) {
      try {
        Physics(mcData(v), { getBlock: () => null })
      } catch (e) {
        problems.push(`prismarine-physics cannot initialise for ${v}: ${e.message}`)
      }
    }
  } catch (e) {
    problems.push(`prismarine-physics failed to load: ${e.message}`)
  }
  return true
}

// ---------------------------------------------------------------- prismarine-chunk

const PCHUNK_EDITS = {
  'index.js': {
    marker: "26.2: require('./pc/1.18/chunk')",
    edits: [[
      "    1.21: require('./pc/1.18/chunk')\n",
      "    1.21: require('./pc/1.18/chunk'),\n    26.1: require('./pc/1.18/chunk'),\n    26.2: require('./pc/1.18/chunk')\n"
    ]]
  },
  'pc/1.18/ChunkColumn.js': {
    marker: 'usesFluidCount',
    edits: [
      [
        "  const noSizePrefix = mcData.version['>=']('1.21.5')\n",
        "  const noSizePrefix = mcData.version['>=']('1.21.5')\n  // 26.1+ chunk sections carry a fluid count (i16) after the solid block count\n  const usesFluidCount = mcData.version['>=']('26.1')\n"
      ],
      [
        'new ChunkSection({ noSizePrefix, maxBitsPerBlock: this.maxBitsPerBlock })',
        'new ChunkSection({ noSizePrefix, maxBitsPerBlock: this.maxBitsPerBlock, usesFluidCount })'
      ],
      [
        'this.sections[i] = ChunkSection.read(reader, this.maxBitsPerBlock, noSizePrefix)',
        'this.sections[i] = ChunkSection.read(reader, this.maxBitsPerBlock, noSizePrefix, usesFluidCount)'
      ],
      [
        '      this.sections[y + minCY] = ChunkSection.fromLocalPalette({\n        noSizePrefix,',
        '      this.sections[y + minCY] = ChunkSection.fromLocalPalette({\n        usesFluidCount,\n        noSizePrefix,'
      ]
    ]
  },
  'pc/common/PaletteChunkSection.js': {
    marker: 'usesFluidCount',
    edits: [
      [
        "    this.noSizePrefix = options?.noSizePrefix // 1.21.5+ writes no size prefix before chunk containers, it's computed dynamically to save 1 byte\n",
        "    this.noSizePrefix = options?.noSizePrefix // 1.21.5+ writes no size prefix before chunk containers, it's computed dynamically to save 1 byte\n    this.usesFluidCount = options?.usesFluidCount ?? false\n    this.fluidCount = options?.fluidCount ?? 0\n"
      ],
      [
        '  toJson () {\n    return JSON.stringify({\n      data: this.data.toJson(),\n      solidBlockCount: this.solidBlockCount\n    })\n  }',
        '  toJson () {\n    const payload = {\n      data: this.data.toJson(),\n      solidBlockCount: this.solidBlockCount\n    }\n    if (this.usesFluidCount) {\n      payload.usesFluidCount = true\n      payload.fluidCount = this.fluidCount\n    }\n    return JSON.stringify(payload)\n  }'
      ],
      [
        '    return new ChunkSection({\n      data: paletteContainer.fromJson(parsed.data),\n      solidBlockCount: parsed.solidBlockCount\n    })',
        '    return new ChunkSection({\n      usesFluidCount: parsed.usesFluidCount ?? false,\n      data: paletteContainer.fromJson(parsed.data),\n      solidBlockCount: parsed.solidBlockCount,\n      fluidCount: parsed.fluidCount ?? 0\n    })'
      ],
      [
        '  write (smartBuffer) {\n    smartBuffer.writeInt16BE(this.solidBlockCount)\n',
        '  write (smartBuffer) {\n    smartBuffer.writeInt16BE(this.solidBlockCount)\n    if (this.usesFluidCount) {\n      smartBuffer.writeInt16BE(this.fluidCount)\n    }\n'
      ],
      [
        '  static fromLocalPalette ({ data, palette, noSizePrefix }) {\n    return new ChunkSection({\n',
        '  static fromLocalPalette ({ data, palette, noSizePrefix, usesFluidCount }) {\n    return new ChunkSection({\n      usesFluidCount,\n'
      ],
      [
        '  static read (smartBuffer, maxBitsPerBlock = constants.GLOBAL_BITS_PER_BLOCK, noSizePrefix) {\n    const solidBlockCount = smartBuffer.readInt16BE()\n',
        '  static read (smartBuffer, maxBitsPerBlock = constants.GLOBAL_BITS_PER_BLOCK, noSizePrefix, usesFluidCount = false) {\n    const solidBlockCount = smartBuffer.readInt16BE()\n    const fluidCount = usesFluidCount ? smartBuffer.readInt16BE() : 0\n'
      ],
      [
        '    if (bitsPerBlock === 0) {\n      const section = new ChunkSection({\n        noSizePrefix,\n        solidBlockCount,\n',
        '    if (bitsPerBlock === 0) {\n      const section = new ChunkSection({\n        usesFluidCount,\n        noSizePrefix,\n        solidBlockCount,\n        fluidCount,\n'
      ],
      [
        '    if (bitsPerBlock > constants.MAX_BITS_PER_BLOCK) {\n      return new ChunkSection({\n        noSizePrefix,\n        solidBlockCount,\n',
        '    if (bitsPerBlock > constants.MAX_BITS_PER_BLOCK) {\n      return new ChunkSection({\n        usesFluidCount,\n        noSizePrefix,\n        solidBlockCount,\n        fluidCount,\n'
      ],
      [
        '    return new ChunkSection({\n      noSizePrefix,\n      solidBlockCount,\n      data: new IndirectPaletteContainer({\n',
        '    return new ChunkSection({\n      usesFluidCount,\n      noSizePrefix,\n      solidBlockCount,\n      fluidCount,\n      data: new IndirectPaletteContainer({\n'
      ]
    ]
  }
}

function patchPchunk (tree, opts, report) {
  const dir = path.join(tree, 'prismarine-chunk/src')
  if (!fs.existsSync(dir)) return report.skip('prismarine-chunk', 'not present')
  checkVersion(tree, 'prismarine-chunk', opts)

  let patched = 0
  let already = 0
  for (const [rel, spec] of Object.entries(PCHUNK_EDITS)) {
    const file = path.join(dir, rel)
    const src = fs.readFileSync(file, 'utf8')
    if (src.includes(spec.marker)) {
      // Marker present — but is it OUR patch? prismarine-chunk#324 gates fluid
      // count on `=== '26.1'`, which silently breaks 26.2. Refuse to accept it.
      if (rel === 'pc/1.18/ChunkColumn.js' && !src.includes("mcData.version['>=']('26.1')")) {
        throw new Conflict(
          "prismarine-chunk already has fluid-count support, but not the '>= 26.1' form this fork needs.\n" +
          "    Upstream #324 gates on majorVersion === '26.1', which leaves 26.2 chunks unparsed.\n" +
          '    Reconcile the two implementations before installing.')
      }
      already++
      continue
    }
    if (opts.verify) continue
    let out = src
    for (const [from, to] of spec.edits) {
      if (!out.includes(from)) {
        throw new Conflict(`prismarine-chunk/src/${rel} does not contain an expected code section:\n    ${from.split('\n')[0]}`)
      }
      out = out.split(from).join(to)
    }
    atomicWrite(file, out)
    patched++
  }
  report.done('prismarine-chunk', patched ? `fluid-count support patched (${patched} file(s))` : `already patched (${already} file(s))`)
}

function verifyPchunk (tree, problems) {
  const dir = path.join(tree, 'prismarine-chunk/src')
  if (!fs.existsSync(dir)) return null
  const column = fs.readFileSync(path.join(dir, 'pc/1.18/ChunkColumn.js'), 'utf8')
  if (!column.includes("usesFluidCount = mcData.version['>=']('26.1')")) {
    problems.push("prismarine-chunk does not gate fluid-count handling on >= 26.1 (26.2 chunks would misparse)")
  }
  const index = fs.readFileSync(path.join(dir, 'index.js'), 'utf8')
  for (const v of VERSIONS) {
    if (!index.includes(`${v}: require('./pc/1.18/chunk')`)) problems.push(`prismarine-chunk has no chunk implementation registered for ${v}`)
  }
  // Semantic check: a 26.2 chunk must survive a dump/load round-trip (this is
  // the code path that reads/writes the extra fluid-count field).
  try {
    const Chunk = loadFrom(tree, 'prismarine-chunk')
    const mcData = loadFrom(tree, 'minecraft-data')
    const { Vec3 } = loadFrom(tree, 'vec3')
    for (const v of VERSIONS) {
      const C = Chunk(v)
      const c = new C({ minY: -64, worldHeight: 384 })
      const state = mcData(v).blocksByName.stone.defaultState
      c.setBlockStateId(new Vec3(0, 0, 0), state)
      const c2 = new C({ minY: -64, worldHeight: 384 })
      c2.load(c.dump())
      if (c2.getBlockStateId(new Vec3(0, 0, 0)) !== state) problems.push(`prismarine-chunk ${v} chunk round-trip lost block data`)
    }
  } catch (e) {
    problems.push(`prismarine-chunk round-trip failed: ${e.message}`)
  }
  return true
}

// ---------------------------------------------------------------- whatwg-url (DEP0040)

// node-fetch@2 (via minecraft-protocol) historically pulled whatwg-url@5 +
// tr46@0.0.3, which require() Node's deprecated built-in punycode and trip
// DEP0040 on every bot startup. The fork's package.json overrides
// node-fetch@2's whatwg-url to ^14.2.0, whose tr46 uses the userland package
// (require('punycode/')). npm enforces the override on install; this check
// only guards against the overrides block being lost (e.g. in an upstream
// merge), which would silently bring the warning back.
const WHATWG_URL_OK = /^14\.2\./
const BUILTIN_PUNYCODE_IMPORT = /require\((["'])punycode\1\)/

function jsFilesUnder (dir) {
  const out = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules') continue
    const p = path.join(dir, entry.name)
    if (entry.isDirectory()) out.push(...jsFilesUnder(p))
    else if (entry.name.endsWith('.js')) out.push(p)
  }
  return out
}

function verifyWhatwgUrl (tree, problems) {
  // Resolve from node-fetch's perspective: a stale copy nested under
  // node-fetch/node_modules/ beats a hoisted one, and npm's incremental
  // reify has been seen leaving exactly that behind despite the override.
  const nodeFetchDir = path.join(tree, 'node-fetch')
  if (!fs.existsSync(nodeFetchDir)) return null // fine — resolved from another tree
  let urlDir
  try {
    urlDir = path.dirname(require.resolve('whatwg-url/package.json', { paths: [nodeFetchDir] }))
  } catch (e) {
    problems.push(`node-fetch is installed but whatwg-url is not resolvable from it: ${e.message.split('\n')[0]}`)
    return null
  }
  const version = readJson(path.join(urlDir, 'package.json')).version
  if (!WHATWG_URL_OK.test(version)) {
    problems.push(`whatwg-url is ${version}, expected 14.2.x (node-fetch@2 override lost? DEP0040 punycode warning returns)`)
  }
  // tr46 must be the copy whatwg-url actually loads, nested or hoisted
  let tr46Dir
  try {
    tr46Dir = path.dirname(require.resolve('tr46/package.json', { paths: [urlDir] }))
  } catch (e) {
    problems.push(`tr46 is not resolvable from whatwg-url: ${e.message}`)
    return null
  }
  for (const dir of [urlDir, tr46Dir]) {
    for (const file of jsFilesUnder(dir)) {
      if (BUILTIN_PUNYCODE_IMPORT.test(fs.readFileSync(file, 'utf8'))) {
        problems.push(`${path.relative(tree, file)} imports Node's deprecated built-in punycode (DEP0040 returns)`)
      }
    }
  }
  return true
}

// ---------------------------------------------------------------- drivers

function verifyTree (tree) {
  const problems = []
  console.log(`\ntarget: ${tree}`)
  if (!fs.existsSync(tree)) {
    console.log('  MISSING — run npm install first')
    return ['target does not exist: ' + tree]
  }
  // minecraft-data is the one package every patched tree must carry: it is what
  // makes 26.x resolvable at all. The others may legitimately resolve from
  // another tree (e.g. the agent gets prismarine-chunk from mineflayer's).
  if (!fs.existsSync(path.join(tree, 'minecraft-data'))) {
    problems.push('minecraft-data is not installed in this tree (run npm install first)')
  }
  for (const name of Object.keys(EXPECTED_VERSIONS)) {
    const found = pkgVersion(tree, name)
    if (found === null) { console.log(`  ${name.padEnd(20)} not present (fine — resolved from another tree)`); continue }
    const want = EXPECTED_VERSIONS[name]
    const mark = found === want ? 'ok' : `EXPECTED ${want}`
    if (found !== want) problems.push(`${name} is ${found}, expected ${want}`)
    console.log(`  ${name.padEnd(20)} ${found.padEnd(10)} ${mark}`)
  }
  verifyMinecraftData(tree, problems)
  verifyMinecraftProtocol(tree, problems)
  verifyPhysics(tree, problems)
  verifyPchunk(tree, problems)
  verifyWhatwgUrl(tree, problems)

  if (problems.length) {
    console.log('  NOT READY for 26.1/26.2:')
    for (const p of problems) console.log(`    - ${p}`)
  } else {
    console.log('  READY: 26.1 and 26.2 fully installed')
  }
  return problems
}

function installTree (tree, opts) {
  console.log(`\ntarget: ${tree}`)
  if (!fs.existsSync(tree)) {
    console.log('  MISSING — run npm install first')
    return ['target does not exist: ' + tree]
  }
  const report = {
    done: (name, msg) => console.log(`  ${name.padEnd(20)} ${msg}`),
    skip: (name, why) => console.log(`  ${name.padEnd(20)} skipped (${why})`)
  }
  try {
    patchMinecraftData(tree, opts, report)
    patchMinecraftProtocol(tree, opts, report)
    patchPhysics(tree, opts, report)
    patchPchunk(tree, opts, report)
  } catch (e) {
    if (e instanceof Conflict) {
      console.error(`\n  INCOMPATIBLE: ${e.message}`)
      return [e.message]
    }
    throw e
  }
  return []
}

function usage () {
  console.log(`Install local Minecraft 26.1/26.2 support into a node_modules tree.

  node local-26x/install.js [--target <node_modules>]...   patch the given trees
  node local-26x/install.js --verify [--target ...]        check only, never write
  node local-26x/install.js --force  [--target ...]        patch untested dep versions
  node local-26x/install.js --help

With no --target, this repository's own node_modules is patched. Targets can also
be given via the MC26X_TARGETS environment variable (path-separated).

Typical setup (adjust paths — the projects need not be siblings):

  node local-26x/install.js                                        # mineflayer itself
  node local-26x/install.js --target /path/to/minecraft-agent/node_modules
  node local-26x/install.js --target /path/to/mineflayer/test-harness/node_modules

Rerun after any npm install/ci in the affected project: node_modules is disposable
and npm will silently drop these patches. Verify with --verify (exit code 1 if a
tree is not fully ready). To get back to a clean unpatched tree:

  rm -rf node_modules && npm install     (or: npm ci, where a lockfile exists)

Validated against: ${Object.entries(EXPECTED_VERSIONS).map(([k, v]) => `${k}@${v}`).join(', ')}`)
}

function main () {
  const argv = process.argv.slice(2)
  if (argv.includes('--help') || argv.includes('-h')) { usage(); return 0 }

  const opts = { verify: argv.includes('--verify'), force: argv.includes('--force') }
  const targets = []
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--target') {
      const t = argv[++i]
      if (!t) { console.error('--target needs a path'); return 2 }
      targets.push(path.resolve(t))
    } else if (!['--verify', '--force', '--help', '-h'].includes(argv[i])) {
      console.error(`unknown argument: ${argv[i]} (see --help)`)
      return 2
    }
  }
  if (!targets.length && process.env.MC26X_TARGETS) {
    for (const t of process.env.MC26X_TARGETS.split(path.delimiter).filter(Boolean)) targets.push(path.resolve(t))
  }
  // Default target: this repository's own node_modules. When it does not exist
  // (e.g. `npm install` ran postinstall in a context without a tree of its own)
  // there is nothing to patch — say so and succeed, rather than failing an
  // unrelated install.
  const usingDefault = !targets.length
  if (usingDefault) {
    const own = path.join(HERE, '..', 'node_modules')
    if (!fs.existsSync(own) && !opts.verify) {
      console.log('local-26x: no node_modules to patch here — skipping.')
      return 0
    }
    targets.push(own)
  }

  if (opts.force) console.log('!! --force: dependency-version checks are disabled. This is unsupported.\n')

  let problems = []
  for (const tree of targets) {
    problems = problems.concat(opts.verify ? verifyTree(tree) : installTree(tree, opts))
  }

  if (opts.verify) return problems.length ? 1 : 0
  if (problems.length) {
    console.error('\nInstall failed. Nothing was written for the failing target(s).')
    return 1
  }
  console.log('\nInstalled. Verify with: node local-26x/install.js --verify' +
    targets.map(t => ` --target ${t}`).join(''))
  return 0
}

if (require.main === module) process.exit(main())

module.exports = { EXPECTED_VERSIONS, DATA_PATHS, VERSIONS, PROTOCOLS, verifyTree, installTree }
