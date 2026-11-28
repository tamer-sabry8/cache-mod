import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Last } from '../types'

const last = atom({ plugin: 'cache-clock', key: 'last' } as const, null)
const isHidden = atom({ plugin: 'cache-clock', key: 'isHidden' } as const, false)
const keepWarm = atom({ plugin: 'cache-clock', key: 'keepWarm' } as const, null)

// 1-hour cache-write list prices, $ per million tokens. First match wins.
// A 5-minute write costs 0.625x the 1-hour rate. Estimates, not the bill.
const WRITE_RATES: Array<[RegExp, number]> = [
  [/fable-5-1/, 20],
  [/fable/, 16],
  [/sonnet/, 4],
]

const TTL_MS = { '1h': 3_600_000, '5m': 300_000 } as const

// Colour has one meaning: the health of the cache. Green while it has time,
// amber in its last fifth, red when it is about to lapse and once it has.
// Everything else stays neutral.
// On a 1h cache: amber from 12 min to 5 min left, red under 5 min.
const AMBER_AT = 12 / 60
const RED_AT = 5 / 60
const INK = { ok: '#4ade80', glint: '#bbf7d0', warn: '#fbbf24', hot: '#f87171' } as const
const EIGHTHS = ' ▏▎▍▌▋▊▉█'
const SPINNER = '⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏'

type Phase = 'live' | 'ok' | 'low' | 'expiring' | 'cold'

const rateFor = (model: string, ttl: '1h' | '5m', override: number) => {
  const base = override > 0 ? override : WRITE_RATES.find(([re]) => re.test(model))?.[1]
  if (base === undefined) return undefined
  return ttl === '5m' && override <= 0 ? base * 0.625 : base
}

const clock = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000))
  const m = Math.floor(s / 60)
  return m >= 60
    ? `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`
    : `${m}:${String(s % 60).padStart(2, '0')}`
}

const tokens = (n: number) => (n >= 1000 ? `${Math.round(n / 1000)}k` : String(n))

