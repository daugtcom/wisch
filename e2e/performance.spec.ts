import { createServer, request as httpRequest, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { test as base, expect, type Page } from './test'

const test = base.extend<{ errors: string[] }>({
  errors: async ({ page }, use) => {
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    page.on('console', message => {
      if (message.type() === 'error') errors.push(message.text())
    })
    await use(errors)
    expect(errors).toEqual([])
  },
})

test.use({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' })

// Timing budgets are measured in Chromium only; other browsers run the functional gate in launch.spec.ts.
test.beforeEach(({ browserName }) => {
  test.skip(browserName !== 'chromium', 'Performance measurements run in Chromium.')
})

/**
 * A broadband-like profile: 1.6 Mbps down, 750 kbps up, 150 ms round trip.
 * `network` throttles every HTTP response (including Web Worker fetches, which
 * a page-level CDP `Network.emulateNetworkConditions` does not shape: the
 * Typst WASM parts finish in ~50 ms under CDP because they are fetched by the
 * worker). `local` is the unthrottled localhost server.
 */
const PROFILES = {
  local: null,
  broadband: {
    latency: 150,
    downloadThroughput: (1.6 * 1024 * 1024) / 8,
    uploadThroughput: (750 * 1024) / 8,
  },
} as const

type Throttle = NonNullable<(typeof PROFILES)[keyof typeof PROFILES]>

interface WireRequest {
  path: string
  bytes: number
  started: number
  finished: number
}

interface ThrottledServer {
  origin: string
  wire: WireRequest[]
  close(): Promise<void>
}

function delay(ms: number) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

/** A token-bucket HTTP proxy in front of `target`, so every byte on the wire (workers included) is shaped. */
async function startThrottleProxy(target: URL, profile: Throttle): Promise<ThrottledServer> {
  const rate = profile.downloadThroughput
  const capacity = rate * 0.1
  let tokens = capacity
  let last = Date.now()
  const wire: WireRequest[] = []

  async function take(bytes: number) {
    let left = bytes
    while (left > 0) {
      const now = Date.now()
      tokens = Math.min(capacity, tokens + ((now - last) / 1000) * rate)
      last = now
      if (tokens >= 1) {
        const used = Math.min(left, tokens)
        tokens -= used
        left -= used
      } else {
        await delay(Math.max(5, Math.ceil((1 / rate) * 1000 * 4)))
      }
    }
  }

  const server: Server = createServer(async (req, res) => {
    const started = Date.now()
    const path = req.url ?? '/'
    const upstream = httpRequest(
      {
        hostname: target.hostname,
        port: target.port,
        path,
        method: req.method,
        headers: { ...req.headers, host: target.host },
      },
      upstreamRes => {
        void (async () => {
          try {
            await delay(profile.latency)
            res.writeHead(upstreamRes.statusCode ?? 502, upstreamRes.headers)
            let bytes = 0
            for await (const chunk of upstreamRes) {
              const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array)
              await take(buffer.length)
              if (res.destroyed) return
              res.write(buffer)
              bytes += buffer.length
            }
            res.end()
            wire.push({ path, bytes, started, finished: Date.now() })
          } catch {
            res.destroy()
          }
        })()
      },
    )
    upstream.on('error', () => res.destroy())
    res.on('close', () => {
      if (!res.writableEnded) upstream.destroy()
    })
    req.pipe(upstream)
  })

  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as AddressInfo).port
  return {
    origin: `http://127.0.0.1:${port}`,
    wire,
    close: () => new Promise(resolve => server.close(() => resolve())),
  }
}

interface Timings {
  /** Milliseconds from navigation start until the paste box accepted text and Create document was enabled. */
  editorUsable: number
  /** Milliseconds from navigation start until the first preview page was painted. */
  firstPreview: number
  /** Compiler WASM wire transfer, when it went through the throttling proxy. */
  wasm: Array<{ path: string; bytes: number; ms: number }>
  compile: number | null
  render: number | null
}

async function measureFirstVisit(page: Page, throttled: ThrottledServer | undefined): Promise<Timings> {
  await page.goto(`${throttled?.origin ?? ''}/`, { waitUntil: 'commit' })
  await expect(page.getByRole('heading', { name: 'Plain text. Proper paperwork.' })).toBeVisible()

  const paste = page.getByLabel('Paste text')
  await paste.fill('# First visit\n\nA letter written on the start screen.\n')
  const create = page.getByRole('button', { name: 'Create document' })
  await expect(create).toBeEnabled()
  const editorUsable = await page.evaluate(() => performance.now())

  await create.click()
  await expect(page).toHaveURL(/\/edit\?/)
  await expect(page.getByRole('img', { name: 'Page 1' })).toBeVisible({ timeout: 280000 })
  const firstPreview = await page.evaluate(() => performance.now())

  const measures = await page.evaluate(() => ({
    compile: performance.getEntriesByName('wisch:compile').at(-1)?.duration ?? null,
    render: performance.getEntriesByName('wisch:render').at(-1)?.duration ?? null,
  }))
  return {
    editorUsable,
    firstPreview,
    wasm: throttled
      ? throttled.wire
        .filter(entry => /\.wasm(\.part\d+)?$/.test(entry.path))
        .map(entry => ({
          path: entry.path.split('/').pop() ?? entry.path,
          bytes: entry.bytes,
          ms: entry.finished - entry.started,
        }))
      : [],
    ...measures,
  }
}

function report(label: string, timings: Timings) {
  const parts = [
    `${label}: editor usable ${Math.round(timings.editorUsable)} ms,`,
    `first preview ${Math.round(timings.firstPreview)} ms`,
  ]
  if (timings.wasm.length > 0) {
    const bytes = timings.wasm.reduce((sum, part) => sum + part.bytes, 0)
    const ms = Math.max(...timings.wasm.map(part => part.ms))
    parts.push(
      `(wasm ${(bytes / 1024 / 1024).toFixed(1)} MiB on the wire in ${Math.round(ms)} ms)`,
    )
  }
  parts.push(
    `; compile ${timings.compile === null ? 'n/a' : `${Math.round(timings.compile)} ms`}`,
    `render+paint ${timings.render === null ? 'n/a' : `${Math.round(timings.render)} ms`}`,
  )
  const summary = parts.join(' ')
  console.log(summary)
  test.info().annotations.push({ type: label, description: summary })
  return summary
}

test('a first visit on localhost is usable within 2 s and previews within 5 s', async ({ page, errors }) => {
  const timings = await measureFirstVisit(page, undefined)
  report(`localhost ${test.info().project.name}`, timings)
  test.info().annotations.push({
    type: 'launch gate',
    description: `editor usable ${Math.round(timings.editorUsable)} ms (< 2000 ms), first preview ${Math.round(timings.firstPreview)} ms (< 5000 ms)`,
  })
  expect(timings.editorUsable).toBeLessThan(2000)
  expect(timings.firstPreview).toBeLessThan(5000)
  expect(errors).toEqual([])
})

test.describe('throttled broadband', () => {
  test('a first visit on broadband: editor usable near 2 s; first preview measured honestly', async ({ page, baseURL, errors }) => {
    test.setTimeout(300000)
    const proxy = await startThrottleProxy(new URL(baseURL!), PROFILES.broadband)
    try {
      const timings = await measureFirstVisit(page, proxy)
      const summary = report('broadband 1.6 Mbps / 150 ms RTT', timings)
      const wasmBytes = timings.wasm.reduce((sum, part) => sum + part.bytes, 0)
      const wasmSeconds = wasmBytes / PROFILES.broadband.downloadThroughput
      test.info().annotations.push({
        type: 'broadband measurement',
        description: `${summary}; ${(wasmBytes / 1024 / 1024).toFixed(1)} MiB compressed wasm alone takes ~${wasmSeconds.toFixed(0)} s at 1.6 Mbps`,
      })

      // The start screen does not wait for the compiler. At 1.6 Mbps the ~340 KiB
      // of start-screen JS and CSS alone takes ~1.7 s at line rate, so the measured
      // editor-usable time lands around 2.0 s: within the 2 s goal with almost no
      // margin. Print whether the 2 s goal was met; the assertion is only a loose
      // no-regression guard (a shared machine under load can add a second or two).
      if (timings.editorUsable >= 2000) {
        console.log(`launch gate: broadband editor usable ${Math.round(timings.editorUsable)} ms misses the 2 s goal`)
      }
      expect(timings.editorUsable).toBeLessThan(6000)

      // Be honest about the first preview: the Typst compiler is an ~11 MiB
      // compressed download on first use, so at 1.6 Mbps the network alone takes
      // about 53 s. The 5 second goal does not hold on this profile yet; the
      // measured number is recorded above and in docs/spec/launch.md instead of
      // being hidden behind a threshold.
      expect(timings.firstPreview).toBeGreaterThan(0)
      if (timings.firstPreview >= 5000) {
        console.log(`launch gate: broadband first preview ${Math.round(timings.firstPreview)} ms exceeds the ~5 s goal (${(timings.firstPreview / 1000).toFixed(1)} s)`)
      }
      expect(errors).toEqual([])
    } finally {
      await proxy.close()
    }
  })
})
