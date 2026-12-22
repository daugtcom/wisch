/**
 * Search and share metadata. The root route renders it for every page, keyed by the
 * deepest matched route. Only the root shell is prerendered, so crawlers that skip
 * JavaScript always see the home page metadata; the rest updates client-side.
 */

export const SITE_URL = 'https://wisch.daugt.com'
export const REPOSITORY_URL = 'https://github.com/daugtcom/wisch'
export const STUDIO_URL = 'https://daugt.com'
export const OG_IMAGE = {
  url: `${SITE_URL}/og/wisch.png`,
  width: 1200,
  height: 630,
  alt: 'Wisch: Plain text. Proper paperwork.',
}

const TAGLINE = 'Plain text. Proper paperwork.'
const DESCRIPTION =
  'Paste Markdown or plain text and get a clean, properly typeset PDF. Templates, themes and version history. Runs in your browser, works offline, no account.'

interface PageSeo {
  title: string
  description: string
  /** Path of the canonical URL. Pages without one are kept out of search results. */
  canonical?: string
}

const HOME: PageSeo = {
  title: 'Wisch: Markdown and plain text to properly typeset PDFs',
  description: DESCRIPTION,
  canonical: '/',
}

const APP: PageSeo = {
  title: 'Wisch',
  description: DESCRIPTION,
}

/** Metadata per route id. Unknown ids, including the bare root of the prerendered shell, get the home page. */
const PAGES: Record<string, PageSeo> = {
  '/': HOME,
  '/start': {
    title: 'Start a document · Wisch',
    description:
      'Start a document in Wisch: paste Markdown or plain text, pick a template, and download a properly typeset PDF. Free, local-first, no account.',
    canonical: '/start',
  },
  '/about': {
    title: `About Wisch · ${TAGLINE}`,
    description:
      'Wisch by daugt turns Markdown and plain text into properly typeset PDFs. Documents stay on your device, every draft is kept, and AI assistants can help through AGENTS.md and WebMCP.',
    canonical: '/about',
  },
  '/changelog': {
    title: 'Changelog · Wisch',
    description:
      'What is new, changed or fixed in Wisch: local-first Markdown to PDF, templates, themes, layouts, history, AI assistant tools and settings.',
    canonical: '/changelog',
  },
  '/edit': APP,
  '/settings': APP,
  '/brand': APP,
}

/** Paths listed in `public/sitemap.xml`; a test keeps the two in step. */
export const INDEXED_PATHS = Object.values(PAGES).flatMap(page => (page.canonical ? [page.canonical] : []))

export const FEATURES = [
  'Markdown and plain text to properly typeset PDF',
  'Typst PDF engine running in the browser, also offline',
  'Templates for letters, invoices, proposals and agreements',
  'Resizable panes and keyboard shortcuts',
  'Profiles, themes and layouts for your own letterhead',
  'Fill-in fields with YAML frontmatter',
  'Documents stay in browser storage (OPFS) or a folder you choose',
  'No account and no uploads',
  'Version history with compare and restore',
  'Assistant-friendly: Copy for AI, AGENTS.md for folder workspaces and live edits through WebMCP',
  'English, German, French, Spanish and Italian interface',
]

/** schema.org graph for the app, its website and the studio behind it. */
export function structuredData() {
  const studio = { '@id': `${STUDIO_URL}/#organization` }
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Organization',
        '@id': studio['@id'],
        name: 'daugt',
        url: STUDIO_URL,
        description: 'Austrian software studio.',
        address: { '@type': 'PostalAddress', addressCountry: 'AT' },
        sameAs: ['https://github.com/daugtcom'],
      },
      {
        '@type': 'WebSite',
        '@id': `${SITE_URL}/#website`,
        name: 'Wisch',
        url: `${SITE_URL}/`,
        description: DESCRIPTION,
        inLanguage: ['en', 'de'],
        publisher: studio,
      },
      {
        '@type': 'SoftwareApplication',
        '@id': `${SITE_URL}/#app`,
        name: 'Wisch',
        alternateName: TAGLINE,
        description: DESCRIPTION,
        url: `${SITE_URL}/`,
        image: OG_IMAGE.url,
        screenshot: OG_IMAGE.url,
        applicationCategory: 'BusinessApplication',
        applicationSubCategory: 'Document editor',
        operatingSystem: 'Web (any modern browser)',
        browserRequirements: 'Requires JavaScript and WebAssembly. Current or previous desktop Chrome, Edge, Firefox or Safari.',
        inLanguage: ['en', 'de'],
        isAccessibleForFree: true,
        offers: { '@type': 'Offer', price: '0', priceCurrency: 'EUR' },
        featureList: FEATURES,
        author: studio,
        publisher: studio,
        sameAs: [REPOSITORY_URL],
        isPartOf: { '@id': `${SITE_URL}/#website` },
      },
    ],
  }
}

/** JSON for an inline script: `<`, `>` and `&` are escaped so the text can never close the tag. */
export function scriptJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029')
}

interface SeoHead {
  meta: Record<string, string>[]
  links: Record<string, string>[]
  scripts: { type: string; children: string }[]
}

/** Head tags for the deepest matched route, in TanStack Router's `head()` shape. */
export function seoHead(routeId: string | undefined): SeoHead {
  const page = (routeId && PAGES[routeId]) || HOME
  const url = page.canonical ? `${SITE_URL}${page.canonical}` : undefined
  return {
    meta: [
      { title: page.title },
      { name: 'description', content: page.description },
      ...(url
        ? [
            { name: 'robots', content: 'index, follow, max-image-preview:large' },
            { property: 'og:type', content: 'website' },
            { property: 'og:site_name', content: 'Wisch' },
            { property: 'og:locale', content: 'en_US' },
            { property: 'og:locale:alternate', content: 'de_AT' },
            { property: 'og:title', content: page.title },
            { property: 'og:description', content: page.description },
            { property: 'og:url', content: url },
            { property: 'og:image', content: OG_IMAGE.url },
            { property: 'og:image:type', content: 'image/png' },
            { property: 'og:image:width', content: String(OG_IMAGE.width) },
            { property: 'og:image:height', content: String(OG_IMAGE.height) },
            { property: 'og:image:alt', content: OG_IMAGE.alt },
            { name: 'twitter:card', content: 'summary_large_image' },
            { name: 'twitter:title', content: page.title },
            { name: 'twitter:description', content: page.description },
            { name: 'twitter:image', content: OG_IMAGE.url },
            { name: 'twitter:image:alt', content: OG_IMAGE.alt },
          ]
        : [{ name: 'robots', content: 'noindex, nofollow' }]),
    ],
    links: url ? [{ rel: 'canonical', href: url }] : [],
    scripts: url ? [{ type: 'application/ld+json', children: scriptJson(structuredData()) }] : [],
  }
}
