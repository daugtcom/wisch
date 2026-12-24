import { createRustEngine } from 'virtual:wisch-rust-engine'
import type { StorageProvider } from '../core/storage/provider'
import { createRenderer } from '../render'
import { createPreview } from '../render/preview'
import { createRustPreview, type RustEngine } from '../render/rust/preview'

let renderer: ReturnType<typeof createRenderer> | undefined
let preview: ReturnType<typeof createPreview> | undefined

let progress: number | undefined
const listeners = new Set<() => void>()
export const compilerProgress = {
  read: () => progress,
  subscribe(listener: () => void) {
    listeners.add(listener)
    return () => listeners.delete(listener)
  },
}

/** One Typst worker and one PDF.js worker for the whole tab, started on first use. */
export function renderingWorkers() {
  renderer ??= createRenderer(percent => {
    progress = percent
    for (const listener of listeners) listener()
  })
  preview ??= createPreview()
  return { renderer, preview }
}

let rust: RustEngine | undefined
const rustPreviews = new WeakMap<StorageProvider, ReturnType<typeof createRustPreview>>()

/**
 * The experimental Rust preview of a workspace: only in builds that include
 * the engine, and only after `localStorage.setItem('wisch:engine', 'rust')`,
 * so both engines can be compared in one build.
 */
export function rustPreview(provider: StorageProvider) {
  if (!createRustEngine || localStorage.getItem('wisch:engine') !== 'rust') return undefined
  let render = rustPreviews.get(provider)
  if (!render) {
    rust ??= createRustEngine()
    render = createRustPreview(rust, provider)
    rustPreviews.set(provider, render)
  }
  return render
}
