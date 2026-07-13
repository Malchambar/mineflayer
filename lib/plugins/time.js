module.exports = inject

// 26.1+ replaced the single day-time field with a set of independently ticking
// clocks. Clock 0 is the day-time clock; clock 1 mirrors the world's game time.
const DAY_CLOCK = 0

function inject (bot) {
  bot.time = {
    doDaylightCycle: null,
    bigTime: null,
    time: null,
    timeOfDay: null,
    day: null,
    isDay: null,
    moonPhase: null,
    bigAge: null,
    age: null
  }

  // Last day-clock state seen on 26.x, with the game time it arrived at. The
  // server only sends a clock entry when the clock *changes*, so between updates
  // the client has to advance the clock itself at the last known rate.
  let dayClock = null

  bot._client.on('update_time', (packet) => {
    if (packet.gameTime !== undefined) {
      updateFromClocks(packet)
    } else {
      updateFromLegacy(packet)
    }
    bot.emit('time')
  })

  function updateFromClocks (packet) {
    const age = longToBigInt(packet.gameTime)
    const updates = Array.isArray(packet.clockUpdates) ? packet.clockUpdates : []
    const update = updates.find(c => c && c.clockType === DAY_CLOCK)
    if (update) {
      const totalTicks = toBigInt(update.totalTicks)
      if (totalTicks !== null) {
        dayClock = {
          totalTicks,
          rate: Number.isFinite(update.rate) ? update.rate : 1,
          age
        }
      }
    }

    let time = dayClock ? extrapolate(dayClock, age) : 0n
    if (time < 0n) time = 0n
    // rate 0 means the day clock is standing still. The reverse does not hold:
    // Paper 26.x does not resend the clock when doDaylightCycle is switched off,
    // so a `true` here only means "no frozen clock has been announced".
    const doDaylightCycle = dayClock ? dayClock.rate !== 0 : bot.time.doDaylightCycle

    apply(time, age, doDaylightCycle)
  }

  function updateFromLegacy (packet) {
    const time = longToBigInt(packet.time)
    const age = longToBigInt(packet.age)
    const doDaylightCycle = packet.tickDayTime !== undefined ? !!packet.tickDayTime : time >= 0n
    // When doDaylightCycle is false, we need to take the absolute value of time
    const finalTime = doDaylightCycle ? time : (time < 0n ? -time : time)

    apply(finalTime, age, doDaylightCycle)
  }

  function apply (time, age, doDaylightCycle) {
    bot.time.doDaylightCycle = doDaylightCycle
    bot.time.bigTime = time
    bot.time.time = Number(time)
    bot.time.timeOfDay = bot.time.time % 24000
    bot.time.day = Math.floor(bot.time.time / 24000)
    bot.time.isDay = bot.time.timeOfDay >= 0 && bot.time.timeOfDay < 13000
    bot.time.moonPhase = bot.time.day % 8
    bot.time.bigAge = age
    bot.time.age = Number(age)
  }
}

// Day time now = the announced tick count, advanced at the clock's rate by the
// game time that has passed since the announcement.
function extrapolate (clock, age) {
  const elapsed = age - clock.age
  if (elapsed <= 0n) return clock.totalTicks
  return clock.totalTicks + BigInt(Math.round(clock.rate * Number(elapsed)))
}

function toBigInt (value) {
  if (typeof value === 'bigint') return BigInt.asIntN(64, value)
  if (Array.isArray(value)) return longToBigInt(value)
  if (Number.isFinite(value)) return BigInt.asIntN(64, BigInt(Math.trunc(value)))
  return null
}

function longToBigInt (arr) {
  if (!Array.isArray(arr)) return toBigInt(arr) ?? 0n
  return BigInt.asIntN(64, (BigInt(arr[0]) << 32n)) | BigInt(arr[1])
}
