import { readText, writeText } from '../../core/storage'
import type { StorageEvent, StorageResult, VersionTag } from '../../core/storage'
import { openOpfsWorkspace } from '../opfs'

/** A second tab on a workspace, driven by the `peer` browser commands. */
const provider = openOpfsWorkspace(new URLSearchParams(location.search).get('workspace')!)
const events: StorageResult<StorageEvent>[] = []
await provider.watch(event => events.push(event))

const peer = {
  events: () => events,
  read: (path: string) => readText(provider, path),
  write: (path: string, text: string, expected?: VersionTag | null) => writeText(provider, path, text, expected),
  delete: (path: string, expected?: VersionTag) => provider.delete(path, expected),
}

export type Peer = typeof peer

Object.assign(window, { peer })
