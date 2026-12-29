import { describe, expect, it } from 'vitest'
import { MemoryWorkspace, readText, writeText } from '../../storage'
import { builtinTheme, builtinThemeIds, parseTheme } from '../../core-wasm'
import {
  addProfileField,
  addProfileSuggestion,
  appendProfileItem,
  defaultProfileValue,
  inspectProfileText,
  isValidProfileText,
  newProfileContent,
  profileProblemsByPath,
  validateProfileData,
  newProfileName,
  PROFILE_SUGGESTIONS,
  removeProfileValue,
  serializeProfile,
  setProfileValue,
  type ProfileData,
} from './profile'
import {
  duplicateBuiltinTheme,
  fontFamilyFromFile,
  fontFamilySuggestions,
  inspectThemeText,
  isValidThemeText,
  serializeThemeJson,
  themeFormToJson,
  themeJsonToForm,
  themeProblemsByPath,
  themeTextProblems,
  themeToForm,
} from './theme-form'
import {
  isValidId,
  layoutPath,
  profilePath,
  sanitizeId,
  themeFontUploadPath,
  themeLogoUploadPath,
  themePath,
} from './paths'
import { withOverrides } from './overlay'
import { sampleLetterSource } from './sample'

describe('profile form model ↔ JSON', () => {
  it('parses valid object JSON and rejects other shapes with a line', () => {
    expect(inspectProfileText('{"name":"Daugt"}')).toEqual({ ok: true, data: { name: 'Daugt' } })
    expect(isValidProfileText('[]')).toBe(false)
    expect(isValidProfileText('null')).toBe(false)
    const broken = inspectProfileText('{\n  "name": "Daugt",\n  "email": }')
    expect(broken.ok).toBe(false)
    if (!broken.ok) expect(broken.problem.line).toBe(3)
  })

  it('round-trips through serialization and keeps unknown keys', () => {
    const data: ProfileData = {
      name: 'Daugt GmbH',
      address: 'Hauptstraße 1\n1010 Wien',
      email: 'hello@daugt.com',
      custom: { nested: [1, 'two', true] },
      signatories: [{ name: 'Sam Novak', role: 'Managing Director' }],
    }
    expect(inspectProfileText(serializeProfile(data))).toEqual({ ok: true, data })
  })

  it('offers known suggestions but allows any key', () => {
    expect(PROFILE_SUGGESTIONS.map(suggestion => suggestion.key)).toEqual([
      'name', 'address', 'email', 'phone', 'website', 'registration', 'vat_id', 'iban', 'bic', 'account_holder', 'bank', 'signatories',
    ])
    let data: ProfileData = {}
    data = addProfileSuggestion(data, 'name')
    data = addProfileSuggestion(data, 'address')
    data = addProfileSuggestion(data, 'signatories')
    expect(data).toEqual({ name: '', address: '', signatories: [] })
    // Adding an existing suggestion does not overwrite its value.
    expect(addProfileSuggestion({ name: 'Daugt' }, 'name')).toEqual({ name: 'Daugt' })

    data = addProfileField(data, 'favourite_colour', 'string')
    data = addProfileField(data, 'founded', 'number')
    data = addProfileField(data, 'public', 'boolean')
    data = addProfileField(data, 'offices', 'list')
    data = addProfileField(data, 'bank', 'object')
    expect(data.favourite_colour).toBe('')
    expect(data.founded).toBe(0)
    expect(data.public).toBe(false)
    expect(data.offices).toEqual([])
    expect(data.bank).toEqual({})
    expect(defaultProfileValue('signatories')).toEqual([])
  })

  it('edits nested objects, arrays and path items immutably', () => {
    const original: ProfileData = {
      name: 'Daugt',
      contact: { email: 'a@b.test', phones: ['1', '2'] },
      signatories: [{ name: 'Sam', role: 'Director' }],
    }
    const updated = setProfileValue(original, ['contact', 'phones', 1], '3')
    expect(updated.contact).toEqual({ email: 'a@b.test', phones: ['1', '3'] })
    expect((original.contact as { phones: string[] }).phones).toEqual(['1', '2'])

    const removed = removeProfileValue(updated, ['contact', 'email'])
    expect(removed.contact).toEqual({ phones: ['1', '3'] })
    expect(updated.contact).toHaveProperty('email')

    const appended = appendProfileItem(removed, ['signatories'], 'signatories')
    expect(appended.signatories).toEqual([
      { name: 'Sam', role: 'Director' },
      { name: '', role: '' },
    ])

    const stringList = appendProfileItem({ tags: ['a'] }, ['tags'], 'tags')
    expect(stringList.tags).toEqual(['a', ''])
    const objectList = appendProfileItem({ offices: [{ city: 'Wien', zip: 1010 }] }, ['offices'], 'offices')
    expect(objectList.offices).toEqual([{ city: 'Wien', zip: 1010 }, { city: '', zip: 0 }])
    const emptySignatories = appendProfileItem({ signatories: [] }, ['signatories'], 'signatories')
    expect(emptySignatories.signatories).toEqual([{ name: '', role: '' }])
  })

  it('creates a new profile file from an id', () => {
    expect(newProfileName('daugt-gmbh')).toBe('Daugt Gmbh')
    expect(JSON.parse(newProfileContent('acme'))).toEqual({ name: 'Acme' })
  })

  it('validates structured sender fields through the core', async () => {
    expect(await validateProfileData({})).toEqual([])
    expect(await validateProfileData({ name: 'Daugt', bank: 'old free text' })).toEqual([])
    expect(await validateProfileData({
      name: 'Daugt GmbH',
      vat_id: 'ATU12345678',
      iban: 'AT61 1904 3002 3457 3201',
      bic: 'DEUTDEFF',
      account_holder: '',
    })).toEqual([])

    const problems = await validateProfileData({
      iban: 'AT61 1904 3002 3457 3202',
      bic: 'DEUT',
      vat_id: 'AT12345678',
    })
    expect(problems.map(problem => problem.path).sort()).toEqual(['bic', 'iban', 'vat_id'])
    const byPath = profileProblemsByPath(problems)
    expect(byPath.get('iban')?.[0]).toContain('check digits')
    expect(byPath.get('bic')?.[0]).toContain('8 or 11 characters')
    expect(byPath.get('vat_id')?.[0]).toContain('ATU followed by 8 digits')
  })
})

