#!/usr/bin/env node
/**
 * Focused, server-independent tests for the local 26.1/26.2 support.
 *
 *   node local-26x/test/run.js
 *
 * Covers:
 *   - legacy (<= 1.21.11) update_time parsing, incl. frozen daylight cycle
 *   - 26.x multi-clock update_time, incl. extrapolation between clock updates
 *   - 26.1/26.2 version + protocol recognition (775 / 776)
 *   - 26.2 play-login onlineMode: serialize, parse back, no stream desync
 *   - installer idempotency, version rejection, and --verify mode
 *
 * Requires the installer to have been run against this repo's node_modules.
 * Exits nonzero on the first failing assertion group.
 */
const assert = require('assert')
const EventEmitter = require('events')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { execFileSync } = require('child_process')

const ROOT = path.join(__dirname, '..', '..')
const INSTALLER = path.join(ROOT, 'local-26x', 'install.js')
const TREE = path.join(ROOT, 'node_modules')
const injectTime = require(path.join(ROOT, 'lib/plugins/time.js'))

let failures = 0
let group = ''
const describe = (name) => { group = name; console.log(`\n${name}`) }
const it = (name, fn) => {
  try {
    fn()
    console.log(`  ok   ${name}`)
  } catch (e) {
    failures++
    console.log(`  FAIL ${name}\n       ${e.message.split('\n')[0]}`)
  }
}

// protodef encodes i64 as [high, low]
const i64 = (n) => [Number(BigInt.asIntN(32, BigInt(n) >> 32n)), Number(BigInt.asUintN(32, BigInt(n)))]

function makeBot () {
  const bot = new EventEmitter()
  bot._client = new EventEmitter()
  injectTime(bot)
  return bot
}
const dayClock = (totalTicks, rate = 1) => ({ clockType: 0, totalTicks, partialTick: 0, rate })
const sane = (t) => {
  for (const [k, v] of Object.entries(t)) {
    assert.ok(v !== undefined, `bot.time.${k} is undefined`)
    if (typeof v === 'number') assert.ok(!Number.isNaN(v), `bot.time.${k} is NaN`)
  }
}

// ---------------------------------------------------------------- legacy time

describe('legacy update_time (<= 1.21.11)')

it('positive time, daylight cycle running', () => {
  const bot = makeBot()
  let emitted = 0
  bot.on('time', () => emitted++)
  bot._client.emit('update_time', { age: i64(100000), time: i64(30000), tickDayTime: true })
  assert.strictEqual(bot.time.age, 100000)
  assert.strictEqual(bot.time.time, 30000)
  assert.strictEqual(bot.time.timeOfDay, 6000)
  assert.strictEqual(bot.time.day, 1)
  assert.strictEqual(bot.time.isDay, true)
  assert.strictEqual(bot.time.moonPhase, 1)
  assert.strictEqual(bot.time.doDaylightCycle, true)
  assert.strictEqual(emitted, 1)
  sane(bot.time)
})

it('negative time means a frozen daylight cycle (absolute value is used)', () => {
  const bot = makeBot()
  bot._client.emit('update_time', { age: i64(50), time: i64(-18000), tickDayTime: false })
  assert.strictEqual(bot.time.doDaylightCycle, false)
  assert.strictEqual(bot.time.time, 18000)
  assert.strictEqual(bot.time.isDay, false)
  sane(bot.time)
})

it('without tickDayTime, the cycle state is inferred from the sign', () => {
  const bot = makeBot()
  bot._client.emit('update_time', { age: i64(10), time: i64(-6000) })
  assert.strictEqual(bot.time.doDaylightCycle, false)
  assert.strictEqual(bot.time.time, 6000)
  sane(bot.time)
})

// ---------------------------------------------------------------- 26.x time

describe('26.x multi-clock update_time')

it('day clock sets the time of day', () => {
  const bot = makeBot()
  let emitted = 0
  bot.on('time', () => emitted++)
  bot._client.emit('update_time', { gameTime: i64(1000), clockUpdates: [dayClock(30000)] })
  assert.strictEqual(bot.time.age, 1000)
  assert.strictEqual(bot.time.bigAge, 1000n)
  assert.strictEqual(bot.time.time, 30000)
  assert.strictEqual(bot.time.timeOfDay, 6000)
  assert.strictEqual(bot.time.isDay, true)
  assert.strictEqual(bot.time.doDaylightCycle, true)
  assert.strictEqual(emitted, 1)
  sane(bot.time)
})

it('rate 0 reports the daylight cycle as frozen and the clock does not advance', () => {
  const bot = makeBot()
  bot._client.emit('update_time', { gameTime: i64(500), clockUpdates: [dayClock(18000, 0)] })
  assert.strictEqual(bot.time.doDaylightCycle, false)
  assert.strictEqual(bot.time.time, 18000)
  bot._client.emit('update_time', { gameTime: i64(900), clockUpdates: [] })
  assert.strictEqual(bot.time.time, 18000, 'a rate-0 clock must not drift')
  assert.strictEqual(bot.time.isDay, false)
  sane(bot.time)
})

