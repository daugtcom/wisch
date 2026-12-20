import type { Collection } from '@tanstack/db'

export type Entry = {
  path: string
  text: string
  versionTag: string
  updatedAt: number
}

export type Store = {
  files: Collection<Entry, string>
  save(path: string, text: string): Promise<void>
  close(): void
}

export async function put(files: Store['files'], row: Entry) {
  const tx = files.has(row.path)
    ? files.update(row.path, draft => { Object.assign(draft, row) })
    : files.insert(row)
  await tx.when('settled')
}
