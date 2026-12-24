import { describe, expect, it, vi } from 'vitest'
import type { TypstProject } from '../../core/pipeline'
import type { FinishedOutput } from './preview'
import { rustSentRender } from './sent'

const request = { path: 'offer.md', source: '# Offer', locale: 'en' }
const pdf = (text: string) => new TextEncoder().encode(text)
const project = {} as TypstProject

function engine(canExport: boolean) {
  const output: FinishedOutput = {
    missing: [], read: [], ms: 1, pdf: pdf('new'),
    report: {
      diagnostics: [], canExport, settings: { theme: 'classic', layout: 'plain' },
      blocking: canExport ? [] : [{ severity: 'error', code: 'invalid-template', message: 'Use `upper`.', source: 'placeholder' }],
    },
  }
  return vi.fn<() => Promise<FinishedOutput>>(async () => output)
}

describe('the sent PDF of the Rust engine', () => {
  it('is the preview\'s bytes when the preview shows this text', async () => {
    const render = engine(true)
    const shown = { ...request, canExport: true, pdf: pdf('shown'), current: true }

    await expect(rustSentRender(render, shown, request)(project)).resolves.toBe(shown.pdf)
    expect(render).not.toHaveBeenCalled()
  })

  it('is rendered again when the preview is older than the workspace', async () => {
    const render = engine(true)
    const shown = { ...request, canExport: true, pdf: pdf('shown'), current: false }

    await expect(rustSentRender(render, shown, request)(project)).resolves.toEqual(pdf('new'))
  })

  it('is rendered by the same engine when the text changed', async () => {
    const render = engine(true)
    const shown = { ...request, source: 'older', canExport: true, pdf: pdf('shown'), current: true }

    await expect(rustSentRender(render, shown, request)(project)).resolves.toEqual(pdf('new'))
    expect(render).toHaveBeenCalledWith(request, { keep: true })
  })

  it('is refused when the engine rejects the document', async () => {
    const shown = { ...request, canExport: false, pdf: pdf('shown'), current: true }

    await expect(rustSentRender(engine(false), shown, request)(project)).rejects.toThrow('Use `upper`.')
  })
})
