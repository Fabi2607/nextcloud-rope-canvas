// The releases on Forgejo and the Nextcloud app store, for attach.mjs (on Forgejo) and release.mjs (on your computer).

export class PublishError extends Error {}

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
  const call = async (path, init = {}, none) => {
    // A token never follows a redirect to another place.
    const r = await fetch(`${origin}/api/v1/repos${pathname}${path}`, { redirect: 'error', ...init, headers: { Accept: 'application/json', Authorization: `token ${token}`, ...init.headers } })
    if (r.status === 404 && none !== undefined) return none
    if (!r.ok) throw new PublishError(`Forgejo refused ${init.method ?? 'GET'} ${path || '/'} (${await reason(r)})`)
    return r.json()
  }
  const json = (method, body) => ({ method, body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } })
  return {
    page,
    download: (tag, name) => `${page}/releases/download/${tag}/${name}`,
    async mayWrite() { return !!(await call('')).permissions?.push },
    /** The release for a tag, also one that is only a draft; without a tag the newest. */
    async find(tag) { return (await call('/releases?limit=50')).find((r) => !tag || r.tag_name === tag) ?? null },
    /** The commit a tag is on, or null if there is no such tag. */
    async commitOf(tag) { return (await call(`/tags/${encodeURIComponent(tag)}`, {}, null))?.commit.sha ?? null },
    /** Makes the tag as well, on this commit, where there is none. */
    async create(tag, title, notes, commit) { return call('/releases', json('POST', { tag_name: tag, name: title, body: notes, target_commitish: commit })) },
    /** Attaches a file. One of that name that is there already stays: somebody may have it. */
    async attach(release, name, data) {
      if (release.assets?.some((a) => a.name === name)) throw new PublishError(`${name} is attached to ${release.tag_name} already.`)
      const form = new FormData()
      form.set('attachment', new Blob([data], { type: 'application/gzip' }), name)
      await call(`/releases/${release.id}/assets?name=${encodeURIComponent(name)}`, { method: 'POST', body: form })
    },
  }
}

/** A file of a release as everybody gets it, without signing in. */
export async function fetched(url) {
  const r = await fetch(url)
  if (!r.ok) throw new PublishError(`${url} cannot be downloaded (${r.status}).`)
  return Buffer.from(await r.arrayBuffer())
}

/** Enters the release in the store. It loads the package from `download` and checks the signature itself. */
export async function enter(download, signature, token, store = 'https://apps.nextcloud.com') {
  const r = await fetch(`${store}/api/v1/apps/releases`, { method: 'POST', redirect: 'error', body: JSON.stringify({ download, signature, nightly: false }), headers: { 'Content-Type': 'application/json', Authorization: `Token ${token}` } })
  if (!r.ok) throw new PublishError(`The store refused the release (${await reason(r)})`)
}