it('time keeps advancing when later packets carry no clock update', () => {
  // This is the real 26.x behaviour: the server sends a clock entry only when
  // the clock CHANGES; in between, only gameTime moves and the client must
  // advance the day clock itself at the last known rate.
  const bot = makeBot()
  bot._client.emit('update_time', { gameTime: i64(1000), clockUpdates: [dayClock(6000)] })
  assert.strictEqual(bot.time.time, 6000)
  bot._client.emit('update_time', { gameTime: i64(1020), clockUpdates: [] })
  assert.strictEqual(bot.time.time, 6020, 'clock must advance with gameTime')
  bot._client.emit('update_time', { gameTime: i64(1100), clockUpdates: [] })
  assert.strictEqual(bot.time.time, 6100)
  assert.strictEqual(bot.time.age, 1100)
  bot._client.emit('update_time', { gameTime: i64(1200), clockUpdates: [dayClock(500)] })
  assert.strictEqual(bot.time.time, 500, 'an explicit clock update wins (e.g. /time set)')
  bot._client.emit('update_time', { gameTime: i64(1300), clockUpdates: [] })
  assert.strictEqual(bot.time.time, 600, 'extrapolation restarts from the new clock')
  sane(bot.time)
})

it('extrapolation honours a fractional rate', () => {
  const bot = makeBot()
  bot._client.emit('update_time', { gameTime: i64(0), clockUpdates: [dayClock(1000, 0.5)] })
  bot._client.emit('update_time', { gameTime: i64(100), clockUpdates: [] })
  assert.strictEqual(bot.time.time, 1050)
  sane(bot.time)
})

it('empty clockUpdates as the very first packet: no NaN, no crash', () => {
  const bot = makeBot()
  bot._client.emit('update_time', { gameTime: i64(7), clockUpdates: [] })
  assert.strictEqual(bot.time.time, 0)
  assert.strictEqual(bot.time.timeOfDay, 0)
  assert.strictEqual(bot.time.age, 7)
  sane(bot.time)
})

it('packets carrying only unrelated clock types are ignored for time of day', () => {
  const bot = makeBot()
  bot._client.emit('update_time', {
    gameTime: i64(9),
    clockUpdates: [{ clockType: 1, totalTicks: 999, partialTick: 0, rate: 1 }]
  })
  assert.strictEqual(bot.time.time, 0, 'the game clock must not drive timeOfDay')
  sane(bot.time)
})

it('missing/garbage clock fields never poison bot.time', () => {
  const bot = makeBot()
  bot._client.emit('update_time', { gameTime: i64(5), clockUpdates: [{ clockType: 0 }] })
  sane(bot.time)
  bot._client.emit('update_time', { gameTime: i64(6), clockUpdates: null })
  sane(bot.time)
  bot._client.emit('update_time', { gameTime: i64(7), clockUpdates: [{ clockType: 0, totalTicks: 100, rate: undefined }] })
  assert.strictEqual(bot.time.time, 100)
  sane(bot.time)
})

it('gameTime going backwards (unexpected ordering) does not rewind below the clock', () => {
  const bot = makeBot()
  bot._client.emit('update_time', { gameTime: i64(1000), clockUpdates: [dayClock(6000)] })
  bot._client.emit('update_time', { gameTime: i64(900), clockUpdates: [] })
  assert.strictEqual(bot.time.time, 6000)
  assert.ok(bot.time.time >= 0)
  sane(bot.time)
})

it('legacy packets still take the legacy path', () => {
  const bot = makeBot()
  bot._client.emit('update_time', { age: i64(1), time: i64(1000), tickDayTime: true })
  assert.strictEqual(bot.time.time, 1000)
  sane(bot.time)
})

// ---------------------------------------------------------------- data / protocol

describe('26.1 / 26.2 version and protocol recognition')

it('mineflayer lists 26.1 and 26.2 as tested versions', () => {
  const { testedVersions, latestSupportedVersion } = require(path.join(ROOT, 'lib/version.js'))
  assert.ok(testedVersions.includes('26.1'))
  assert.ok(testedVersions.includes('26.2'))
  assert.strictEqual(latestSupportedVersion, '26.2')
})

it('minecraft-data resolves 26.1 -> 775 and 26.2 -> 776, ordered after 1.21.11', () => {
  const mcData = require('minecraft-data')
  assert.strictEqual(mcData('26.1').version.version, 775)
  assert.strictEqual(mcData('26.2').version.version, 776)
  assert.ok(mcData('26.1').version['>']('1.21.11'))
  assert.ok(mcData('26.2').version['>']('26.1'))
})

it('26.2 carries its own registries (not aliased to an older version)', () => {
  const mcData = require('minecraft-data')('26.2')
  assert.ok(mcData.blocksByName.sulfur, '26.2-only block missing')
  assert.notStrictEqual(mcData.blocksByName.calcite.minStateId, require('minecraft-data')('26.1').blocksByName.calcite.minStateId)
})

// ---------------------------------------------------------------- loginPacket

describe('26.2 play-login onlineMode')

