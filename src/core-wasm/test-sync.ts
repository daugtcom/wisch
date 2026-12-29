import type { Awaitable } from './index'

/** Unwraps a value the WASM backend must have answered synchronously. */
export function sync<T>(value: Awaitable<T>): T {
  if (value instanceof Promise) throw new Error('expected a synchronous WASM answer')
  return value
}