describe('theme form model ↔ theme JSON', () => {
  it.each(builtinThemeIds())(
    'round-trips the %s built-in theme without diagnostics',
    async id => {
      const theme = builtinTheme(id)!
      const json = themeFormToJson(themeToForm(theme))
      expect(await parseTheme(json)).toEqual({ theme, diagnostics: [] })
      expect(themeJsonToForm(json)).toEqual(themeToForm(theme))
      expect(await isValidThemeText(serializeThemeJson(json))).toBe(true)
    },
  )

  it('keeps invalid values as text so parseTheme reports their paths', async () => {
    const form = themeToForm(builtinTheme('classic')!)
    form.colors.accent = '#12'
    form.sizes.body = '0'
    form.sizes.h1 = 'big'
    form.spacing.margin.left = ''

    const json = themeFormToJson(form)
    expect(json.colors).toEqual({ text: '#1a1a1a', accent: '#12', muted: '#526253' })
    expect(json.sizes).toEqual({ body: 0, small: 9, h1: 'big', h2: 15, h3: 12.5 })
    expect(json.spacing).toEqual({ paragraph: 3, margin: { top: 22, right: 22, bottom: 22, left: '' } })

    const inspected = await inspectThemeText(serializeThemeJson(json))
    expect(inspected.ok).toBe(true)
    if (!inspected.ok) return
    const paths = inspected.diagnostics.map(diagnostic => diagnostic.path)
    expect(paths).toEqual(expect.arrayContaining(['colors.accent', 'sizes.body', 'sizes.h1', 'spacing.margin.left']))
    expect(await isValidThemeText(serializeThemeJson(json))).toBe(false)

    const byPath = themeProblemsByPath(inspected.diagnostics)
    expect(byPath.get('colors.accent')?.[0]).toBe('must be a #rrggbb hex color')
    expect((await themeTextProblems(serializeThemeJson(json))).length).toBe(inspected.diagnostics.length)
  })

  it('preserves raw invalid values when loading JSON into the form', () => {
    const form = themeJsonToForm({ name: 'x', colors: { accent: 'red' }, sizes: { body: 'huge' }, logo: '../logo.svg' })
    expect(form.colors.accent).toBe('red')
    expect(form.sizes.body).toBe('huge')
    expect(form.logo).toBe('../logo.svg')
    expect(form.colors.text).toBe('#1a1a1a')
    expect(themeFormToJson(form).logo).toBe('../logo.svg')
  })

  it('omits an empty logo and empty font files list', () => {
    const form = themeToForm(builtinTheme('classic')!)
    expect(themeFormToJson(form)).not.toHaveProperty('logo')
    expect(themeFormToJson(form).fonts).not.toHaveProperty('files')
    form.logo = 'logo.svg'
    form.fonts.files = ['fonts/Barlow-Regular.ttf']
    expect(themeFormToJson(form).logo).toBe('logo.svg')
    expect((themeFormToJson(form).fonts as { files: string[] }).files).toEqual(['fonts/Barlow-Regular.ttf'])
  })

  it('reports malformed JSON with its line', async () => {
    const inspected = await inspectThemeText('{\n  "name": "x",\n}')
    expect(inspected.ok).toBe(false)
    if (!inspected.ok) expect(inspected.problem.line).toBe(3)
    expect((await themeTextProblems('{"name": }'))[0].line).toBe(1)
  })

  it('suggests built-in families and families from provided font files', () => {
    expect(fontFamilyFromFile('fonts/Barlow-Regular.ttf')).toBe('Barlow')
    expect(fontFamilyFromFile('Barlow_SemiBold.otf')).toBe('Barlow')
    expect(fontFamilyFromFile('fonts/SourceSerif4-Regular.ttf')).toBe('SourceSerif4')
    const suggestions = fontFamilySuggestions(['themes/brand/fonts/Barlow-Regular.ttf', 'fonts/Work_Sans-Bold.otf'])
    expect(suggestions).toEqual(['Inter', 'Literata', 'Manrope', 'Barlow', 'Work Sans'])
    expect(new Set(suggestions).size).toBe(suggestions.length)
  })
})