it('the 26.2 loginPacket fixture includes onlineMode', () => {
  const registry = require('prismarine-registry')('26.2')
  assert.ok('onlineMode' in registry.loginPacket, 'onlineMode missing — fixture is still aliased to 1.21.11')
  assert.ok(!('onlineMode' in require('prismarine-registry')('1.21.11').loginPacket), '1.21.11 must NOT have onlineMode')
})

it('26.2 login serializes, parses back, and does not desync the next packet', () => {
  const { createSerializer, createDeserializer } = require('minecraft-protocol')
  const registry = require('prismarine-registry')('26.2')
  const ser = createSerializer({ state: 'play', isServer: true, version: '26.2', customPackets: {} })
  const de = createDeserializer({ state: 'play', isServer: false, version: '26.2', customPackets: {} })

  const login = JSON.parse(JSON.stringify(registry.loginPacket))
  login.entityId = 0
  const loginBuf = ser.createPacketBuffer({ name: 'login', params: login })
  const parsed = de.parsePacketBuffer(loginBuf)
  assert.strictEqual(parsed.data.name, 'login')
  assert.strictEqual(parsed.data.params.onlineMode, login.onlineMode)
  assert.strictEqual(parsed.data.params.enforcesSecureChat, login.enforcesSecureChat)
  // The whole buffer must be consumed: a short read here is exactly the bug that
  // silently desynced the stream and hung the 26.2 chat test.
  assert.strictEqual(parsed.metadata.size, loginBuf.length, 'login packet was not fully consumed')

  // A following packet on the same stream must still parse cleanly.
  const next = ser.createPacketBuffer({ name: 'update_time', params: { gameTime: i64(1234), clockUpdates: [dayClock(6000)] } })
  const parsedNext = de.parsePacketBuffer(next)
  assert.strictEqual(parsedNext.data.name, 'update_time')
  assert.strictEqual(parsedNext.data.params.clockUpdates[0].totalTicks, 6000)
})

it('26.2 login-state success serializes with the params an nmp server sends', () => {
  // nmp's server writes uuid/username/properties; 26.2 also requires sessionId.
  // Without the installer's login.js patch this throws and no bot can log in to
  // an nmp-based 26.2 server (which is how mineflayer's own tests run).
  const { createSerializer } = require('minecraft-protocol')
  const loginJs = fs.readFileSync(path.join(TREE, 'minecraft-protocol/src/server/login.js'), 'utf8')
  assert.ok(loginJs.includes('sessionId'), 'nmp server login.js must send sessionId')
  for (const v of ['26.1', '26.2']) {
    const ser = createSerializer({ state: 'login', isServer: true, version: v, customPackets: {} })
    ser.createPacketBuffer({
      name: 'success',
      params: {
        uuid: '00000000-0000-0000-0000-000000000001',
        username: 'probe',
        properties: [],
        sessionId: '00000000-0000-0000-0000-000000000000'
      }
    })
  }
})

// ---------------------------------------------------------------- installer

describe('installer')

const runInstaller = (args, opts = {}) => {
  try {
    return { code: 0, out: execFileSync('node', [INSTALLER, ...args], { encoding: 'utf8', ...opts }) }
  } catch (e) {
    return { code: e.status, out: (e.stdout || '') + (e.stderr || '') }
  }
}

it('--verify passes on this repo\'s patched tree (exit 0)', () => {
  const r = runInstaller(['--verify', '--target', TREE])
  assert.strictEqual(r.code, 0, r.out)
  assert.ok(/READY: 26\.1 and 26\.2/.test(r.out), r.out)
})

it('is idempotent: a second install changes nothing and still verifies', () => {
  assert.strictEqual(runInstaller(['--target', TREE]).code, 0)
  assert.strictEqual(runInstaller(['--target', TREE]).code, 0)
  assert.strictEqual(runInstaller(['--verify', '--target', TREE]).code, 0)
})

it('rejects an unexpected dependency version instead of patching it', () => {
  // Build a throwaway tree whose minecraft-data claims a version we never tested.
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mc26x-'))
  const fake = path.join(tmp, 'node_modules', 'minecraft-data')
  fs.mkdirSync(fake, { recursive: true })
  fs.writeFileSync(path.join(fake, 'package.json'), JSON.stringify({ name: 'minecraft-data', version: '9.9.9' }))
  fs.mkdirSync(path.join(fake, 'minecraft-data', 'data'), { recursive: true })
  try {
    const r = runInstaller(['--target', path.join(tmp, 'node_modules')])
    assert.strictEqual(r.code, 1, 'installer must fail on an untested version')
    assert.ok(/INCOMPATIBLE/.test(r.out), r.out)
    assert.ok(/9\.9\.9.*validated against 3\.111\.0/s.test(r.out), r.out)
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

it('--verify reports an unpatched tree as not ready (exit 1)', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mc26x-'))
  fs.mkdirSync(path.join(tmp, 'node_modules'))
  try {
    const r = runInstaller(['--verify', '--target', path.join(tmp, 'node_modules')])
    assert.strictEqual(r.code, 1, 'verify must fail on an unpatched tree')
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

// ----------------------------------------------------------------

console.log(failures ? `\n${failures} test(s) FAILED` : '\nall focused tests passed')
process.exit(failures ? 1 : 0)
