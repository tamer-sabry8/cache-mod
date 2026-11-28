import { expect, test } from 'claude-code/testing'

const BAND = {
  plugin: 'cache-clock',
  component: 'AbovePrompt',
  props: {
    hasSurvey: false,
    isCollapsed: false,
    isWorking: false,
    maxRows: 10,
    bodyColumns: 100,
    scroll: { offset: 0, bodyRows: 10 },
    view: {},
  },
} as const

const usage = {
  startedAt: 0,
  context: { tokens: 108_000, window: 1_000_000, percent: 11 },
  rateLimits: [
    { kind: 'five_hour', percentUsed: 9 },
    { kind: 'seven_day', percentUsed: 59 },
  ],
  cost: { usd: 0.92 },
}

test('the band shows a warm cache and the stats, on every surface', async ($, on) => {
  on('session.usage', () => ({ value: usage }))
  on('clock.now', () => ({ value: 1_000_000 }))
  on('prompt.submit', (_, e) => e)

  // A prompt restarts the cache clock.
  await $.prompt.submit({ text: 'hello' } as never)

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...BAND, surface })
    expect(await ui.find({ type: 'Text', text: /WARM/ })).toBeTruthy()
    expect(await ui.find({ type: 'Text', text: /108k/ })).toBeTruthy()
    // The Keep warm button sits in the band.
    expect(await ui.find({ key: 'keepwarm' })).toBeTruthy()
    await ui.unmount()
  }
})

test('the band is quiet before the first prompt', async ($, on) => {
  on('session.usage', () => ({ value: usage }))
  on('clock.now', () => ({ value: 1_000_000 }))
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>engine</Text>
  })

  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /WARM|COLD/ })).toBeFalsy()
  await ui.unmount()
})