describe('duplicate built-in theme', () => {
  it('builds a valid workspace copy under themes/<id>/theme.json', async () => {
    const copy = duplicateBuiltinTheme('modern', [])
    expect(copy.id).toBe('modern-custom')
    expect(copy.path).toBe('themes/modern-custom/theme.json')
    const parsed = await parseTheme(JSON.parse(copy.content))
    expect(parsed.diagnostics).toEqual([])
    expect(parsed.theme).toEqual({ ...builtinTheme('modern'), name: 'Modern custom' })
  })

  it('picks a free id when the copy already exists and never collides with built-ins', () => {
    expect(duplicateBuiltinTheme('classic', ['classic-custom']).id).toBe('classic-custom-2')
    expect(duplicateBuiltinTheme('classic', ['classic-custom', 'classic-custom-2']).id).toBe('classic-custom-3')
    for (const id of ['classic', 'modern', 'compact'] as const) {
      expect(duplicateBuiltinTheme(id, []).id).not.toBe(id)
    }
  })
})

describe('workspace paths and uploads', () => {
  it('sanitizes ids and rejects paths that could leave the workspace', () => {
    expect(sanitizeId('  Acme GmbH! ')).toBe('acme-gmbh')
    expect(sanitizeId('../evil')).toBe('evil')
    expect(isValidId('acme-gmbh_2')).toBe(true)
    expect(isValidId('../evil')).toBe(false)
    expect(isValidId('')).toBe(false)
    expect(profilePath('acme')).toBe('profiles/acme.json')
    expect(themePath('brand')).toBe('themes/brand/theme.json')
    expect(layoutPath('letter')).toBe('layouts/letter.typ')
    expect(profilePath('../evil')).toBeNull()
    expect(themePath('a/b')).toBeNull()
    expect(layoutPath('..')).toBeNull()
  })

  it('builds font upload paths inside themes/<id>/fonts/', () => {
    expect(themeFontUploadPath('brand', 'Barlow-Regular.ttf')).toEqual({
      ok: true,
      path: 'themes/brand/fonts/Barlow-Regular.ttf',
      relative: 'fonts/Barlow-Regular.ttf',
    })
    expect(themeFontUploadPath('brand', '../../Barlow Bold.otf')).toEqual({
      ok: true,
      path: 'themes/brand/fonts/Barlow-Bold.otf',
      relative: 'fonts/Barlow-Bold.otf',
    })
    expect(themeFontUploadPath('brand', 'font.woff2')).toMatchObject({ ok: false })
    expect(themeFontUploadPath('../brand', 'Barlow-Regular.ttf')).toMatchObject({ ok: false })
  })

  it('builds logo upload paths at the theme root', () => {
    expect(themeLogoUploadPath('brand', 'Logo.SVG')).toEqual({
      ok: true,
      path: 'themes/brand/logo.svg',
      relative: 'logo.svg',
    })
    expect(themeLogoUploadPath('brand', 'mark.png')).toEqual({
      ok: true,
      path: 'themes/brand/logo.png',
      relative: 'logo.png',
    })
    expect(themeLogoUploadPath('brand', 'mark.jpeg')).toMatchObject({
      ok: true, path: 'themes/brand/logo.jpg', relative: 'logo.jpg',
    })
    expect(themeLogoUploadPath('brand', 'script.js')).toMatchObject({ ok: false })
    expect(themeLogoUploadPath('', 'logo.svg')).toMatchObject({ ok: false })
  })
})

