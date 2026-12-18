import { expect, test } from 'claude-code/testing'

const PANE = {
  plugin: 'token-watch',
  component: 'Pane',
  requestId: 'token-watch',
  props: {
    title: 'Token watch',
    isFocused: false,
    bodyColumns: 48,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 24 },
    view: {},
  },
} as const

const measure = (tokens: number, window = 200_000) => ({
  context: { tokens, window, percent: Math.round((tokens / window) * 100) },
  rateLimits: [],
  changed: ['context' as const],
})

const usage = (input: number, output: number, read_ = 0, write = 0) => ({
  input_tokens: input,
  output_tokens: output,
  cache_read_input_tokens: read_,
  cache_creation_input_tokens: write,
  model: 'claude-opus-5',
})

test('the status line carries tokens, percent and the session total', async ($, on) => {
  const lines: (string | undefined)[] = []

  on('clock.now', () => ({ value: 1_000_000 }))
  on('ui.status', (_, e) => {
    lines.push(e.text)

    return { value: undefined }
  })
  on('session.measure', (_, e) => ({ changed: e.changed }))
  on('turn.complete', (_, e) => ({ text: '', usage: e.usage }))

  await $.session.measure(measure(84_000))
  expect(lines.at(-1)).toContain('Ctx 84k/200k')
  expect(lines.at(-1)).toContain('42%')

  await $.turn.complete({
    turnId: 't1',
    reason: 'answer',
    answer: 'ok',
    durationMs: 1000,
    isAborted: false,
    usage: usage(1_000, 500, 60_000, 2_000),
  })
  // Real counts, summed: 1000 + 500 + 60000 + 2000 = 63.5k
  expect(lines.at(-1)).toContain('64k')
})

test('each alert mark fires once per session', async ($, on) => {
  const toasts: (string | undefined)[] = []

  on('clock.now', () => ({ value: 1_000_000 }))
  on('ui.status', () => ({ value: undefined }))
  on('ui.toast', (_, e) => {
    toasts.push(e.text)

    return { value: undefined }
  })
  on('session.measure', (_, e) => ({ changed: e.changed }))
  // No session.usage stub here on purpose: the breakdown is unavailable, and
  // the status line and the alerts must still work.

  await $.session.measure(measure(100_000)) // 50% — quiet
  expect(toasts.length).toBe(0)

  await $.session.measure(measure(152_000)) // 76% — crosses 75
  expect(toasts.length).toBe(1)
  expect(toasts[0]).toContain('76%')

  await $.session.measure(measure(156_000)) // 78% — same band, no repeat
  expect(toasts.length).toBe(1)

  await $.session.measure(measure(184_000)) // 92% — crosses 90
  expect(toasts.length).toBe(2)

  await $.session.measure(measure(190_000)) // 95% — both already fired
  expect(toasts.length).toBe(2)
})

test('the pane shows the bar, the totals and the per-turn rows', async ($, on) => {
  on('clock.now', () => ({ value: 1_000_000 }))
  on('ui.status', () => ({ value: undefined }))
  on('session.measure', (_, e) => ({ changed: e.changed }))
  on('turn.complete', (_, e) => ({ text: '', usage: e.usage }))
  on('session.usage', () => ({
    value: {
      startedAt: 0,
      rateLimits: [],
      context: {
        tokens: 84_000,
        window: 200_000,
        percent: 42,
        breakdown: {
          categories: [
            { name: 'System prompt', tokens: 3_000, kind: 'used', color: 'text', isDeferred: false },
            { name: 'System tools', tokens: 12_000, kind: 'used', color: 'text', isDeferred: false },
            { name: 'Messages', tokens: 69_000, kind: 'used', color: 'text', isDeferred: false },
            { name: 'Free space', tokens: 116_000, kind: 'free', color: 'text', isDeferred: false },
          ],
          totalTokens: 84_000,
          maxTokens: 200_000,
          rawMaxTokens: 200_000,
          percentage: 42,
          gridRows: [],
          model: 'Opus 5',
          memoryFiles: [],
          mcpTools: [],
          agents: [],
          isAutoCompactEnabled: true,
          apiUsage: null,
          autocompactSource: 'model-default',
        },
      },
    },
  }))

  await $.session.measure(measure(84_000))
  await $.turn.complete({
    turnId: 't1',
    reason: 'answer',
    answer: 'ok',
    durationMs: 1000,
    isAborted: false,
    usage: usage(1_200, 800, 50_000, 1_000),
  })

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })

    expect((await ui.find({ type: 'Text', text: /84k \/ 200k/ }))?.text).toContain('42%')
    expect(await ui.find({ type: 'Text', text: /Session totals/ })).toBeTruthy()
    expect(await ui.find({ type: 'Text', text: /#1/ })).toBeTruthy()
    // The breakdown, largest first, and labelled as an estimate.
    expect(await ui.find({ type: 'Text', text: /Messages — 69k/ })).toBeTruthy()
    expect(await ui.find({ type: 'Text', text: /estimates/ })).toBeTruthy()
    await ui.unmount()
  }
})

test("a subagent's turn is left out of the main-loop figures", async ($, on) => {
  on('clock.now', () => ({ value: 1_000_000 }))
  on('ui.status', () => ({ value: undefined }))
  on('session.measure', (_, e) => ({ changed: e.changed }))
  on('turn.complete', (_, e) => ({ text: '', usage: e.usage }))
  on('session.usage', () => ({
    value: { startedAt: 0, rateLimits: [], context: { tokens: 10_000, window: 200_000, percent: 5 } },
  }))

  await $.session.measure(measure(10_000))
  await $.turn.complete({
    turnId: 'a1',
    reason: 'answer',
    answer: 'ok',
    durationMs: 1000,
    isAborted: false,
    agentId: 'sub-1',
    usage: usage(9_000, 9_000),
  })

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })

  expect(await ui.find({ type: 'Text', text: /No turn has reported usage yet/ })).toBeTruthy()
  await ui.unmount()
})
