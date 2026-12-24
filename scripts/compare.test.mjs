// The TypeScript half of scripts/compare-engines.mjs: run each case through
// the TypeScript core and write the results to COMPARE_OUT.
import { expect, test } from 'vitest'
import { readFileSync, writeFileSync } from 'node:fs'
import { MemoryWorkspace } from '../src/core/storage/memory'
import { renderDocument } from '../src/core/pipeline'
import { fillPlaceholders } from '../src/core/placeholders'
import { markdownToTypst } from '../src/core/markdown'
import { parseDocument } from '../src/core/frontmatter'
import { computeFormulas } from '../src/core/formulas'

const PROFILE = JSON.stringify({ name: 'Daugt GmbH', address: 'Hauptstraße 1\n1010 Wien', theme: 'classic' })

// Liquid passes filter arguments after a colon: money("USD") becomes money: "USD".
const liquid = template => template.replace(/\|\s*(\w+)\(([^()]*)\)/g, '| $1: $2')

async function run(item) {
  switch (item.kind) {
    case 'fill':
      return fillPlaceholders(item.liquid ?? liquid(item.template), {
        data: item.data, profile: item.profile ?? null, locale: item.locale ?? 'en-GB', currency: item.currency ?? undefined,
      }, { mode: 'preview' })
    case 'markdown': {
      const { lineMap: _lineMap, ...result } = markdownToTypst(item.source)
      return result
    }
    case 'formulas':
      return computeFormulas(item.data)
    case 'parse': {
      const { yamlDocument: _yamlDocument, ...result } = parseDocument(item.source, 'doc.md')
      return result
    }
    case 'document': {
      const path = item.path ?? 'doc.md'
      const provider = new MemoryWorkspace({ 'profiles/daugt.json': PROFILE, ...item.files, [path]: item.source }).open()
      let project = null
      const rendered = await renderDocument({
        provider, path, mode: 'preview', browserLocale: 'en-GB', now: new Date(2026, 11, 21, 12),
        render: async typst => { project = typst; throw new Error('not compiled') },
      })
      if (!rendered.ok) return { error: rendered.error.message ?? rendered.error.code }
      const { analysis } = rendered.value
      return {
        diagnostics: analysis.diagnostics,
        markdown: analysis.markdown,
        body: project && new TextDecoder().decode(project.files['body.typ']),
        canExport: analysis.canExport,
      }
    }
    default:
      return { error: `unknown kind "${item.kind}"` }
  }
}

test('compare', async () => {
  const cases = JSON.parse(readFileSync(process.env.COMPARE_CASES, 'utf8'))
  const results = []
  for (const item of cases) {
    try {
      results.push(await run(item))
    } catch (error) {
      results.push({ error: String(error) })
    }
  }
  expect(results).toHaveLength(cases.length)
  writeFileSync(process.env.COMPARE_OUT, JSON.stringify(results))
}, 120_000)
