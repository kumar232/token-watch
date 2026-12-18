/** One main-loop turn's real token counts, as the API reported them. */
export type WatchTurn = {
  /** 1-based turn number within this session. */
  n: number
  /** Uncached input tokens. */
  input: number
  /** Generated tokens. */
  output: number
  /** Input tokens the prompt cache served. */
  cacheRead: number
  /** Input tokens written to the prompt cache. */
  cacheWrite: number
  /** Context fill in tokens right after the turn, when a reading existed. */
  ctxAfter?: number
}

/** The live context reading, straight from `$.session.usage()`. */
export type WatchContext = {
  /** Input tokens the last response was answered over. Absent before the first. */
  tokens?: number
  /** The model's context window in tokens. */
  window: number
  /** tokens over window, whole percent. */
  percent?: number
  /** The model as /model shows it, once a reading has named one. */
  model?: string
}

/** Session totals, summed from real per-turn usage. */
export type WatchTotals = {
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
  turns: number
}

/** One row of the /context breakdown. Token counts are the engine's estimates. */
export type WatchCategory = { name: string; tokens: number }

/** The cached breakdown: what is taking up the context right now. */
export type WatchBreakdown = {
  /** Category rows, largest first, free space and buffer dropped. */
  categories: WatchCategory[]
  /** Tokens in use as the breakdown counts them. */
  totalTokens: number
  /** The window the breakdown measured against. */
  maxTokens: number
  /** When it was read, in `$.clock.now()` ms. */
  readAt: number
  /** True when every figure in it is a local estimate rather than counted. */
  isEstimate: boolean
}

declare module 'claude-code' {
  interface PluginState {
    'token-watch': {
      turns: Shaped<WatchTurn[]>
      ctx: Shaped<WatchContext | null>
      totals: Shaped<WatchTotals>
      alerted: Shaped<number[]>
      breakdown: Shaped<WatchBreakdown | null>
    }
  }
}