describe('sample letter', () => {
  it('quotes the selected profile, theme and layout in its frontmatter', () => {
    const source = sampleLetterSource({ profile: 'daugt', theme: 'brand', layout: 'letter' })
    expect(source).toContain('profile: "daugt"')
    expect(source).toContain('theme: "brand"')
    expect(source).toContain('layout: "letter"')
    expect(source).toContain('Dear Ms Berger,')
    const plain = sampleLetterSource()
    expect(plain).not.toContain('profile:')
    expect(plain).not.toContain('theme:')
  })
})

describe('preview overlay provider', () => {
  it('serves draft files over the workspace without writing to it', async () => {
    const workspace = new MemoryWorkspace({
      'themes/brand/theme.json': '{"name":"Saved"}',
      'profiles/daugt.json': '{"name":"Daugt"}',
    })
    const provider = workspace.open()
    const overlay = withOverrides(provider, {
      'themes/brand/theme.json': '{"name":"Draft"}',
      '../escape.json': '{}',
    })
    const entries = await overlay.list()
    expect(entries.ok).toBe(true)
    if (entries.ok) {
      expect(entries.value).toContainEqual(
        expect.objectContaining({ kind: 'file', path: 'themes/brand/theme.json', size: 16 }),
      )
      expect(entries.value.some(entry => entry.path.includes('escape'))).toBe(false)
    }
    expect(await readText(overlay, 'themes/brand/theme.json')).toEqual({
      ok: true,
      value: { text: '{"name":"Draft"}', versionTag: 'draft' },
    })
    expect(await readText(provider, 'themes/brand/theme.json')).toEqual({
      ok: true,
      value: { text: '{"name":"Saved"}', versionTag: 'm1' },
    })
    expect(await readText(overlay, 'profiles/daugt.json')).toEqual({
      ok: true,
      value: { text: '{"name":"Daugt"}', versionTag: 'm2' },
    })
    // Writes go through to the real provider.
    await writeText(overlay, 'profiles/new.json', '{}')
    expect(await readText(provider, 'profiles/new.json')).toMatchObject({ ok: true })
  })
})
