// Runs on Forgejo for a tag v…: attaches the package it has just built to the release of that tag, not signed yet.
// The release may have been made on Forgejo's page, together with the tag. Where there is none, it is made here.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PublishError, forgejo, notesOf } from './publish.mjs'

const root = join(import.meta.dirname, '..'), read = (path) => readFileSync(join(root, path), 'utf8')
const info = read('appinfo/info.xml'), of = (tag) => info.match(new RegExp(`<${tag}[^>]*>(.*?)</${tag}>`))[1]
const id = of('id'), version = of('version'), tag = process.env.TAG
try {
  if (tag !== `v${version}`) throw new PublishError(`The tag is ${tag}, but appinfo/info.xml has version ${version}.`)
  if (JSON.parse(read('package.json')).version !== version) throw new PublishError(`package.json does not have version ${version}.`)
  const notes = notesOf(read('CHANGELOG.md'), version), forge = forgejo(of('repository'), process.env.FORGEJO_TOKEN)
  const release = (await forge.find(tag)) ?? (await forge.create(tag, `${of('name')} ${version}`, notes))
  await forge.attach(release, `${id}-unsigned.tar.gz`, readFileSync(join(root, `build/${id}.tar.gz`)))
  console.log(`Attached to ${forge.page}/releases/tag/${tag}`)
} catch (e) { console.error(e instanceof PublishError ? e.message : e); process.exit(1) }
