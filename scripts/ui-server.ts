// Start `wisch ui` for a test, on a fresh folder with its own state folder.
import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'

export async function startUi(binary: string, args: string[] = [], files?: (folder: string) => Promise<void>, again?: {
  /** Reuse an earlier run's directory, and serve the folder `name` in it. */
  base: string
  name?: string
}, open?: {
  /** Let `wisch ui` open a browser, with the stand-in opener in this folder. */
  path: string
}) {
  const base = again?.base ?? await mkdtemp(join(tmpdir(), 'wisch-ui-'))
  const folder = join(base, again?.name ?? 'folder')
  await mkdir(folder, { recursive: true })
  await files?.(folder)
  const child = spawn(resolve(binary), ['ui', ...open ? [] : ['--no-open'], ...args], {
    cwd: folder,
    env: { ...process.env, ...open && { PATH: `${open.path}:${process.env.PATH}` }, HOME: base, XDG_STATE_HOME: join(base, 'state'), LOCALAPPDATA: join(base, 'state') },
    stdio: ['pipe', 'pipe', 'inherit'],
  })
  const exited = new Promise<number | null>(done => child.once('exit', done))
  const url = await new Promise<string>((done, fail) => {
    createInterface({ input: child.stdout }).once('line', done)
    child.once('error', fail)
    void exited.then(code => fail(new Error(`wisch ui stopped with ${code}`)))
  })
  const { origin, hash } = new URL(url)
  return {
    url,
    origin,
    token: hash.slice('#token='.length),
    folder,
    base,
    port: new URL(url).port,
    /** Ends the server by closing its input. `keep` leaves the folder for another run. */
    async stop({ keep = false } = {}) {
      child.stdin.end()
      const code = await exited
      if (!keep) await rm(base, { recursive: true, force: true })
      return code
    },
  }
}
