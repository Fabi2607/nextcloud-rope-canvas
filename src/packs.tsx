import { useState, useSyncExternalStore } from 'react'
import { say, setTool } from 'rope-canvas/src/editor/store'
import { PackError, parsePack, type Pack } from 'rope-canvas/src/model/packs'
import { supplyPacks } from 'rope-canvas/src/packs/content'
import { FolderError } from 'rope-canvas/src/storage/folders'
import { Refused, type Client } from './dav'

/**
 * Content packs from a folder in Nextcloud that the user has chosen, such as one shared with a whole team: all of its
 * packs are in use, and each start looks whether one has changed. A copy stays in the browser, so they are there at
 * once and without a connection.
 */

export const PACK_ENDING = '.ropecanvas-pack.json'
interface Kept { file: string; etag: string; text: string }
interface State {
  folder: string
  files: Kept[]
  /** What is wrong with single files, or with the folder. */
  problems: string[]
}

/** One record in a database of the user's own: which folder, and the packs last seen there. */
function shelf(user: string) {
  let opening: Promise<IDBDatabase> | null = null
  const store = async (mode: IDBTransactionMode) => {
    opening ??= new Promise((yes, no) => {
      const r = indexedDB.open(`rope-canvas-nextcloud-${user}-packs`, 1)
      r.onupgradeneeded = () => r.result.createObjectStore('state')
      r.onsuccess = () => yes(r.result)
      r.onerror = () => no(r.error)
    })
    return (await opening).transaction('state', mode).objectStore('state')
  }
  const done = <T,>(r: IDBRequest<T>) => new Promise<T>((yes, no) => { r.onsuccess = () => yes(r.result); r.onerror = () => no(r.error) })
  return {
    load: async (): Promise<State | null> => ((await done((await store('readonly')).get('state'))) as State | undefined) ?? null,
    save: async (s: State | null): Promise<void> => { const at = await store('readwrite'); await (s ? done(at.put(s, 'state')) : done(at.delete('state'))) },
  }
}

/** The packs in these files. Of two with the same id, the first by name is used. */
function packsIn(files: Kept[]): { packs: Pack[]; problems: string[] } {
  const packs = new Map<string, { file: string; pack: Pack }>(), problems: string[] = []
  for (const { file, text } of files) {
    // A newer app may check more than the one that kept it.
    try {
      const pack = parsePack(text), other = packs.get(pack.id)
      if (other) problems.push(`${file} holds the same pack as ${other.file} and is not used.`)
      else packs.set(pack.id, { file, pack })
    } catch (e) { problems.push(`${file}: ${e instanceof PackError ? e.message : 'It cannot be read.'}`) }
  }
  return { packs: [...packs.values()].map((x) => x.pack), problems }
}

