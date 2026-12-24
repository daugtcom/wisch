// npx vitest run --config scripts/fixtures.config.mjs
// Instrument the reference functions only for this run, never the app bundle.
import { defineConfig } from 'vitest/config'
import { mkdirSync, rmSync } from 'node:fs'
const dir = 'fixtures/core'
mkdirSync(dir, { recursive: true })
rmSync(`${dir}/calls.jsonl`, { force: true })
const names = new Set(`parseDocument recordSettings setFieldValue getFieldValue replaceFrontmatterText
  formatScalar frontmatterRegion computeFormulas markdownToTypst markdownToHtml fillPlaceholders escapeMarkdown parseTheme
  themeToTypst typstString parseLayoutFields validateAgainstLayout resolveSettings collectMediaReferences
  rewriteTypstImagePaths resolveRenderAssets fromFrontmatter fromMarkdown fromTheme fromWorkspace collect
  canExport isBlocking typstValue
  normalizePath classifyFile selectEntriesToKeep isoWeekKey utcDayKey compareSources
  dirname basename isRemoteUrl splitUrlSuffix resolveTarget relativePath joinRelative encodeRelativePath
  findMediaOccurrences findLinkOccurrences applyReplacements setTemplateField removeTemplateField
  setFrontmatterField replaceExactText addTemplateField fenceFor buildCopyForAiText
  extractMarkdownFromAiAnswer agentsMdContent`.split(/\s+/))
export default defineConfig({
  test: {
    include: ['src/core/{assets,diagnostics,formulas,frontmatter,layouts,markdown,pipeline,placeholders,settings,theme}/**/*.test.ts',
      'src/core/{agent-commands,agents,history,move,storage,sync,templates,workspace,workspace-zip}/**/*.test.ts',
      'scripts/samples.test.mjs'],
    fileParallelism: false,
    setupFiles: ['scripts/record.mjs'],
  },
  plugins: [{
    name: 'record-reference',
    enforce: 'pre',
    transform(code, id) {
      if (!id.includes('/src/core/') || !id.endsWith('.ts') || id.endsWith('.test.ts')) return
      // Generic functions keep their type parameters: `name<T>(`.
      return code.replace(/export (async )?function (\w+)(<[^(]*?>)?\(/g, (original, async, name, generics) =>
        names.has(name) ? `export function ${name}(...args) {return globalThis.recordCall('${name}', original_${name}, args)}
          ${async ?? ''}function original_${name}${generics ?? ''}(` : original)
    },
  }],
})
