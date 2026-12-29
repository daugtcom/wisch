import { describe, expect, it } from 'vitest'
import { MemoryWorkspace } from '../storage/memory'
import { createWorkspaceIndex } from '../core-wasm/workspace'
import { currentCore } from '../core-wasm'
import {
  applyFirstSaveSettings,
  settingsForFirstSave,
} from './save-settings'

const active = { profile: null, theme: 'classic', layout: 'plain', locale: 'en-GB' }

describe('documentSettingsFromData', () => {
  it('keeps only fields of the right type', async () => {
    const { documentSettingsFromData } = currentCore()
    expect(await documentSettingsFromData({
      profile: null,
      theme: 'modern',
      layout: 3,
      locale: 'de-AT',
    })).toEqual({ profile: null, theme: 'modern', locale: 'de-AT' })
    expect(await documentSettingsFromData({ profile: 4 })).toEqual({})
  })
})

describe('applyFirstSaveSettings', () => {
  it('leaves workspace defaults unpinned when editing a template', async () => {
    const source = '---\nlayout: letter\n---\nDear {{ recipient.name }},\n'
    expect(await applyFirstSaveSettings(source, 'templates/client/letter.md', active)).toEqual({ source, recorded: true })
  })

  it('adds missing settings on the first valid save', async () => {
    const result = await applyFirstSaveSettings('# Hello\n\nBody\n', 'x.md', active)
    expect(result.recorded).toBe(true)
    expect(result.source).toBe(
      '---\nprofile: null\ntheme: classic\nlayout: plain\nlocale: en-GB\n---\n# Hello\n\nBody\n',
    )
  })

  it('keeps explicit settings and marks the document recorded', async () => {
    const source = '---\ntitle: Offer\ntheme: modern\n---\nBody\n'
    const result = await applyFirstSaveSettings(source, 'x.md', active)
    expect(result.recorded).toBe(true)
    expect(result.source).toBe(
      '---\ntitle: Offer\ntheme: modern\nprofile: null\nlayout: plain\nlocale: en-GB\n---\nBody\n',
    )
  })

  it('never rewrites invalid frontmatter', async () => {
    const source = '---\ntitle: : bad\n---\nBody\n'
    const result = await applyFirstSaveSettings(source, 'x.md', active)
    expect(result.recorded).toBe(false)
    expect(result.source).toBe(source)
  })

  it('reports recorded when all settings are already present', async () => {
    const source = '---\nprofile: null\ntheme: classic\nlayout: plain\nlocale: en-GB\n---\nBody\n'
    expect(await applyFirstSaveSettings(source, 'x.md', active)).toEqual({ source, recorded: true })
  })

  it('records defaults on a flow mapping without moving its comment or body', async () => {
    const source = '\uFEFF---\r\n{title: München, profile: null} # keep\r\n---\r\nBody\n'
    const result = await applyFirstSaveSettings(source, 'x.md', active)
    expect(result.recorded).toBe(true)
    expect(result.source).toBe(source.replace('null}', 'null, "theme": "classic", "layout": "plain", "locale": "en-GB"}'))
  })
})

describe('settingsForFirstSave', () => {
  it('uses workspace defaults and a profile-suggested theme', async () => {
    const workspace = new MemoryWorkspace({
      'wisch.json': JSON.stringify({ profile: 'daugt', layout: 'letter' }),
      'profiles/daugt.json': JSON.stringify({ theme: 'modern' }),
    })
    const provider = workspace.open()
    const index = await createWorkspaceIndex(provider)
    try {
      const settings = await settingsForFirstSave(provider, index, 'x.md', '# Hi\n', 'de-AT')
      expect(settings).toEqual({ profile: 'daugt', theme: 'modern', layout: 'letter', locale: 'de-AT' })
      const own = await settingsForFirstSave(
        provider,
        index,
        'x.md',
        '---\nprofile: null\nlayout: plain\nlocale: en-GB\n---\n# Hi\n',
        'de-AT',
      )
      expect(own).toEqual({ profile: null, theme: 'classic', layout: 'plain', locale: 'en-GB' })
    } finally {
      index.dispose()
    }
  })
})
