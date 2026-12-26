import { createRouter } from '@tanstack/react-router'
import { routeTree } from './routeTree.gen'
import { captureToken, LOCAL_UI } from './storage/local-ui'

export function getRouter() {
  // Before the router reads the address.
  if (LOCAL_UI && typeof window !== 'undefined') captureToken()

  const router = createRouter({
    routeTree,
    scrollRestoration: true,
  })

  return router
}
