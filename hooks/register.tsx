import { atom, read, update } from 'claude-code'
import type { Register } from 'claude-code'

import type { Last } from '../types'

const last = atom({ plugin: 'cache-clock', key: 'last' } as const, null)
const isHidden = atom({ plugin: 'cache-clock', key: 'isHidden' } as const, false)

// 1-hour cache-write list prices, $ per million tokens. First match wins.
// A 5-minute write costs 0.625x the 1-hour rate. Estimates, not the bill.
const WRITE_RATES: Array<[RegExp, number]> = [
  [/fable-5-1/, 20],
  [/fable/, 16],
  [/sonnet/, 4],
]

const TTL_MS = { '1h': 3_600_000, '5m': 300_000 } as const

const INK = { ok: '#4ade80', warn: '#fbbf24', hot: '#f87171', live: '#67e8f9' } as const
const EIGHTHS = ' ▏▎▍▌▋▊▉█'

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

// The last fifth of the clock is red, the next 30% amber, the rest green.
const zone = (f: number) => (f < 0.2 ? INK.hot : f < 0.5 ? INK.warn : INK.ok)

type Cell = { ch: string; color?: string; isTrack?: boolean }

// A gauge with eighth-cell precision. Each cell keeps the colour of the time
// it stands for, so the tail turns amber and then red as the clock drains.
const gauge = (fraction: number, width: number, isLive: boolean): Cell[] => {
  const exact = Math.min(1, Math.max(0, fraction)) * width
  const full = Math.floor(exact)
  const part = Math.round((exact - full) * 8)
  const cells: Cell[] = []
  for (let i = 0; i < width; i++) {
    const color = isLive ? INK.live : zone((i + 0.5) / width)
    if (i < full) cells.push({ ch: '█', color })
    else if (i === full && part > 0) cells.push({ ch: EIGHTHS[part] ?? '█', color })
    else cells.push({ ch: '─', isTrack: true })
  }
  return cells
}

// Five-cell meter for a usage window; colour follows how close the limit is.
const meter = (percent: number) => {
  const on = Math.round(Math.min(100, Math.max(0, percent)) / 20)
  const color = percent >= 85 ? INK.hot : percent >= 60 ? INK.warn : INK.ok
  return { on, off: 5 - on, color }
}

export const register: Register = (on, options) => {
  const ttl: '1h' | '5m' = options?.cacheTtl === '5m' ? '5m' : '1h'
  const override = Number(options?.writeRatePerMTok ?? 0) || 0
  let timer: { cancel: () => void } | undefined

  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'cacheclock',
      description: 'Show or hide the cache clock band',
    })
    timer?.cancel()
    timer = $.clock.every(1000, () => $.ui.invalidate('ui.render'))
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
    const at = await $.clock.now()
    await update($, last, prev => ({ at, model: prev?.model ?? '' }))
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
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
    const { Box, Text } = $.ui.resolve(e)

    const total = TTL_MS[ttl]
    const left = state.at + total - now
    const isWarm = left > 0
    const isWorking = e.props.isWorking
    const fraction = isWarm ? left / total : 0

    const ctx = usage.context.tokens ?? 0
    const rate = rateFor(state.model, ttl, override)
    const rewrite = rate === undefined ? 'n/a' : `$${((ctx / 1e6) * rate).toFixed(2)}`
    const five = usage.rateLimits.find(r => r.kind === 'five_hour')
    const week = usage.rateLimits.find(r => r.kind === 'seven_day')
    const spend = usage.cost?.usd

    const columns = e.props.bodyColumns
    const width = Math.max(12, Math.min(36, columns - 44))
    const accent = isWorking ? INK.live : isWarm ? zone(fraction) : INK.hot
    const label = isWorking ? 'LIVE' : isWarm ? 'WARM' : 'COLD'
    const glyph = isWorking ? '◉' : isWarm ? '●' : '○'
    const readout = isWorking ? 'refreshing' : isWarm ? clock(left) : `lapsed ${clock(-left)} ago`
    const cells = gauge(isWorking ? 1 : fraction, width, isWorking)
    const isCold = !isWarm && !isWorking

    const stat = (name: string, value: string, color?: string) => (
      <Text>
        <Text dimColor>{name} </Text>
        <Text color={color} weight="semibold" tabular>
          {value}
        </Text>
      </Text>
    )

    const usageStat = (name: string, percent: number) => {
      const m = meter(percent)
      return (
        <Text>
          <Text dimColor>{name} </Text>
          <Text color={m.color}>{'▰'.repeat(m.on)}</Text>
          <Text dimColor>{'▱'.repeat(m.off)}</Text>
          <Text color={m.color} weight="semibold" tabular>
            {` ${Math.round(percent)}%`}
          </Text>
        </Text>
      )
    }

    const chips = [
      stat('CTX', tokens(ctx)),
      stat('REWRITE', isCold ? `${rewrite} on next message` : rewrite, isCold ? INK.hot : undefined),
    ]
    if (five) chips.push(usageStat('5H', five.percentUsed))
    if (week && columns >= 78) chips.push(usageStat('WEEK', week.percentUsed))
    if (spend !== undefined && columns >= 92) chips.push(stat('SESSION', `$${spend.toFixed(2)}`))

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
            <Text key={`c${i}`} color={c.color} dimColor={c.isTrack}>
              {c.ch}
            </Text>
          ))}
          <Text dimColor>{` ${ttl} cache`}</Text>
        </Text>
        <Text>
          <Text color={accent}>▎</Text>
          <Text> </Text>
          {chips.map((chip, i) => (
            <Text key={`s${i}`}>
              {i > 0 ? <Text dimColor>{'  │  '}</Text> : null}
              {chip}
            </Text>
          ))}
        </Text>
      </Box>
    )
  })
}
