export type Last = { at: number; model: string }
export type KeepWarm = { until: number; pings: number }

declare module 'claude-code' {
  interface PluginState {
    'cache-clock': { last: Last | null; isHidden: boolean; keepWarm: KeepWarm | null }
  }
}
