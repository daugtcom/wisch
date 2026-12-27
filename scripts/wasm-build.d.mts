export type WasmVariant = 'engine' | 'light' | 'contract'
export const wasmPackage: string
export const wasmModules: Record<WasmVariant, { out: string; name: string }>
export function buildWasmModule(variant: WasmVariant): void
export function buildWasm(): void
