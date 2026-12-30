// Signs a release that Forgejo has built, and publishes it in the Nextcloud app store:
//   npm run release            the newest release
//   npm run release -- v1.2.3  this one
// It downloads the unsigned package from the release, checks that a build of the same tag on this computer gives the
// same files, and asks. Then it adds the signature of the files, attaches the signed package to the release and enters
// it in the store. If it breaks off, run it again. The key never leaves this computer: it is in ~/.nextcloud/certificates,
// beside the certificate and the tokens of Forgejo and the store. Nextcloud's own command signs the files, in the test
// Nextcloud that start.sh starts.
import { execFileSync } from 'node:child_process'
import { createHash, sign, X509Certificate, createPrivateKey } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { PublishError, enter, fetched, forgejo } from './publish.mjs'

const root = join(import.meta.dirname, '..'), big = 1 << 28
const run = (cmd, args, options = {}) => execFileSync(cmd, args, { cwd: root, encoding: 'utf8', stdio: ['pipe', 'pipe', 'inherit'], maxBuffer: big, ...options })
const stop = (why) => { throw new PublishError(why) }
const info = readFileSync(join(root, 'appinfo/info.xml'), 'utf8'), id = info.match(/<id>(.*?)<\/id>/)[1]
const repository = info.match(/<repository[^>]*>(.*?)<\/repository>/)[1], page = repository.replace(/\.git$/, '')
const keys = process.env.CERTIFICATES ?? join(homedir(), '.nextcloud/certificates')
const out = join(root, 'build/release'), unsigned = `${id}-unsigned.tar.gz`, name = `${id}.tar.gz`

function secret(file, where) {
  const path = join(keys, file)
  if (!existsSync(path)) stop(`${path} is missing: ${where}`)
  return readFileSync(path)
}
const files = (dir) => run('find', ['.', '!', '-type', 'd'], { cwd: dir }).trim().split('\n').map((f) => f.slice(2)).sort()
const hash = (dir, f) => createHash('sha512').update(readFileSync(join(dir, f))).digest('hex')
/** What differs between two folders, by name. */
const differ = (a, b) => { const x = files(a), y = files(b); return [...x.filter((f) => !y.includes(f)), ...y.filter((f) => !x.includes(f)), ...x.filter((f) => y.includes(f) && hash(a, f) !== hash(b, f))] }
function unpack(data, where) {
  const dir = join(out, where)
  mkdirSync(dir, { recursive: true })
  run('tar', ['-xz', '-C', dir], { input: data })
  return join(dir, id)
}

/** The same build, on this computer. */
function build(tag) {
  const src = join(out, 'source')
  mkdirSync(src)
  run('tar', ['-x', '-C', src], { input: run('git', ['archive', tag], { encoding: 'buffer' }) })
  console.log(`Building ${tag} here, to compare…`)
  for (const args of [['ci', '--no-audit', '--no-fund'], ['run', 'build']]) run('npm', args, { cwd: src, stdio: ['ignore', 'ignore', 'inherit'] })
  return join(src, 'build', id)
}

/** Nextcloud's signature of every file, made in the test Nextcloud. */
function signFiles(app, key, cert) {
  const docker = ['docker', 'podman'].find((c) => { try { execFileSync(c, ['--version'], { stdio: 'ignore' }); return true } catch { return false } })
  const container = `${id}-nextcloud`, dir = `/tmp/release-${id}`
  const inside = (command, input) => run(docker, ['exec', '-i', '-u', 'www-data', container, 'sh', '-c', `umask 077; ${command}`], { input, encoding: 'buffer' })
  try { inside('true') } catch { stop('The test Nextcloud is needed to sign the files: run ./start.sh.') }
  try {
    inside(`rm -rf ${dir} && mkdir ${dir} && tar -x -C ${dir}`, run('tar', ['-c', '-C', join(app, '..'), id], { encoding: 'buffer' }))
    inside(`cat > ${dir}/key`, key)
    inside(`cat > ${dir}/crt`, cert)
    inside(`php occ integrity:sign-app --path=${dir}/${id} --privateKey=${dir}/key --certificate=${dir}/crt`)
    writeFileSync(join(app, 'appinfo/signature.json'), inside(`cat ${dir}/${id}/appinfo/signature.json`))
  } finally { try { inside(`rm -rf ${dir}`) } catch { console.error(`The key may still be in the container ${container}, in ${dir}: remove it.`) } }
}
/** Stops unless this is the built app and nothing more than its signature. */
function check(app, built) {
  const extra = differ(app, built).filter((f) => f !== 'appinfo/signature.json')
  if (extra.length) stop(`The signed package has other files than the build: ${extra.join(', ')}`)
  const { hashes } = JSON.parse(readFileSync(join(app, 'appinfo/signature.json'), 'utf8')), here = files(built)
  const wrong = [...here.filter((f) => hashes[f] !== hash(built, f)), ...Object.keys(hashes).filter((f) => !here.includes(f))]
  if (wrong.length) stop(`Not signed as they are: ${wrong.join(', ')}`)
}

