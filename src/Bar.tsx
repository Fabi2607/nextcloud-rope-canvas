import { useEffect, useRef, useState } from 'react'
import type { HostProps } from 'rope-canvas/src/App'
import { progressText } from 'rope-canvas/src/document/folders'
import { useDocStore } from 'rope-canvas/src/document/store'
import { say, useStore } from 'rope-canvas/src/editor/store'
import { FileError } from 'rope-canvas/src/model/file-format'
import { newDesign } from 'rope-canvas/src/model/ops'
import { PackError } from 'rope-canvas/src/model/packs'
import { importPack } from 'rope-canvas/src/packs/content'
import { loadDesign, loadDoc } from 'rope-canvas/src/storage/db'
import { FolderError, type Progress } from 'rope-canvas/src/storage/folders'
import type { Client, Place } from './dav'
import { Gone, bringIn, contentOf, fileName, keyOf, openFile, plainName, rootNow, save, saveAs, standing, type Links, type Root, type Shown, type Standing } from './sync'

/** The strip above the app: the way back to Files, what is open there, and saving to it. */
export function nextcloudBar(place: Place, dav: Client, links: Links) {
  // What Files asks for, once: afterwards a reload opens what was open last, as everywhere.
  const asked = new URLSearchParams(location.search)
  let begun = false

  return function Bar({ onOpen, onOpenDoc, onEditDrawing }: HostProps) {
    const { history: { now }, viewing } = useStore(), doc = useDocStore()
    const [busy, setBusy] = useState('')
    const [, again] = useState(0)
    const [changed, setChanged] = useState(false)
    const [folder, setFolder] = useState(asked.get('folder') ?? '/')
    const [naming, setNaming] = useState(false)
    const [stands, setStands] = useState<Standing>('same')
    // Until what Files asked for is open, what was open last does not matter.
    const [opening, setOpening] = useState(asked.has('file'))
    const working = useRef(false)

    const root = rootNow(links), link = root ? links.get(keyOf(root)) : undefined
    const show = async ({ of, id, drawing }: Shown) => {
      if (of === 'design') { const d = await loadDesign(id); if (d) await onOpen(d) }
      else { const d = await loadDoc(id); if (d) await onOpenDoc(d) }
      if (drawing) await onEditDrawing(drawing)
    }
    const progress: Progress = (...p) => setBusy(progressText(...p))
    const run = async (what: string, job: () => Promise<void>) => {
      setBusy(what)
      working.current = true
      try { await job() } catch (e) {
        if (e instanceof Gone) setStands('gone')
        const known = e instanceof FolderError || e instanceof FileError || e instanceof PackError
        if (!known) console.error(e)
        say(known ? e.message : 'That did not work. Your work is saved on this device.')
      } finally { working.current = false; setBusy(''); again((n) => n + 1) }
    }
    const onSave = () => {
      if (link && stands !== 'gone') void run('Saving…', async () => { const done = await save(dav, links, show, progress); if (done) setStands('same'); say(done ?? 'Not saved in Nextcloud.') })
      else { if (link) setFolder(link.path.slice(0, link.path.lastIndexOf('/')) || '/'); setNaming(true) }
    }
    const bring = (quiet = false) => run('Bringing in what others changed…', async () => {
      const r = rootNow(links)
      if (!r) return
      const done = await bringIn(dav, links, r, show, progress)
      if (done) setStands('same')
      if (done || !quiet) say(done ?? 'Nothing was brought in.')
    })

    useEffect(() => {
      if (begun) return
      begun = true
      const path = asked.get('file'), pack = asked.get('pack')
      if (location.search) history.replaceState(null, '', location.pathname + location.hash)
      if (path) void run('Opening…', async () => { const r = await openFile(dav, links, path, progress); if (r) { await show(r); if (r.report) say(r.report) } }).finally(() => setOpening(false))
      else if (pack) void run('Installing…', async () => {
        const file = await dav.read(pack)
        if (!file) throw new FolderError('This file is no longer in Nextcloud. It may have been moved or deleted.')
        say(`Installed “${(await importPack(new TextDecoder().decode(file.data))).name}”. It is under Designs → Content.`)
      })
      else if (asked.has('folder')) void run('', () => onOpen(newDesign()))
    }, []) // eslint-disable-line react-hooks/exhaustive-deps

    // What is opened from the lists may have changed in Nextcloud meanwhile. Where nothing was changed here, that is
    // brought in at once; otherwise the user decides when.
    const key = link ? keyOf(root!) : ''
    useEffect(() => {
      setStands('same')
      if (!key || opening) return
      let live = true
      void standing(dav, links, key).then((s) => {
        if (!live || working.current) return
        again((n) => n + 1)
        const r = rootNow(links)
        setStands(s)
        if (s === 'newer' && r && keyOf(r) === key && contentOf(r.lib) === links.get(key)?.held) void bring(true)
      }).catch((e: unknown) => { if (!(e instanceof FolderError)) console.error(e) })
      return () => { live = false }
    }, [key, opening]) // eslint-disable-line react-hooks/exhaustive-deps

    // Comparing takes a moment in a long document, so it waits until the hand rests.
    const held = link?.held
    useEffect(() => {
      const t = setTimeout(() => { const r = rootNow(links); setChanged(!!r && held !== undefined && contentOf(r.lib) !== held) }, 400)
      return () => clearTimeout(t)
    }, [now, doc, held])

    const at = link?.path.lastIndexOf('/') ?? 0, isDoc = root?.of === 'doc'
    // A document's own folder, or the one that a drawing lies in.
    const dir = (link ? (isDoc ? link.path : link.path.slice(0, at)) : folder) || '/'
    return (
      <div className="nc-bar" role="region" aria-label="Nextcloud">
        <a href={`${place.files}?dir=${encodeURIComponent(dir)}`}>← Files</a>
        <span className="nc-file" title={link?.path}>{link ? (isDoc ? link.path.slice(at + 1) : plainName(link.path.slice(at + 1))) : viewing || doc?.viewing ? 'Example' : 'Not in Nextcloud yet'}</span>
        <span className="nc-state" role="status">{busy || (link ? stands === 'gone' ? 'No longer in Nextcloud' : stands === 'newer' ? `Changed by others${changed ? ' and here' : ''} since saved in Nextcloud` : (changed || !link.held ? 'Changed since saved in Nextcloud' : 'Saved in Nextcloud') : '')}</span>
        {link && stands === 'newer' && <button onClick={() => void bring()} disabled={!!busy}>Bring in their changes</button>}
        <button onClick={onSave} disabled={!!busy || !root}>{link && stands !== 'gone' ? 'Save to Nextcloud' : 'Save to Nextcloud…'}</button>
        {naming && root && <SaveAs root={root} folder={folder} status={busy} onClose={() => setNaming(false)} onSave={async (f, name) => {
          setBusy('Saving…')
          working.current = true
          const done = await saveAs(dav, links, f, name, progress).finally(() => { working.current = false; setBusy('') })
          if (done) { setStands('same'); setFolder(f); setNaming(false); again((n) => n + 1); say(done) }
          return !!done
        }} />}
      </div>
    )
  }
}

