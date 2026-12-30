// Makes a release for the Nextcloud app store: builds the app, signs its files, packs it and signs the package.
// It uploads nothing; it says at the end what is left to do. With --publish it does that, too, after the browser tests
// and a question: the tag, the release on Forgejo and the entry in the store. If that breaks off, run it again.
// The key and the certificate stay in ~/.nextcloud/certificates, beside the tokens of Forgejo and the store.
// Nextcloud's own command signs the files, in the test Nextcloud that start.sh starts.
import { execFileSync } from 'node:child_process'
import { createHash, sign, X509Certificate, createPrivateKey } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { PublishError, enter, forgejo, notesOf, sameAsSigned } from './publish.mjs'

const root = join(import.meta.dirname, '..'), read = (path) => readFileSync(join(root, path), 'utf8')
const run = (cmd, args, options = {}) => execFileSync(cmd, args, { cwd: root, encoding: 'utf8', stdio: ['pipe', 'pipe', 'inherit'], ...options })
const stop = (why) => { console.error(why); process.exit(1) }

const info = read('appinfo/info.xml'), id = info.match(/<id>(.*?)<\/id>/)[1], version = info.match(/<version>(.*?)<\/version>/)[1]
const repository = info.match(/<repository[^>]*>(.*?)<\/repository>/)[1]
if (JSON.parse(read('package.json')).version !== version) stop(`package.json does not have the version of appinfo/info.xml, ${version}.`)
if (!read('CHANGELOG.md').includes(`\n## ${version} `)) stop(`CHANGELOG.md says nothing about ${version}.`)
if (run('git', ['status', '--porcelain']).trim()) stop('There are changes that are not committed.')

const keys = process.env.CERTIFICATES ?? join(homedir(), '.nextcloud/certificates'), keyFile = join(keys, `${id}.key`), certFile = join(keys, `${id}.crt`)
for (const f of [keyFile, certFile]) if (!existsSync(f)) stop(`${f} is missing. “Publishing” in README.md says how to get it.`)
const key = readFileSync(keyFile), cert = readFileSync(certFile), x509 = new X509Certificate(cert)
if (!x509.checkPrivateKey(createPrivateKey(key))) stop('The certificate does not belong to the key.')
if (!x509.subject.split('\n').includes(`CN=${id}`)) stop(`The certificate is not for ${id}.`)
if (new Date(x509.validTo) < new Date()) stop(`The certificate ran out on ${x509.validTo}.`)

const out = join(root, 'build/release'), app = join(out, id), pack = join(out, `${id}.tar.gz`), tag = `v${version}`
const signed = () => sign('sha512', readFileSync(pack), createPrivateKey(key)).toString('base64')
const docker = ['docker', 'podman'].find((c) => { try { execFileSync(c, ['--version'], { stdio: 'ignore' }); return true } catch { return false } })
if (!docker) stop('Docker or Podman is needed.')
const name = `${id}-nextcloud`