async function main() {
  if (!process.stdin.isTTY) stop('This asks before it publishes, so it needs a terminal.')
  const key = secret(`${id}.key`, '“Publishing” in README.md says how to get it.'), cert = secret(`${id}.crt`, '“Publishing” in README.md says how to get it.')
  const x509 = new X509Certificate(cert), own = createPrivateKey(key)
  if (!x509.checkPrivateKey(own)) stop('The certificate does not belong to the key.')
  if (!x509.subject.split('\n').includes(`CN=${id}`)) stop(`The certificate is not for ${id}.`)
  if (new Date(x509.validTo) < new Date()) stop(`The certificate ran out on ${x509.validTo}.`)
  const forge = forgejo(repository, secret('forgejo.token', `a token of ${new URL(repository).origin}/user/settings/applications that may write to repositories.`).toString().trim())
  const storeToken = secret('store.token', 'the token at https://apps.nextcloud.com/account/token.').toString().trim()
  if (!(await forge.mayWrite())) stop(`The token may not write to ${page}.`)

  const release = await forge.find(process.argv[2])
  if (!release) stop(`There is no ${process.argv[2] ?? 'release'} at ${page}/releases.`)
  const tag = release.tag_name, version = tag.replace(/^v/, ''), has = (n) => release.assets.some((a) => a.name === n)
  if (release.draft) stop(`${tag} is still a draft. Publish it at ${page}/releases first.`)
  if (!has(unsigned)) stop(`Forgejo has not attached ${unsigned} to ${tag} yet. See ${page}/actions.`)
  run('git', ['fetch', '-q', 'origin', 'main', `+refs/tags/${tag}:refs/tags/${tag}`])
  try { run('git', ['merge-base', '--is-ancestor', tag, 'origin/main']) } catch { stop(`${tag} is not on main.`) }

  rmSync(out, { recursive: true, force: true })
  const app = unpack(await fetched(forge.download(tag, unsigned)), 'forgejo'), built = build(tag)
  const other = differ(app, built)
  if (other.length) stop(`Forgejo's package is not what ${tag} builds here. Do not sign it before you know why. Different: ${other.join(', ')}`)
  if (!readFileSync(join(app, 'appinfo/info.xml'), 'utf8').includes(`<version>${version}</version>`)) stop(`The package does not have version ${version}.`)
  console.log(`Forgejo's package is the same as the build here: ${files(built).length} files.`)

  console.log(`\n${id} ${version}, for everybody with Nextcloud:\n\n${release.body}\n`)
  const ask = createInterface({ input: process.stdin, output: process.stdout }), answer = await ask.question(`Type ${version} to sign it and publish it in the store: `)
  ask.close()
  if (answer.trim() !== version) stop('Nothing was signed or published.')

  const url = forge.download(tag, name)
  if (!has(name)) {
    signFiles(app, key, cert)
    check(app, built)
    run('tar', ['-czf', join(out, name), '--owner=0', '--group=0', '--numeric-owner', '--mode=u=rwX,go=rX', '-C', join(app, '..'), id])
    await forge.attach(release, name, readFileSync(join(out, name)))
  }
  // Signed as everybody gets it, also where an earlier try had attached it.
  const data = await fetched(url)
  check(unpack(data, 'signed'), built)
  await enter(url, sign('sha512', data, own).toString('base64'), storeToken, process.env.APP_STORE)
  console.log(`Published: https://apps.nextcloud.com/apps/${id}`)
}
try { await main() } catch (e) { console.error(e instanceof PublishError ? e.message : `${e.message}${e.cause ? ` (${e.cause.message})` : ''}\nIt broke off. Run it again.`); process.exitCode = 1 }
