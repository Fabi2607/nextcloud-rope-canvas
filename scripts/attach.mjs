// Runs on Forgejo after each build of main or of a tag v…: where appinfo/info.xml has a version that was not released
// yet, it makes the release and its tag, with the text from CHANGELOG.md, and attaches the package just built, not signed
// yet. A release that was made on Forgejo's page, together with its tag, gets the package too.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PublishError, forgejo, notesOf } from './publish.mjs'

const root = join(import.meta.dirname, '..'), read = (path) => readFileSync(join(root, path), 'utf8')
const info = read('appinfo/info.xml'), of = (tag) => info.match(new RegExp(`<${tag}[^>]*>(.*?)</${tag}>`))[1]
const id = of('id'), version = of('version'), tag = `v${version}`, file = `${id}-unsigned.tar.gz`
const { REF: ref = '', COMMIT: commit, FORGEJO_TOKEN: token } = process.env

async function main() {
  if (ref.startsWith('refs/tags/') && ref !== `refs/tags/${tag}`) throw new PublishError(`The tag is ${ref.slice(10)}, but appinfo/info.xml has version ${version}.`)
  const forge = forgejo(of('repository'), token), at = await forge.commitOf(tag)
  if (at && at !== commit) return `${version} was released from an earlier commit. A new release needs a new version.`
  if (JSON.parse(read('package.json')).version !== version) throw new PublishError(`package.json does not have version ${version}.`)
  const release = (await forge.find(tag)) ?? (await forge.create(tag, `${of('name')} ${version}`, notesOf(read('CHANGELOG.md'), version), commit))
  if (release.assets?.some((a) => a.name === file)) return `${tag} has its package already.`
  await forge.attach(release, file, readFileSync(join(root, `build/${id}.tar.gz`)))
  return `Released: ${forge.page}/releases/tag/${tag}`
}
try { console.log(await main()) } catch (e) { console.error(e instanceof PublishError ? e.message : e); process.exit(1) }
