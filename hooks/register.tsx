import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type {
  WatchBreakdown,
  WatchCategory,
  WatchContext,
  WatchTotals,
  WatchTurn,
} from '../types'

// ---------------------------------------------------------------------------
// CONFIG — everything tunable lives here. Each field is also a row in the
// config menu (plugin.json's userConfig), and a value set there wins over the
// default below, so nobody has to edit this file to change a threshold.
// ---------------------------------------------------------------------------
const CONFIG = {
  /** Context % at which the colour turns amber. Below it, green. */
  amberAt: 60,
  /** Context % at which the colour turns red. */
  redAt: 85,
  /** Context % marks that raise a toast, once each per session. */
  alertAt: [75, 90],
  /** How many recent turns the pane lists. */
  turnsShown: 10,
  /** Open the pane when a session starts. */
  openPaneOnStart: true,
  /** Show the context entry in the status line. */
  showStatusLine: true,
  /** Pane title, and the id it is opened under. */
  paneTitle: 'Token watch',
  /** Slash command that reopens the pane. */
  commandName: 'tokens',
  /**
   * How stale the context breakdown may get before the pane re-reads it, in ms.
   * The read is local-estimate only ('summary'), so it sends no API request.
   */
  breakdownMaxAgeMs: 15_000,
  /** How many turns the "turns left" estimate averages over. */
  estimateOverTurns: 5,
}

const PANE = 'token-watch'
const SHAPE = 'token-watch-1'