const hhmm = (at: number) => {
  const d = new Date(at)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

type Cell = { ch: string; color?: string; isTrack?: boolean; isHead?: boolean; isGlint?: boolean }

// Cold is not an alarm, it is a spent clock: the whole gauge stays drawn as a
// gradient, red at both ends fading to black in the middle.
const hex = (n: number) => Math.round(n).toString(16).padStart(2, '0')
const coldGauge = (width: number): Cell[] =>
  Array.from({ length: width }, (_, i) => {
    const t = Math.abs(((i + 0.5) / width) * 2 - 1) ** 1.6
    return { ch: '█', color: `#${hex(248 * t)}${hex(113 * t)}${hex(113 * t)}` }
  })

// A gauge with eighth-cell precision. `head` marks the leading edge, which
// the urgent phases pulse; `glint` marks the one cell the calm phase lights.
const gauge = (fraction: number, width: number, tick: number, phase: Phase, isAnimated: boolean): Cell[] => {
  const exact = Math.min(1, Math.max(0, fraction)) * width
  const full = Math.floor(exact)
  const part = Math.round((exact - full) * 8)
  const filled = full + (part > 0 ? 1 : 0)
  // Calm: a slow glint travels the gauge, then rests for a few beats.
  const glintAt = phase === 'ok' && isAnimated ? Math.floor(tick / 2) % (filled + 6) : -1
  const cells: Cell[] = []
  for (let i = 0; i < width; i++) {
    const isHead = i === filled - 1
    if (i < full) cells.push({ ch: '█', isHead, isGlint: i === glintAt })
    else if (i === full && part > 0) cells.push({ ch: EIGHTHS[part] ?? '█', isHead, isGlint: i === glintAt })
    else cells.push({ ch: '─', isTrack: true })
  }
  return cells
}

// Five-cell meter for a usage window, neutral on purpose.
const meter = (percent: number) => {
  const on = Math.round(Math.min(100, Math.max(0, percent)) / 20)
  return { on, off: 5 - on }
}

let isBusy = false
let isPinging = false

const stopKeepWarm = async ($: EngineInterface, text: string) => {
  await update($, keepWarm, () => null)
  $.ui.toast(text)
}

// One ping: a tool-less fork over the transcript, sent shortly before the
// cache would lapse. It reads the cache, which restarts its lifetime.
const maybePing = async ($: EngineInterface, ttl: '1h' | '5m') => {
  const arm = await read($, keepWarm)
  if (!arm || isBusy || isPinging) return
  const now = await $.clock.now()
  if (now >= arm.until) return stopKeepWarm($, 'Keep warm ended: the window is over.')
  const state = await read($, last)
  if (!state) return
  const lapsesAt = state.at + TTL_MS[ttl]
  const margin = ttl === '1h' ? 600_000 : 60_000
  if (now < lapsesAt - margin) return
  // Pinging a cold cache would only pay to rewrite everything.
  if (now >= lapsesAt) return stopKeepWarm($, 'Keep warm stopped: the cache had already lapsed.')

  isPinging = true
  try {
    const r = await $.model.fork({
      prompt: 'Reply with the single word ok. Use no tools and answer at once without thinking it over.',
    })
    if (!r.isAnswered) return
    const served = r.usage.cache_read_input_tokens
    const wrote = r.usage.cache_creation_input_tokens
    if (wrote > 0 && wrote > served) {
      return stopKeepWarm($, 'Keep warm stopped: a ping had to rewrite the cache.')
    }
    const at = await $.clock.now()
    await update($, last, prev => ({ at, model: prev?.model ?? '' }))
    await update($, keepWarm, cur => (cur ? { ...cur, pings: cur.pings + 1 } : cur))
  } finally {
    isPinging = false
  }
}

export const register: Register = (on, options) => {
  const ttl: '1h' | '5m' = options?.cacheTtl === '5m' ? '5m' : '1h'
  const override = Number(options?.writeRatePerMTok ?? 0) || 0
  const isAnimated = options?.animate !== false
  const hours = Math.max(0.5, Number(options?.keepWarmHours ?? 4) || 4)
  let timer: { cancel: () => void } | undefined

  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'cacheclock',
      description: 'Show or hide the cache clock band',
    })
    timer?.cancel()
    timer = $.clock.every(1000, () => {
      $.ui.invalidate('ui.render')
      void maybePing($, ttl)
    })
    return next(e)
  })

  on('session.end', ($, e, next) => {
    timer?.cancel()
    return next(e)
  })

  on('command.run', { command: 'cacheclock' }, async $ => {
    const hidden = await update($, isHidden, h => !h)
    return { text: hidden ? 'Cache clock hidden.' : 'Cache clock shown.' }
  })

  // Sending a prompt reads or writes the cache, which restarts its clock.
  on('prompt.submit', async ($, e, next) => {
    isBusy = true
    const at = await $.clock.now()
    await update($, last, prev => ({ at, model: prev?.model ?? '' }))
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    if (e.agentId === undefined) isBusy = false
    const u = e.usage
    if (
      e.agentId === undefined &&
      u &&
      u.cache_read_input_tokens + u.cache_creation_input_tokens > 0
    ) {
      const at = await $.clock.now()
      const entry: Last = { at, model: u.model }
      await update($, last, () => entry)
    }
    return next(e)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const state = await read($, last)
    if (e.props.hasSurvey || state === null || (await read($, isHidden))) {
      return next(e)
    }

    const now = await $.clock.now()
    const usage = await $.session.usage()
    const arm = await read($, keepWarm)
    const { Box, Button, Text } = $.ui.resolve(e)

    const total = TTL_MS[ttl]
    const left = state.at + total - now
    const isWarm = left > 0
    const isWorking = e.props.isWorking
    const fraction = isWarm ? left / total : 0
    const tick = Math.floor(now / 1000)

    const phase: Phase = isWorking
      ? 'live'
      : !isWarm
        ? 'cold'
        : fraction <= RED_AT
          ? 'expiring'
          : fraction <= AMBER_AT
            ? 'low'
            : 'ok'

    const ctx = usage.context.tokens ?? 0
    const rate = rateFor(state.model, ttl, override)
    const rewrite = rate === undefined ? 'n/a' : `$${((ctx / 1e6) * rate).toFixed(2)}`
    const five = usage.rateLimits.find(r => r.kind === 'five_hour')
    const week = usage.rateLimits.find(r => r.kind === 'seven_day')
    const spend = usage.cost?.usd

    const columns = e.props.bodyColumns
    const width = Math.max(12, Math.min(36, columns - 44))

    // Neutral while the model works: the cache is being refreshed, nothing to judge.
    const accent: string | undefined =
      phase === 'live' || phase === 'cold'
        ? undefined
        : phase === 'ok'
          ? INK.ok
          : phase === 'low'
            ? INK.warn
            : INK.hot
    const label = { live: 'LIVE', ok: 'WARM', low: 'LOW', expiring: 'EXPIRING', cold: 'COLD' }[phase]

    // Motion, one idea per phase, all of it on the one-second beat:
    // ok       a calm glint travels the gauge (the cache is fine, so the motion is too)
    // low      the leading edge breathes, two seconds a breath
    // expiring the dot and the leading edge blink every second
    // cold     everything is still: nothing is left to draw attention to
    const isOn = tick % 2 === 0
    const glyph =
      phase === 'live' ? '◉' : phase === 'cold' ? '○' : phase === 'expiring' && isAnimated && !isOn ? '○' : '●'
    const readout = isWorking ? 'refreshing' : isWarm ? clock(left) : `lapsed ${clock(-left)} ago`
    const isCold = phase === 'cold'
    const cells = isCold ? coldGauge(width) : gauge(isWorking ? 1 : fraction, width, tick, phase, isAnimated)
    const headDim =
      isAnimated && (phase === 'low' ? tick % 4 >= 2 : phase === 'expiring' ? !isOn : false)

    const stat = (name: string, value: string) => (
      <Text>
        <Text dimColor>{name} </Text>
        <Text weight="semibold" tabular>
          {value}
        </Text>
      </Text>
    )

    const usageStat = (name: string, percent: number) => {
      const m = meter(percent)
      return (
        <Text>
          <Text dimColor>{name} </Text>
          <Text>{'▰'.repeat(m.on)}</Text>
          <Text dimColor>{'▱'.repeat(m.off)}</Text>
          <Text weight="semibold" tabular>
            {` ${Math.round(percent)}%`}
          </Text>
        </Text>
      )
    }

    const chips = [
      stat('CTX', tokens(ctx)),
      stat('REWRITE', isCold ? `${rewrite} on next message` : rewrite),
    ]
    if (five) chips.push(usageStat('5H', five.percentUsed))
    if (week && columns >= 78) chips.push(usageStat('WEEK', week.percentUsed))
    if (spend !== undefined && columns >= 92) chips.push(stat('SESSION', `$${spend.toFixed(2)}`))
    if (arm) {
      const spin = isPinging && isAnimated ? `${SPINNER[tick % SPINNER.length]} ` : ''
      chips.push(stat('KEEPING WARM', `${spin}until ${hhmm(arm.until)} · ${arm.pings} pings`))
    }

    const toggle = () =>
      update($, keepWarm, cur =>
        cur ? null : { until: now + hours * 3_600_000, pings: 0 },
      )

    return (
      <Box flexDirection="column">
        <Text>
          <Text color={accent}>▎</Text>
          <Text color={accent} weight="bold">{` ${glyph} ${label}  `}</Text>
          <Text weight="bold" tabular>
            {readout}
          </Text>
          <Text>{'  '}</Text>
          {cells.map((c, i) => (
            <Text
              key={`c${i}`}
              color={c.color ?? (c.isTrack ? undefined : c.isGlint ? INK.glint : accent)}
              dimColor={c.isTrack || (c.isHead && headDim)}
            >
              {c.ch}
            </Text>
          ))}
          <Text dimColor>{` ${ttl} cache`}</Text>
        </Text>
        <Box>
          <Text>
            <Text color={accent}>▎</Text>
            <Text> </Text>
            {chips.map((chip, i) => (
              <Text key={`s${i}`}>
                {i > 0 ? <Text dimColor>{'  │  '}</Text> : null}
                {chip}
              </Text>
            ))}
            <Text>{'   '}</Text>
          </Text>
          <Button key="keepwarm" label={arm ? 'Stop keeping warm' : 'Keep warm'} onPress={toggle} />
        </Box>
      </Box>
    )
  })
}
