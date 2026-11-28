export type Last = { at: number; model: string }

declare module 'claude-code' {
  interface PluginState {
    'cache-clock': { last: Last | null; isHidden: boolean }
  }
}
