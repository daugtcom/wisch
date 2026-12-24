import { createRustEngine } from 'virtual:wisch-rust-engine'
import type { StorageProvider } from '../core/storage/provider'
import type { WorkspaceIndex } from '../core/workspace'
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

function reportProgress(percent: number) {
  progress = percent
  for (const listener of listeners) listener()
}

/** One Typst worker and one PDF.js worker for the whole tab, started on first use. */
export function renderingWorkers() {
  renderer ??= createRenderer(reportProgress)
  preview ??= createPreview()
  return { renderer, preview }
}

let rust: RustEngine | undefined
const rustPreviews = new WeakMap<StorageProvider, ReturnType<typeof createRustPreview>>()

/**
 * Whether the experimental Rust engine renders: only in builds that include
 * it, and only after `localStorage.setItem('wisch:engine', 'rust')`, so both
 * engines can be compared in one build.
 */
export function rustSelected() {
  return Boolean(createRustEngine) && typeof localStorage !== 'undefined' && localStorage.getItem('wisch:engine') === 'rust'
}

/** The Rust preview of a workspace, if that engine is selected. */
export function rustPreview(provider: StorageProvider, index: WorkspaceIndex) {
  if (!rustSelected()) return undefined
  let render = rustPreviews.get(provider)
  if (!render) {
    rust ??= createRustEngine!(reportProgress)
    render = createRustPreview(rust, provider, () => index.files.map(file => file.path))
    rustPreviews.set(provider, render)
  }
  return render
}
