// Makes a release for the Nextcloud app store: builds the app, signs its files, packs it and signs the package.
// It uploads nothing; it says at the end what is left to do. The key and the certificate stay in ~/.nextcloud/certificates.
// Nextcloud's own command signs the files, in the test Nextcloud that start.sh starts.
import { execFileSync } from 'node:child_process'
import { createHash, sign, X509Certificate, createPrivateKey } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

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

run('npm', ['run', 'build'], { stdio: 'inherit' })
// Signed in a copy: the running container shows build/, and a signature there would be wrong after the next build.
const out = join(root, 'build/release'), app = join(out, id), pack = join(out, `${id}.tar.gz`)
rmSync(out, { recursive: true, force: true })
mkdirSync(out, { recursive: true })
cpSync(join(root, 'build', id), app, { recursive: true })

const docker = ['docker', 'podman'].find((c) => { try { execFileSync(c, ['--version'], { stdio: 'ignore' }); return true } catch { return false } })
if (!docker) stop('Docker or Podman is needed.')
const name = `${id}-nextcloud`, dir = `/tmp/release-${id}`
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
console.log(`
${pack}

1. Push the tag:         git tag v${version} && git push origin v${version}
2. Make a release of it: ${repository.replace(/\.git$/, '')}/releases/new?tag=v${version}
   with ${id}.tar.gz as an attached file.
3. Enter it in the store: https://apps.nextcloud.com/developer/apps/releases/new
   Download:  ${repository.replace(/\.git$/, '')}/releases/download/v${version}/${id}.tar.gz
   Signature:
${sign('sha512', readFileSync(pack), createPrivateKey(key)).toString('base64').replace(/(.{64})/g, '$1\n')}`)
