import { appendFileSync } from 'node:fs'
import { expect, vi } from 'vitest'
vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 21, 12) })
const seen = new Set()
const clean = (_, v) => {
  if (v instanceof Map) return Object.fromEntries(v)
  if (v instanceof Uint8Array) return v.length > 4096 ? { base64: Buffer.from(v).toString('base64') } : [...v]
  return v
}
globalThis.recordCall = (name, fn, args) => {
  const { currentTestName: test } = expect.getState()
  if (!test) return fn(...args)
  const inputs = [...args]
  if (name === 'setFieldValue' && inputs[2] === undefined) inputs.pop()
  if (name === 'resolveSettings') {
    const [input] = args
    const references = {}
    inputs[0] = { ...input, index: references }
    args[0] = {
      ...input,
      index: { resolve: (kind, id) => (references[`${kind}:${id}`] = input.index.resolve(kind, id)) },
      readProfileSuggestedTheme: id => (inputs[0].suggested = input.readProfileSuggestedTheme(id)),
    }
  }
  if (name === 'resolveRenderAssets') {
    const [provider] = args
    inputs[0] = {}
    args[0] = { ...provider, read: async path => {
      const read = await provider.read(path)
      inputs[0][path] = read
      return read
    } }
  }
  if (name === 'fillPlaceholders') {
    // Own data properties only: never invoke the getter in the sandbox test.
    const data = Object.fromEntries(Object.entries(Object.getOwnPropertyDescriptors(args[1].data))
      .filter(([, d]) => 'value' in d && typeof d.value !== 'function')
      .map(([k, d]) => [k, d.value ?? null]))
    if (test.includes('getters')) data.nested = {}
    inputs[1] = { ...args[1], data }
  }
  const record = result => {
    let expected = result
    if (name === 'parseDocument') expected = { ...result, yamlDocument: undefined }
    const line = JSON.stringify({ test, name, inputs, expected }, clean)
    if (!seen.has(line)) appendFileSync('fixtures/core/calls.jsonl', line + '\n')
    seen.add(line)
    return result
  }
  const result = fn(...args)
  return result instanceof Promise ? result.then(record) : record(result)
}