export function nextcloudPacks(user: string, dav: Client) {
  const kept = shelf(user)
  let state: State | null = null
  const listeners = new Set<() => void>()
  const use = (next: State | null) => {
    const { packs, problems } = packsIn(next?.files ?? [])
    state = next && { ...next, problems: [...next.problems, ...problems] }
    supplyPacks(packs)
    for (const l of listeners) l()
  }
  const change = async (next: State | null) => {
    // A device picked in the library may be gone in a moment.
    if (state?.files.length) setTool('select')
    use(next)
    // Without storage they are there until the page closes.
    await kept.save(next).catch(() => undefined)
  }

  /** What is in the folder now. Files that did not change are not fetched again. */
  const look = async (folder: string, before: Kept[]): Promise<State> => {
    const problems: string[] = []
    const listed = (await dav.list(folder)).files.filter((f) => f.name.toLowerCase().endsWith(PACK_ENDING)).sort((a, b) => (a.name < b.name ? -1 : 1))
    const files = await Promise.all(listed.map(async ({ name, etag }): Promise<Kept | null> => {
      const old = before.find((k) => k.file === name)
      if (old?.etag === etag) return old
      const now = await dav.read(`${folder === '/' ? '' : folder}/${name}`)
      if (!now) return null
      const text = new TextDecoder().decode(now.data)
      try { parsePack(text) } catch (e) {
        problems.push(`${name}: ${e instanceof PackError ? e.message : 'It cannot be read.'}${old ? ' The version from before stays in use.' : ''}`)
        return old ?? null
      }
      return { file: name, etag: now.etag, text }
    }))
    return { folder, files: files.filter((f) => f !== null), problems }
  }

  // One after the other: a check must not bring back a folder that was changed meanwhile.
  let last: Promise<unknown> = Promise.resolve()
  const queue = <T,>(job: () => Promise<T>): Promise<T> => { const p = last.then(job, job); last = p.catch(() => undefined); return p }
  const check = () => queue(async () => {
    if (!state) return
    const { folder, files } = state
    try {
      const next = await look(folder, files)
      const same = next.files.length === files.length && next.files.every((f, i) => f === files[i])
      if (!same || next.problems.length || state.problems.length) await change(next)
    } catch (e) {
      // Without a connection the copy goes on; without access to the folder its packs are no longer ours to use.
      if (!(e instanceof Refused) || ![403, 404].includes(e.status)) throw e
      const text = `The folder “${folder}” with content packs is no longer there for you: it was moved, deleted, or is no longer shared with you. Its packs are not in use now.`
      if (files.length) say(text)
      await change({ folder, files: [], problems: [text] })
    }
  })
  const choose = (folder: string) => queue(async () => change(await look(folder, state?.folder === folder ? state.files : [])))
  const stop = () => queue(() => change(null))

  /** Puts the copies in this browser to use, then looks for changes without anybody waiting for it. */
  const start = async (): Promise<void> => {
    const old = await kept.load().catch(() => null)
    if (!old) return
    use({ ...old, problems: [] })
    void check().catch((e: unknown) => { if (!(e instanceof FolderError)) console.error(e) })
  }

  const useFolder = () => useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l) }, () => state)
  function Panel() {
    const now = useFolder()
    const [picking, setPicking] = useState<{ path: string; folders: string[]; packs: string[] } | null>(null)
    const [busy, setBusy] = useState(false)
    const run = async (job: () => Promise<void>) => {
      setBusy(true)
      try { await job() } catch (e) {
        if (!(e instanceof FolderError)) console.error(e)
        say(e instanceof FolderError ? e.message : 'That did not work.')
      } finally { setBusy(false) }
    }
    const go = async (path: string) => {
      const { files, folders } = await dav.list(path)
      setPicking({ path, folders: folders.filter((f) => !f.startsWith('.')).sort((a, b) => a.localeCompare(b)), packs: files.map((f) => f.name).filter((n) => n.toLowerCase().endsWith(PACK_ENDING)) })
    }
    // Where the folder from before is gone, the choice begins at the top.
    const pick = () => run(async () => { try { await go(now?.folder ?? '/') } catch (e) { if (!(e instanceof Refused)) throw e; await go('/') } })
    if (picking) {
      const { path, folders, packs } = picking, up = path.slice(0, path.lastIndexOf('/')) || '/'
      return (
        <section className="nc-packs" aria-label="Choose a folder with content packs">
          <b>Folder: {path}</b>
          <ul>
            {path !== '/' && <li><button disabled={busy} onClick={() => void run(() => go(up))}>↑ Folder above</button></li>}
            {folders.map((f) => <li key={f}><button disabled={busy} onClick={() => void run(() => go(`${path === '/' ? '' : path}/${f}`))}>{f}</button></li>)}
          </ul>
          <p className="hint">{packs.length ? `Content packs here: ${packs.map((p) => p.slice(0, -PACK_ENDING.length)).join(', ')}. Whoever may change this folder can change what you get from it.` : 'No content packs here.'}</p>
          <div className="buttons">
            <button className="primary" disabled={busy || !packs.length} onClick={() => void run(async () => { await choose(path); setPicking(null) })}>Use the packs in this folder</button>
            <button onClick={() => setPicking(null)}>Cancel</button>
          </div>
        </section>
      )
    }
    return (
      <section className="nc-packs" aria-label="Content packs from Nextcloud">
        {now
          ? <p className="hint">Packs from the Nextcloud folder <b>{now.folder}</b> are in use, and each start looks for changes there.</p>
          : <p className="hint">If your team keeps content packs in a Nextcloud folder, the app can use them from there and follow their changes.</p>}
        {now?.problems.map((p) => <p key={p} className="nc-error" role="alert">{p}</p>)}
        <div className="buttons">
          <button disabled={busy} onClick={() => void pick()}>{now ? 'Use another folder…' : 'Use packs from Nextcloud…'}</button>
          {now && <button disabled={busy} onClick={() => void run(async () => { await check(); say('Looked for changes in Nextcloud.') })}>Look for changes</button>}
          {now && <button disabled={busy} onClick={() => void run(stop)}>Stop using this folder</button>}
        </div>
      </section>
    )
  }
  return { start, Panel }
}