function SaveAs({ root, folder, status, onClose, onSave }: { root: Root; folder: string; /** How far the save is. */ status: string; onClose: () => void; onSave: (folder: string, name: string) => Promise<boolean> }) {
  const ref = useRef<HTMLDialogElement>(null)
  const [dir, setDir] = useState(folder), [name, setName] = useState(fileName(root.title)), [error, setError] = useState(''), [busy, setBusy] = useState(false)
  useEffect(() => { if (!ref.current!.open) ref.current!.showModal() }, [])
  const submit = async () => {
    setBusy(true)
    try { setError((await onSave(dir, fileName(name))) ? '' : `There is a ${root.of === 'doc' ? 'folder' : 'file'} of this name already. Choose another name.`) } catch (e) { setError(e instanceof FolderError ? e.message : 'The file could not be saved.') }
    setBusy(false)
  }
  return (
    <dialog ref={ref} className="nc-dialog" aria-label="Save to Nextcloud" onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); void submit() }}>
        <h2>Save to Nextcloud</h2>
        <label>Name<input value={name} onChange={(e) => setName(e.target.value)} required autoFocus /></label>
        <label>Folder<input value={dir} onChange={(e) => setDir(e.target.value)} /></label>
        <p className="hint">{root.of === 'doc' ? 'The document gets a folder of this name there, with a file for each chapter, drawing and picture.' : 'A folder that is not there yet is created.'}</p>
        {status && <p className="hint nc-progress" aria-live="polite">{status}</p>}
        {error && <p className="nc-error" role="alert">{error}</p>}
        <div className="nc-buttons"><button className="primary" disabled={busy}>Save</button><button type="button" onClick={() => ref.current!.close()}>Cancel</button></div>
      </form>
    </dialog>
  )
}
