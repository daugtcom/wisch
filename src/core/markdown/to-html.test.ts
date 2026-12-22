import { describe, expect, it } from 'vitest'
import { markdownToHtml } from './html'

describe('markdownToHtml', () => {
  it('renders headings, emphasis, lists and tables', () => {
    const html = markdownToHtml(`# Offer

Dear **Ms Berger**,

1. One
2. Two

| Item | Days |
|---|--:|
| Review | 2 |
`)
    expect(html).toContain('<h1>Offer</h1>')
    expect(html).toContain('<strong>Ms Berger</strong>')
    expect(html).toContain('<ol>')
    expect(html).toContain('<li><p>One</p>')
    expect(html).toContain('<th style="')
    expect(html).toContain('text-align:right;')
    expect(html).toContain('Review')
  })

  it('escapes raw HTML and unsafe links', () => {
    const html = markdownToHtml('<script>alert(1)</script>\n\n[x](javascript:alert(1))')
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(html).not.toContain('<script>')
    expect(html).not.toContain('javascript:')
  })

  it('renders signatures and page breaks readably', () => {
    const html = markdownToHtml(':::signatures\n::signature{party="Orchard & Co." name="Alex Berger" role="Buyer"}\n:::\n\n::pagebreak')
    expect(html).toContain('<div class="signatures">')
    expect(html).toContain('Alex Berger')
    expect(html).toContain('Orchard &amp; Co.')
    expect(html).toContain('<hr>')
  })
})