const publish = process.argv.includes('--publish')
let forge, storeToken, published = null
/** Everything that would stop it later, before anything takes time. */
async function ready() {
  if (!process.stdin.isTTY) stop('--publish asks before it publishes, so it needs a terminal.')
  const token = (file, where) => { const f = join(keys, file); if (!existsSync(f)) stop(`${f} is missing: ${where}`); return readFileSync(f, 'utf8').trim() }
  forge = forgejo(repository, token('forgejo.token', `a token of ${new URL(repository).origin}/user/settings/applications that may write to repositories.`))
  storeToken = token('store.token', 'the token at https://apps.nextcloud.com/account/token.')
  if (!(await forge.mayWrite())) stop(`The token may not write to ${forge.page}.`)
  run('git', ['fetch', '-q', 'origin', 'main'])
  const head = run('git', ['rev-parse', 'HEAD']).trim()
  if (head !== run('git', ['rev-parse', 'FETCH_HEAD']).trim()) stop('Only what is on main on Forgejo is published: merge and push it, and check out main.')
  const tags = [run('git', ['tag', '-l', tag, '--format=%(if)%(*objectname)%(then)%(*objectname)%(else)%(objectname)%(end)']).trim(), run('git', ['ls-remote', 'origin', `refs/tags/${tag}`, `refs/tags/${tag}^{}`]).trim().split('\n').pop().split('\t')[0]]
  if (tags.some((t) => t && t !== head)) stop(`The tag ${tag} belongs to another commit. Raise the version.`)
  published = await forge.find(tag)
  if (published?.draft) stop(`An earlier try left a draft of ${tag}. Delete it at ${forge.page}/releases, then run this again.`)
  if (!published) return
  // It broke off before the store, or was done by hand. A new build would not be the same file.
  if (!existsSync(pack)) stop(`${tag} is published on Forgejo already, and its package is not in build/release. Raise the version.`)
  await sameAsSigned(forge.download(tag, `${id}.tar.gz`), readFileSync(pack))
}
async function tests() {
  const read = (path) => { try { return run(docker, ['exec', name, 'cat', `/var/www/html/custom_apps/${id}/${path}`]) } catch { return stop(`The Nextcloud for the tests is not running, or shows another app: run ./start.sh.`) } }
  for (const path of ['appinfo/info.xml', 'js/manifest.json']) if (existsSync(join(root, 'build', id, path)) && read(path) !== readFileSync(join(root, 'build', id, path), 'utf8')) stop(`The container ${name} does not show this build. Remove it and run ./start.sh here.`)
  run('npm', ['test'], { stdio: 'inherit' })
}
async function goPublic() {
  const url = forge.download(tag, `${id}.tar.gz`), notes = notesOf(read('CHANGELOG.md'), version)
  console.log(`\n${id} ${version}, for everybody with Nextcloud:\n\n${notes}\n\n${published ? `The release is on Forgejo already. It is entered in the store.` : `This pushes the tag ${tag}, publishes the release on Forgejo and enters it in the store.`} A version cannot be taken back once it is installed.`)
  const ask = createInterface({ input: process.stdin, output: process.stdout }), answer = await ask.question(`Type ${version} to publish it: `)
  ask.close()
  if (answer.trim() !== version) stop('Nothing was published.')
  if (!published) {
    if (!run('git', ['tag', '-l', tag]).trim()) run('git', ['tag', tag])
    run('git', ['push', '-q', 'origin', `refs/tags/${tag}`])
    await forge.publish(tag, `${info.match(/<name>(.*?)<\/name>/)[1]} ${version}`, notes, `${id}.tar.gz`, readFileSync(pack))
    console.log(`${forge.page}/releases/tag/${tag}`)
  }
  await sameAsSigned(url, readFileSync(pack))
  // Another address is for rehearsals only.
  await enter(url, signed(), storeToken, process.env.APP_STORE)
  console.log(`Published: https://apps.nextcloud.com/apps/${id}`)
}
const orStop = async (job) => { try { await job() } catch (e) { stop(e instanceof PublishError ? e.message : `${e.message}${e.cause ? ` (${e.cause.message})` : ''}\nIt broke off. Run it again: it goes on where it stopped.`) } }
if (publish) {
  await orStop(ready)
  if (published) { await orStop(goPublic); process.exit(0) }
}

run('npm', ['run', 'build'], { stdio: 'inherit' })
// Signed in a copy: the running container shows build/, and a signature there would be wrong after the next build.
rmSync(out, { recursive: true, force: true })
mkdirSync(out, { recursive: true })
cpSync(join(root, 'build', id), app, { recursive: true })

const dir = `/tmp/release-${id}`
const inside = (command, input) => run(docker, ['exec', '-i', '-u', 'www-data', name, 'sh', '-c', `umask 077; ${command}`], { input, encoding: 'buffer', maxBuffer: 1 << 28 })
try {
  inside(`rm -rf ${dir} && mkdir ${dir} && tar -x -C ${dir}`, run('tar', ['-c', '-C', out, id], { encoding: 'buffer', maxBuffer: 1 << 28 }))
  inside(`cat > ${dir}/key`, key)
  inside(`cat > ${dir}/crt`, cert)
  inside(`php occ integrity:sign-app --path=${dir}/${id} --privateKey=${dir}/key --certificate=${dir}/crt`)
  writeFileSync(join(app, 'appinfo/signature.json'), inside(`cat ${dir}/${id}/appinfo/signature.json`))
} finally { try { inside(`rm -rf ${dir}`) } catch { console.error(`The key may still be in the container ${name}, in ${dir}: remove it.`) } }

// Every file must be in the signature as it is here, or Nextcloud warns about the app.
const { hashes } = JSON.parse(readFileSync(join(app, 'appinfo/signature.json'), 'utf8'))
const files = run('find', ['.', '-type', 'f'], { cwd: app }).trim().split('\n').map((f) => f.slice(2)).filter((f) => f !== 'appinfo/signature.json')
const wrong = [...files.filter((f) => hashes[f] !== createHash('sha512').update(readFileSync(join(app, f))).digest('hex')), ...Object.keys(hashes).filter((f) => !files.includes(f))]
if (wrong.length) stop(`Not signed as they are: ${wrong.join(', ')}`)

run('tar', ['-czf', pack, '--owner=0', '--group=0', '--numeric-owner', '--mode=u=rwX,go=rX', '-C', out, id])
if (publish) {
  await orStop(tests)
  await orStop(goPublic)
} else console.log(`
${pack}

1. Push the tag:         git tag v${version} && git push origin v${version}
2. Make a release of it: ${repository.replace(/\.git$/, '')}/releases/new?tag=v${version}
   with ${id}.tar.gz as an attached file.
3. Enter it in the store: https://apps.nextcloud.com/developer/apps/releases/new
   Download:  ${repository.replace(/\.git$/, '')}/releases/download/v${version}/${id}.tar.gz
   Signature:
${signed().replace(/(.{64})/g, '$1\n')}`)
