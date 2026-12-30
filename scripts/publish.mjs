// Publishes a signed package: a release on Forgejo with the package attached, then its entry in the Nextcloud app store.
// Used by release.mjs with --publish.
import { createHash } from 'node:crypto'

export const STORE = 'https://apps.nextcloud.com'
export class PublishError extends Error {}

const sum = (data) => createHash('sha256').update(data).digest('hex')
/** What a server says went wrong, as short text. */
const reason = async (r) => { const t = (await r.text()).trim(); return `${r.status}${t ? `: ${t.slice(0, 500)}` : ''}` }

/** The section of the changelog about this version, without its heading. */
export function notesOf(changelog, version) {
  const parts = `\n${changelog}`.split(/\n## /).slice(1), own = parts.find((p) => p.startsWith(`${version} `))
  if (!own) throw new PublishError(`CHANGELOG.md says nothing about ${version}.`)
  return own.slice(own.indexOf('\n') + 1).trim()
}

/** The releases of one repository on Forgejo. */
export function forgejo(repository, token) {
  const { origin, pathname } = new URL(repository.replace(/\.git$/, '')), page = `${origin}${pathname}`
  const call = async (path, init = {}) => {
    // A token never follows a redirect to another place.
    const r = await fetch(`${origin}/api/v1/repos${pathname}${path}`, { redirect: 'error', ...init, headers: { Accept: 'application/json', Authorization: `token ${token}`, ...init.headers } })
    if (!r.ok) throw new PublishError(`Forgejo refused ${init.method ?? 'GET'} ${path || '/'} (${await reason(r)})`)
    return r.json()
  }
  const json = (method, body) => ({ method, body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } })
  return {
    page,
    download: (tag, name) => `${page}/releases/download/${tag}/${name}`,
    async mayWrite() { return !!(await call('')).permissions?.push },
    /** The release for a tag, also one that is only a draft. */
    async find(tag) { return (await call('/releases?limit=50')).find((r) => r.tag_name === tag) ?? null },
    /** Nobody sees the release before the package is attached. */
    async publish(tag, title, notes, name, data) {
      const { id } = await call('/releases', json('POST', { tag_name: tag, name: title, body: notes, draft: true }))
      const form = new FormData()
      form.set('attachment', new Blob([data], { type: 'application/gzip' }), name)
      await call(`/releases/${id}/assets?name=${encodeURIComponent(name)}`, { method: 'POST', body: form })
      await call(`/releases/${id}`, json('PATCH', { draft: false }))
    },
  }
}

/** Fetches the package as the store will, without signing in, and stops if it is not the one that was signed. */
export async function sameAsSigned(url, data) {
  const r = await fetch(url)
  if (!r.ok) throw new PublishError(`${url} cannot be downloaded (${r.status}).`)
  if (sum(new Uint8Array(await r.arrayBuffer())) !== sum(data)) throw new PublishError(`${url} is not the package that was signed here. Nothing was entered in the store.`)
}

/** Enters the release in the store. It loads the package from `download` and checks the signature itself. */
export async function enter(download, signature, token, store = STORE) {
  const r = await fetch(`${store}/api/v1/apps/releases`, { method: 'POST', redirect: 'error', body: JSON.stringify({ download, signature, nightly: false }), headers: { 'Content-Type': 'application/json', Authorization: `Token ${token}` } })
  if (!r.ok) throw new PublishError(`The store refused the release (${await reason(r)})`)
}
