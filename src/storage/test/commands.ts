import type { Page } from 'playwright'
import type { BrowserCommand, BrowserCommandContext } from 'vitest/node'
import type { Peer } from './peer'

/** Second pages in the test page's browser context, one per test session. */
const peers = new Map<string, Page>()

function peerPage({ sessionId }: BrowserCommandContext) {
  const page = peers.get(sessionId)
  if (!page) throw new Error('No peer page: call openPeer first')
  return page
}

async function ready(page: Page) {
  await page.waitForFunction(() => 'peer' in window)
}

/** Opens `src/storage/test/peer.html` on `workspace` in a new page of the same browser context. */
const openPeer: BrowserCommand<[workspace: string]> = async (context, workspace) => {
  const page = await context.context.newPage()
  peers.set(context.sessionId, page)
  await page.goto(new URL(`/src/storage/test/peer.html?workspace=${encodeURIComponent(workspace)}`, context.page.url()).href)
  await ready(page)
}

const reloadPeer: BrowserCommand = async context => {
  const page = peerPage(context)
  await page.reload()
  await ready(page)
}

const closePeer: BrowserCommand = async context => {
  await peers.get(context.sessionId)?.close()
  peers.delete(context.sessionId)
}

/** Calls a method of the peer page's `Peer` and returns its result. */
const callPeer: BrowserCommand<[method: keyof Peer, ...args: unknown[]]> = (context, method, ...args) =>
  peerPage(context).evaluate(
    ([method, args]) => ((window as unknown as { peer: Record<string, (...args: unknown[]) => unknown> }).peer)[method](...args),
    [method, args] as const,
  )

export const peerCommands = { openPeer, reloadPeer, closePeer, callPeer }

declare module 'vitest/browser' {
  interface BrowserCommands {
    openPeer(workspace: string): Promise<void>
    reloadPeer(): Promise<void>
    closePeer(): Promise<void>
    callPeer<M extends keyof Peer>(method: M, ...args: Parameters<Peer[M]>): Promise<Awaited<ReturnType<Peer[M]>>>
  }
}
