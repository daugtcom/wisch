// Run after cargo test --test pdf. Use the same extractor for both engines.
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'

for (const sample of JSON.parse(readFileSync('fixtures/core/samples.json'))) {
  const file = sample.path.replace(/\.md$/, '.pdf')
  const data = new Uint8Array(readFileSync(`target/samples/${file}`))
  const task = getDocument({ data, useSystemFonts: false })
  const doc = await task.promise
  const pages = []
  for (let i = 1; i <= doc.numPages; i++) {
    const content = await (await doc.getPage(i)).getTextContent()
    pages.push(content.items.map(item => item.str ?? '').join(' ').replace(/\s+/g, ' '))
  }
  await task.destroy()
  assert.deepEqual(pages, sample.pages, file)
  console.log(`${file}: matched ${pages.length} page(s)`)
}