const turns = atom({ plugin: 'token-watch', key: 'turns' } as const, [] as WatchTurn[], {
  shape: SHAPE,
})
const ctx = atom({ plugin: 'token-watch', key: 'ctx' } as const, null as WatchContext | null, {
  shape: SHAPE,
})
const totals = atom(
  { plugin: 'token-watch', key: 'totals' } as const,
  { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, turns: 0 } as WatchTotals,
  { shape: SHAPE },
)
const alerted = atom({ plugin: 'token-watch', key: 'alerted' } as const, [] as number[], {
  shape: SHAPE,
})
const breakdown = atom(
  { plugin: 'token-watch', key: 'breakdown' } as const,
  null as WatchBreakdown | null,
  { shape: SHAPE },
)

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** `84k`, `1.2M`, `512`. */
const short = (n: number): string => {
  if (!Number.isFinite(n)) return '—'
  if (Math.abs(n) >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`
  if (Math.abs(n) >= 1_000) return `${Math.round(n / 1_000)}k`

  return `${Math.round(n)}`
}

type Level = 'green' | 'amber' | 'red'

const levelOf = (percent: number, cfg: typeof CONFIG): Level =>
  percent > cfg.redAt ? 'red' : percent >= cfg.amberAt ? 'amber' : 'green'

/** Theme keys, so the bar reads right in any look, light or dark. */
const colorOf = (level: Level) =>
  level === 'red' ? 'error' : level === 'amber' ? 'warning' : 'success'

const dotOf = (level: Level) => (level === 'red' ? '●' : level === 'amber' ? '◐' : '○')

/** Merges the config menu's values over CONFIG. */
const settle = (options: Record<string, unknown> | undefined) => {
  const num = (key: string, fallback: number) => {
    const v = options?.[key]

    return typeof v === 'number' && Number.isFinite(v) ? v : fallback
  }
  const bool = (key: string, fallback: boolean) => {
    const v = options?.[key]

    return typeof v === 'boolean' ? v : fallback
  }
  const marks = () => {
    const v = options?.alertAt

    if (typeof v !== 'string') return [...CONFIG.alertAt]
    const parsed = v
      .split(',')
      .map(one => Number(one.trim()))
      .filter(one => Number.isFinite(one) && one > 0 && one <= 100)

    return parsed.length > 0 ? parsed : [...CONFIG.alertAt]
  }

  return {
    ...CONFIG,
    amberAt: num('amberAt', CONFIG.amberAt),
    redAt: num('redAt', CONFIG.redAt),
    turnsShown: Math.max(1, Math.round(num('turnsShown', CONFIG.turnsShown))),
    openPaneOnStart: bool('openPaneOnStart', CONFIG.openPaneOnStart),
    showStatusLine: bool('showStatusLine', CONFIG.showStatusLine),
    alertAt: marks(),
  }
}

/** Rows of the /context breakdown worth showing: what the context is spent on. */
const categoriesOf = (rows: readonly { kind?: string; name?: string; tokens?: number }[]) =>
  rows
    .filter(row => row.kind !== 'free' && row.kind !== 'buffer' && (row.tokens ?? 0) > 0)
    .map(row => ({ name: row.name ?? row.kind ?? 'unknown', tokens: row.tokens ?? 0 }))
    .sort((a, b) => b.tokens - a.tokens) as WatchCategory[]

type Settled = ReturnType<typeof settle>

/** Draws the status line from the newest reading plus the session total. */
async function paintStatus($: EngineInterface, cfg: Settled): Promise<void> {
  if (!cfg.showStatusLine) return

  const c = await read($, ctx)

  if (c === null) return

  const t = await read($, totals)
  const parts: string[] = []

  if (c.percent !== undefined && c.tokens !== undefined) {
    const level = levelOf(c.percent, cfg)
    parts.push(`${dotOf(level)} Ctx ${short(c.tokens)}/${short(c.window)} \u00b7 ${c.percent}%`)
  } else {
    parts.push(`\u25cb Ctx \u2014/${short(c.window)}`)
  }
  if (c.model) parts.push(c.model)
  if (t.turns > 0) parts.push(`\u03a3 ${short(t.input + t.output + t.cacheRead + t.cacheWrite)}`)

  $.ui.status(parts.join(' \u00b7 '))
}

/**
 * Reads the /context breakdown when the cached one is stale. `summary` counts
 * locally and sends no API request, so this costs nothing but a little work.
 */
async function refreshBreakdown(
  $: EngineInterface,
  cfg: Settled,
  force = false,
): Promise<WatchBreakdown | null> {
  const now = await $.clock.now()
  const held = await read($, breakdown)

  if (!force && held !== null && now - held.readAt < cfg.breakdownMaxAgeMs) return held

  // The breakdown is the one nice-to-have here. If it cannot be read, the
  // status line, the per-turn rows and the alerts must carry on regardless.
  let b: Awaited<ReturnType<typeof $.session.usage>>['context']['breakdown']

  try {
    b = (await $.session.usage({ breakdown: 'summary' })).context?.breakdown
  } catch {
    return held
  }

  if (!b) return held

  const next: WatchBreakdown = {
    categories: categoriesOf(b.categories ?? []),
    totalTokens: b.totalTokens,
    maxTokens: b.rawMaxTokens,
    readAt: now,
    isEstimate: true,
  }

  await update($, breakdown, () => next)

  const label = b.model

  if (label) {
    await update($, ctx, one => (one === null ? one : { ...one, model: label }))
  }

  return next
}

export const register: Register = (on, options) => {
  const cfg = settle(options as Record<string, unknown> | undefined)

  // -- the live feed. The engine raises this when a figure moves, so there is
  // -- no timer and no polling of our own.
  on('session.measure', async ($, e, next) => {
    if (!e.changed.includes('context')) return next(e)

    const held = await read($, ctx)
    const reading: WatchContext = {
      tokens: e.context.tokens,
      window: e.context.window,
      percent: e.context.percent,
      model: held?.model,
    }

    await update($, ctx, () => reading)
    await paintStatus($, cfg)
    // Keep the breakdown cache warm here, not in the render hook: drawing is
    // pure, so a pane may read state but never write it.
    await refreshBreakdown($, cfg)

    // Alerts: once per mark per session.
    const percent = reading.percent

    if (percent !== undefined) {
      const fired = await read($, alerted)
      const due = cfg.alertAt
        .filter(mark => percent >= mark && !fired.includes(mark))
        .sort((a, b) => b - a)

      const mark = due[0]

      if (mark !== undefined) {
        await update($, alerted, list => [...new Set([...list, ...due])])
        $.ui.toast(
          `Context at ${percent}% of ${short(reading.window)} — consider /compact, or start a fresh session.`,
          { timeoutMs: mark >= 90 ? 12_000 : 8_000 },
        )
      }
    }

    return next(e)
  })

  // -- per-turn figures, as the API reported them. Main loop only.
  on('turn.complete', async ($, e, next) => {
    if (e.agentId !== undefined || !e.usage) return next(e)

    const u = e.usage
    const c = await read($, ctx)
    const t = await read($, totals)
    const n = t.turns + 1
    const turn: WatchTurn = {
      n,
      input: u.input_tokens,
      output: u.output_tokens,
      cacheRead: u.cache_read_input_tokens,
      cacheWrite: u.cache_creation_input_tokens,
      ctxAfter: c?.tokens,
    }

    await update($, turns, list => [...list, turn].slice(-200))
    await update($, totals, held => ({
      input: held.input + turn.input,
      output: held.output + turn.output,
      cacheRead: held.cacheRead + turn.cacheRead,
      cacheWrite: held.cacheWrite + turn.cacheWrite,
      turns: n,
    }))
    if (u.model && c) {
      await update($, ctx, held => (held === null ? held : { ...held, model: held.model ?? u.model }))
    }
    await paintStatus($, cfg)

    return next(e)
  })

  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: cfg.commandName,
      description: 'Open the token and context usage pane',
    })
    if (cfg.openPaneOnStart) void $.ui.open({ id: PANE, title: cfg.paneTitle })

    return next(e)
  })

  on('command.run', { command: cfg.commandName }, async $ => {
    const placed = await $.ui.open({ id: PANE, title: cfg.paneTitle })
    await refreshBreakdown($, cfg, true)

    return {
      text: placed.isPlaced
        ? `${cfg.paneTitle} pane opened.`
        : `${cfg.paneTitle} is waiting for room to draw (${'reason' in placed ? placed.reason : 'no surface'}).`,
    }
  })

  // -- the pane
  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text } = $.ui.resolve(e)
    const c = await read($, ctx)
    const list = await read($, turns)
    const t = await read($, totals)
    const b = await read($, breakdown)
    const isGlance = e.props.placement === 'widget'

    if (c === null) {
      return (
        <Box flexDirection="column">
          <Text dimColor>No reading yet — the first response of the window sets it.</Text>
        </Box>
      )
    }

    const percent = c.percent ?? 0
    const level = levelOf(percent, cfg)
    const color = colorOf(level)
    const filled = Math.max(0, Math.min(100, Math.round(percent)))

    // Turns left: context still free over the average growth per recent turn.
    const withCtx = list.filter(one => one.ctxAfter !== undefined)
    const span = withCtx.slice(-(cfg.estimateOverTurns + 1))
    const first = span[0]
    const last = span[span.length - 1]
    const growth =
      span.length >= 2 && first?.ctxAfter !== undefined && last?.ctxAfter !== undefined
        ? (last.ctxAfter - first.ctxAfter) / (span.length - 1)
        : 0
    const free = Math.max(0, c.window - (c.tokens ?? 0))
    const turnsLeft = growth > 0 ? Math.floor(free / growth) : null

    const bar = (
      <Box backgroundColor="promptBorder" width="100%" height={1}>
        <Box backgroundColor={color} width={`${filled}%`} height={1} />
      </Box>
    )

    const header = (
      <Box flexDirection="column" gap="sm">
        <Box justifyContent="space-between">
          <Text color={color} bold>
            {short(c.tokens ?? 0)} / {short(c.window)} · {percent}%
          </Text>
          <Text dimColor>{c.model ?? ''}</Text>
        </Box>
        {bar}
      </Box>
    )

    if (isGlance) return header

    const shown = list.slice(-cfg.turnsShown).reverse()

    return (
      <Box flexDirection="column" gap="md">
        {header}

        <Box flexDirection="column">
          <Text bold>Session totals</Text>
          <Text dimColor>
            in {short(t.input)} · out {short(t.output)} · cache read {short(t.cacheRead)} · cache
            write {short(t.cacheWrite)}
          </Text>
          <Text dimColor>
            {t.turns} turn{t.turns === 1 ? '' : 's'} · {short(t.input + t.output + t.cacheRead + t.cacheWrite)} tokens
            {turnsLeft !== null
              ? ` · ~${turnsLeft} turn${turnsLeft === 1 ? '' : 's'} of room left (estimate)`
              : ''}
          </Text>
        </Box>

        <Box flexDirection="column">
          <Text bold>Last {shown.length} turn{shown.length === 1 ? '' : 's'}</Text>
          {shown.length === 0 && <Text dimColor>No turn has reported usage yet.</Text>}
          {shown.map(turn => (
            <Text dimColor>
              #{turn.n}  in {short(turn.input)}  out {short(turn.output)}  cache{' '}
              {short(turn.cacheRead)}r/{short(turn.cacheWrite)}w
            </Text>
          ))}
        </Box>

        {b !== null && (
          <Box flexDirection="column">
            <Text bold>What is holding the context</Text>
            {b.categories.slice(0, 8).map(row => (
              <Text dimColor>
                {row.name} — {short(row.tokens)} (
                {Math.round((row.tokens / Math.max(1, b.maxTokens)) * 100)}%)
              </Text>
            ))}
            <Text dimColor>Category figures are the engine's estimates, as /context counts them.</Text>
          </Box>
        )}
      </Box>
    )
  })
}
