/** The wasm-bindgen glue of a module built with `--experimental-reset-state-function`. */
export interface Glue {
  default(input: { module_or_path: string }): Promise<unknown>
  // oxlint-disable-next-line no-underscore-dangle -- wasm-bindgen's name
  __wbg_reset_state(): void
}

/**
 * Loads a main-thread WASM module once and returns how to call into it.
 *
 * The module aborts on panic, so an exception thrown through it (a trap or a
 * stack overflow) leaves its memory in an unknown state. The instance is then
 * replaced by a fresh one and the exception passed on. Errors the Rust code
 * returns are strings and keep the instance.
 *
 * Only synchronous exports are safe so far: replacing the instance would leave
 * a promise of an async export pending for ever.
 */
export function wasmModule(glue: Glue, url: string) {
  let loading: Promise<void> | undefined

  function guard<T>(call: () => T): T {
    try {
      return call()
    } catch (error) {
      // oxlint-disable-next-line no-underscore-dangle -- wasm-bindgen's name
      if (typeof error !== 'string') glue.__wbg_reset_state()
      throw error
    }
  }

  return {
    /** Resolves once calls can be made. A failed download is tried again. */
    load(): Promise<void> {
      loading ??= glue.default({ module_or_path: url }).then(() => {}, error => {
        loading = undefined
        throw new Error(`The Wisch core could not be loaded: ${error instanceof Error ? error.message : String(error)}`)
      })
      return loading
    },
    guard,
  }
}
