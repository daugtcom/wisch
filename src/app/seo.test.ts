import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { INDEXED_PATHS, OG_IMAGE, SITE_URL, scriptJson, seoHead, structuredData } from './seo'

const publicFile = (name: string) => readFileSync(new URL(`../../public/${name}`, import.meta.url), 'utf8')

function meta(head: ReturnType<typeof seoHead>, key: string) {
  for (const tag of head.meta) {
    if (tag.name === key || tag.property === key) return tag.content
  }
  return undefined
}

describe('seoHead', () => {
  it('describes the home page with canonical, Open Graph, Twitter and JSON-LD tags', () => {
    const head = seoHead('/')
    expect(head.links).toEqual([{ rel: 'canonical', href: `${SITE_URL}/` }])
    expect(meta(head, 'og:url')).toBe(`${SITE_URL}/`)
    expect(meta(head, 'og:type')).toBe('website')
    expect(meta(head, 'og:image')).toBe('https://wisch.daugt.com/og/wisch.png')
    expect(meta(head, 'og:image:width')).toBe('1200')
    expect(meta(head, 'og:image:height')).toBe('630')
    expect(meta(head, 'twitter:card')).toBe('summary_large_image')
    expect(meta(head, 'robots')).toMatch(/^index/)
    expect(head.scripts).toHaveLength(1)
    expect(head.scripts[0].type).toBe('application/ld+json')
    expect(JSON.parse(head.scripts[0].children)).toEqual(structuredData())
  })

  it('falls back to the home page for the bare root of the prerendered shell', () => {
    expect(seoHead('__root__')).toEqual(seoHead('/'))
    expect(seoHead(undefined)).toEqual(seoHead('/'))
  })

  it('gives each public page its own title, description and canonical URL', () => {
    const pages = ['/', '/start', '/about'].map(seoHead)
    expect(new Set(pages.map(page => page.meta[0])).size).toBe(3)
    expect(new Set(pages.map(page => meta(page, 'description'))).size).toBe(3)
    expect(seoHead('/about').links).toEqual([{ rel: 'canonical', href: `${SITE_URL}/about` }])
    expect(meta(seoHead('/about'), 'og:url')).toBe(`${SITE_URL}/about`)
    for (const page of pages) {
      expect(meta(page, 'description')!.length).toBeLessThanOrEqual(200)
      expect(meta(page, 'og:title')).toBe((page.meta[0] as { title: string }).title)
    }
  })

  it('keeps the app screens out of search results', () => {
    for (const id of ['/edit', '/brand']) {
      const head = seoHead(id)
      expect(meta(head, 'robots')).toBe('noindex, nofollow')
      expect(head.links).toEqual([])
      expect(head.scripts).toEqual([])
      expect(meta(head, 'og:url')).toBeUndefined()
    }
  })
})

describe('structuredData', () => {
  it('serializes to JSON-LD that cannot close its script tag', () => {
    const json = scriptJson(structuredData())
    expect(JSON.parse(json)).toEqual(structuredData())
    expect(json).not.toMatch(/[<>&]/)
  })

  it('escapes markup and line separators without changing the value', () => {
    const value = { text: '</script><script>alert(1)</script> & \u2028\u2029' }
    const json = scriptJson(value)
    expect(json).not.toMatch(/[<>&\u2028\u2029]/)
    expect(JSON.parse(json)).toEqual(value)
  })

  it('describes Wisch as a free web application by daugt', () => {
    const graph = structuredData()['@graph'] as Record<string, unknown>[]
    const app = graph.find(node => node['@type'] === 'SoftwareApplication')!
    const studio = graph.find(node => node['@type'] === 'Organization')!
    expect(app).toMatchObject({
      name: 'Wisch',
      url: `${SITE_URL}/`,
      applicationCategory: 'BusinessApplication',
      isAccessibleForFree: true,
      offers: { '@type': 'Offer', price: '0', priceCurrency: 'EUR' },
      image: OG_IMAGE.url,
      sameAs: ['https://github.com/daugtcom/wisch'],
      publisher: { '@id': studio['@id'] },
    })
    expect(studio).toMatchObject({ name: 'daugt', url: 'https://daugt.com' })
    expect(graph.find(node => node['@type'] === 'WebSite')).toMatchObject({ url: `${SITE_URL}/` })
  })
})

describe('crawler files', () => {
  it('lists exactly the indexed pages in the sitemap', () => {
    const urls = [...publicFile('sitemap.xml').matchAll(/<loc>(.*?)<\/loc>/g)].map(match => match[1])
    expect(urls.sort()).toEqual(INDEXED_PATHS.map(path => `${SITE_URL}${path}`).sort())
  })

  it('points robots.txt at the sitemap and keeps the app screens out', () => {
    const robots = publicFile('robots.txt')
    expect(robots).toContain(`Sitemap: ${SITE_URL}/sitemap.xml`)
    expect(robots).toMatch(/^User-agent: \*\nAllow: \/\nDisallow: \/edit\nDisallow: \/brand$/m)
  })

  it('serves every crawler file before the SPA shell catch-all', () => {
    const redirects = publicFile('_redirects')
    const shell = redirects.indexOf('/* /_shell.html 200')
    for (const file of ['/robots.txt', '/sitemap.xml', '/llms.txt', '/site.webmanifest', '/favicon.svg', '/og/*']) {
      const rule = redirects.indexOf(`\n${file} `)
      expect(rule, file).toBeGreaterThan(-1)
      expect(rule, file).toBeLessThan(shell)
    }
  })

  it('ships a valid web manifest whose icons exist', () => {
    const manifest = JSON.parse(publicFile('site.webmanifest')) as { icons: { src: string }[] }
    for (const icon of manifest.icons) expect(() => publicFile(icon.src.slice(1))).not.toThrow()
  })
})
