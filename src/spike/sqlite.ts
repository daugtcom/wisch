import { createCollection } from '@tanstack/db'
import {
  BrowserCollectionCoordinator,
  createBrowserWASQLitePersistence,
  openBrowserWASQLiteOPFSDatabase,
  persistedCollectionOptions,
} from '@tanstack/browser-db-sqlite-persistence'
import { put, type Entry, type Store } from './files'

export async function openSqlite(): Promise<Store> {
  const dbName = 'wisch-spike.sqlite'
  const database = await openBrowserWASQLiteOPFSDatabase({ databaseName: dbName })
  const coordinator = new BrowserCollectionCoordinator({ dbName })
  const files = createCollection(persistedCollectionOptions<Entry, string>({
    id: 'files',
    getKey: row => row.path,
    persistence: createBrowserWASQLitePersistence({ database, coordinator }),
    schemaVersion: 1,
  }))
  function close() {
    coordinator.dispose()
    void files.cleanup()
    void database.close?.()
  }
  try {
    await files.preload()
    return {
      files,
      save: (path, text) => put(files, {
        path, text, versionTag: crypto.randomUUID(), updatedAt: Date.now(),
      }),
      close,
    }
  } catch (error) {
    close()
    throw error
  }
}
