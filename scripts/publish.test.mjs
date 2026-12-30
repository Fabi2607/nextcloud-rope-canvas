import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { after, beforeEach, test } from 'node:test'
import { enter, forgejo, notesOf, sameAsSigned } from './publish.mjs'

// Stands in for Forgejo and the store: it notes what it is asked, and keeps one release.
const pack = Buffer.from('a package'), log = []
let release = null, refuse = ''
const server = createServer(async (q, a) => {
  const chunks = []
  for await (const c of q) chunks.push(c)
  const body = Buffer.concat(chunks), path = q.url, say = (status, x) => { a.writeHead(status, { 'Content-Type': 'application/json' }); a.end(JSON.stringify(x)) }
  log.push(`${q.method} ${path}`)
  if (path.startsWith('/team/app/releases/download/')) {
    assert.equal(q.headers.authorization, undefined)
    return release?.draft === false ? a.end(release.data) : say(404, {})
  }
  if (path === '/api/v1/apps/releases') {
    assert.equal(q.headers.authorization, 'Token store-secret')
    if (refuse) return say(400, { detail: refuse })
    assert.deepEqual(JSON.parse(body), { download: 'https://example.org/app.tar.gz', signature: 'c2ln', nightly: false })
    return say(201, {})
  }
  assert.equal(q.headers.authorization, 'token forge-secret')
  if (path === '/api/v1/repos/team/app') return say(200, { permissions: { push: true } })
  if (path === '/api/v1/repos/team/app/releases?limit=50') return say(200, release ? [release] : [])
  if (path === '/api/v1/repos/team/app/releases') { release = { id: 7, ...JSON.parse(body) }; return say(201, release) }
  if (path === '/api/v1/repos/team/app/releases/7/assets?name=app.tar.gz') {
    release.data = Buffer.from(await (await new Response(body, { headers: { 'Content-Type': q.headers['content-type'] } }).formData()).get('attachment').arrayBuffer())
    return say(201, {})
  }
  if (path === '/api/v1/repos/team/app/releases/7' && q.method === 'PATCH') { Object.assign(release, JSON.parse(body)); return say(200, release) }
  say(404, {})
})
await new Promise((yes) => server.listen(0, '127.0.0.1', yes))
const at = `http://127.0.0.1:${server.address().port}`, repo = forgejo(`${at}/team/app.git`, 'forge-secret')
beforeEach(() => { release = null; refuse = ''; log.length = 0 })
after(() => server.close())

test('takes the notes of one version from the changelog', () => {
  const text = '# Changelog\n\n## 1.2.0 – 2026-12-30\n\n- New\n\n## 1.1.0 – 2026-12-01\n\n- Old\n'
  assert.equal(notesOf(text, '1.2.0'), '- New')
  assert.equal(notesOf(text, '1.1.0'), '- Old')
  assert.throws(() => notesOf(text, '1.2'), /says nothing about 1\.2\./)
})

test('publishes a release only once its package is attached', async () => {
  assert.equal(await repo.mayWrite(), true)
  assert.equal(await repo.find('v1.2.0'), null)
  await repo.publish('v1.2.0', 'App 1.2.0', '- New', 'app.tar.gz', pack)
  assert.deepEqual(log.slice(2).map((x) => x.split(' ')[0]), ['POST', 'POST', 'PATCH'])
  assert.equal(release.draft, false)
  assert.equal(release.body, '- New')
  assert.equal((await repo.find('v1.2.0')).id, 7)
  await sameAsSigned(repo.download('v1.2.0', 'app.tar.gz'), pack)
})

test('stops where what is there is not what was signed', async () => {
  release = { id: 7, tag_name: 'v1.2.0', draft: false, data: Buffer.from('something else') }
  await assert.rejects(sameAsSigned(repo.download('v1.2.0', 'app.tar.gz'), pack), /not the package that was signed/)
})

test('enters the release in the store, and says why it refuses one', async () => {
  await enter('https://example.org/app.tar.gz', 'c2ln', 'store-secret', at)
  refuse = 'Signature is invalid'
  await assert.rejects(enter('https://example.org/app.tar.gz', 'c2ln', 'store-secret', at), /Signature is invalid/)
})
