import { readFileSync } from 'node:fs'
import { expect, test, type Browser, type Page } from '@playwright/test'

const URL = 'http://localhost:8088'
const auth = (user: string) => ({ Authorization: `Basic ${Buffer.from(`${user}:rope-canvas-${user}`).toString('base64')}`, 'OCS-APIRequest': 'true' })
const dav = (user: string, path: string) => `${URL}/remote.php/dav/files/${user}/${path.split('/').map(encodeURIComponent).join('/')}`

/** Signed in as this user, in a browser of their own; `errors` collects what the page complains about. */
async function as(browser: Browser, user: string): Promise<{ page: Page; errors: string[] }> {
  const page = await (await browser.newContext()).newPage()
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => { if (/Content.Security.Policy/i.test(m.text())) errors.push(m.text()) })
  await page.goto('/index.php/login')
  await page.locator('input[name=user]').fill(user)
  await page.locator('input[name=password]').fill(`rope-canvas-${user}`)
  await page.locator('button[type=submit]').first().click()
  await page.waitForURL((u) => !u.pathname.includes('login'))
  return { page, errors }
}
const bar = (p: Page) => p.getByRole('region', { name: 'Nextcloud' })
const title = (p: Page) => p.getByLabel('Design title')
const open = async (p: Page, path: string) => {
  await p.goto(`/index.php/apps/ropecanvas/?file=${encodeURIComponent(path)}`)
  await expect(bar(p).getByRole('status')).toHaveText('Saved in Nextcloud')
}
const save = (p: Page) => bar(p).getByRole('button', { name: 'Save to Nextcloud' }).click()
const saved = async (user: string, path: string) => (await fetch(dav(user, path), { headers: auth(user) })).json() as Promise<{ design: { title: string } }>

const FOLDER = `Rescue ${Date.now()}`

// Later tests use what earlier ones saved.
test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  // A folder of Anna's that Ben may change.
  expect((await fetch(dav('anna', FOLDER), { method: 'MKCOL', headers: auth('anna') })).status).toBe(201)
  const r = await fetch(`${URL}/ocs/v2.php/apps/files_sharing/api/v1/shares?format=json`, { method: 'POST', headers: { ...auth('anna'), 'Content-Type': 'application/json' }, body: JSON.stringify({ path: `/${FOLDER}`, shareType: 0, shareWith: 'ben', permissions: 15 }) })
  expect(r.status).toBe(200)
})

test.afterAll(async () => { await fetch(dav('anna', FOLDER), { method: 'DELETE', headers: auth('anna') }) })

test('a new drawing from Files is saved there, opens from there, and keeps its forces', async ({ browser }) => {
  const { page, errors } = await as(browser, 'anna')
  await page.goto(`/index.php/apps/files/?dir=/${encodeURIComponent(FOLDER)}`)
  await page.getByRole('button', { name: 'New', exact: true }).first().click()
  await page.getByRole('menuitem', { name: 'New rope drawing' }).click()
  await expect(bar(page)).toContainText('Not in Nextcloud yet')
  await title(page).fill('Tripod: Höhle')
  await save(page)
  const dialog = page.getByRole('dialog', { name: 'Save to Nextcloud' })
  await expect(dialog.getByLabel('Name')).toHaveValue('Tripod Höhle')
  await expect(dialog.getByLabel('Folder')).toHaveValue(`/${FOLDER}`)
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(bar(page).getByRole('status')).toHaveText('Saved in Nextcloud')
  expect((await saved('anna', `${FOLDER}/Tripod Höhle.ropecanvas.json`)).design.title).toBe('Tripod: Höhle')

  // Saving again goes to the same file.
  await title(page).fill('Tripod 2')
  await expect(bar(page).getByRole('status')).toHaveText('Changed since saved in Nextcloud')
  await save(page)
  await expect(bar(page).getByRole('status')).toHaveText('Saved in Nextcloud')
  expect((await saved('anna', `${FOLDER}/Tripod Höhle.ropecanvas.json`)).design.title).toBe('Tripod 2')

  // The way back, and a click on the file.
  await bar(page).getByRole('link', { name: 'Files' }).click()
  await page.getByRole('button', { name: 'Open in RopeCanvas: Tripod Höhle.ropecanvas.json' }).click()
  await expect(title(page)).toHaveValue('Tripod 2')

  // Nextcloud lets the worker that reckons the forces start.
  const worker = page.waitForEvent('worker')
  await page.getByRole('button', { name: 'Simulation', exact: true }).click()
  await worker
  expect(errors).toEqual([])
})

test('changes of others are brought in, and nothing is lost when both changed', async ({ browser }) => {
  const [a, b] = await Promise.all([as(browser, 'anna'), as(browser, 'ben')])
  const file = `/${FOLDER}/Tripod Höhle.ropecanvas.json`
  await open(a.page, file)
  await open(b.page, file)
  await expect(title(b.page)).toHaveValue('Tripod 2')

  // Only Ben changed it: Anna gets his when she opens it.
  await title(b.page).fill('From Ben')
  await save(b.page)
  await expect(bar(b.page).getByRole('status')).toHaveText('Saved in Nextcloud')
  await expect.poll(async () => (await saved('ben', file.slice(1))).design.title).toBe('From Ben')
  await open(a.page, file)
  await expect(title(a.page)).toHaveValue('From Ben')

  // Both changed it: Anna saves first, and Ben is asked.
  await title(a.page).fill('Anna again')
  await save(a.page)
  await expect.poll(async () => (await saved('anna', file.slice(1))).design.title).toBe('Anna again')
  await title(b.page).fill('Ben again')
  await save(b.page)
  const question = b.page.getByRole('dialog', { name: 'Changed on both sides' })
  await expect(question).toContainText('Anna again')
  await question.getByRole('button', { name: 'Cancel' }).click()
  await expect(bar(b.page).getByRole('status')).toHaveText('Changed since saved in Nextcloud')
  expect((await saved('ben', file.slice(1))).design.title).toBe('Anna again')

  await save(b.page)
  await question.getByRole('button', { name: 'Import' }).click()
  await expect(bar(b.page).getByRole('status')).toHaveText('Saved in Nextcloud')
  await expect(title(b.page)).toHaveValue('Ben again')
  expect((await saved('ben', file.slice(1))).design.title).toBe('Ben again')
  expect((await saved('anna', `${FOLDER}/Tripod Höhle (other version).ropecanvas.json`)).design.title).toBe('Anna again (imported)')
  expect([...a.errors, ...b.errors]).toEqual([])
})

const HANDBOOK = `${FOLDER}/Handbooks/2026/Our handbook`
/** The names of the files in a folder, and of its folders. */
const names = async (user: string, path: string): Promise<string[]> => {
  const text = await (await fetch(dav(user, path), { method: 'PROPFIND', headers: { ...auth(user), Depth: '1' } })).text()
  return [...text.matchAll(/<d:href>([^<]*)<\/d:href>/g)].slice(1).map((m) => decodeURIComponent(m[1]).replace(/\/$/, '').split('/').pop()!).sort()
}
const docTitle = (p: Page) => p.getByLabel('Document title')
const chapterTitle = async (user: string, file: string) => ((await (await fetch(dav(user, `${HANDBOOK}/chapters/${file}`), { headers: auth(user) })).json()) as { documents: { title: { en: string } }[] }).documents[0].title.en
/** The paths of the files that the page writes while it does something. */
async function writes(page: Page, job: () => Promise<void>): Promise<string[]> {
  const out: string[] = []
  const note = (r: { method: () => string; url: () => string }) => { if (r.method() === 'PUT') out.push(decodeURIComponent(r.url()).split('/Our handbook/')[1]) }
  page.on('request', note)
  await job()
  page.off('request', note)
  return out
}

test('a handbook is saved as a folder, and each user has a library of their own', async ({ browser }) => {
  const { page, errors } = await as(browser, 'anna')
  await page.goto('/index.php/apps/ropecanvas/')
  await page.getByRole('button', { name: 'Designs', exact: true }).click()
  const designs = page.getByRole('dialog', { name: 'Designs' })
  await designs.getByRole('button', { name: 'Examples' }).click()
  await designs.getByRole('region', { name: 'Hauling and lowering' }).getByRole('button', { name: /^Hauling and lowering Handbook/ }).click()
  await page.getByRole('button', { name: 'Edit a copy' }).click()
  await docTitle(page).fill('Our handbook')
  await save(page)
  const dialog = page.getByRole('dialog', { name: 'Save to Nextcloud' })
  await expect(dialog).toContainText('a file for each chapter')
  await dialog.getByLabel('Folder').fill(`/${FOLDER}/Handbooks/2026`)
  // It says so only once everything is there, however long the last file takes.
  await page.route((u) => u.pathname.endsWith('/handbook.ropecanvas.json'), async (r) => { if (r.request().method() === 'PUT') { for (const wait of [1000, 0]) { await expect(bar(page).getByRole('status')).toHaveText(/^Writing \d+ of \d+ files…$/); await expect(dialog.locator('.nc-progress')).toHaveText(/^Writing/); await page.waitForTimeout(wait) } } await r.continue() })
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(bar(page).getByRole('status')).toHaveText('Saved in Nextcloud')
  await page.unrouteAll()
  expect(await names('anna', HANDBOOK)).toEqual(expect.arrayContaining(['chapters', 'drawings', 'handbook.ropecanvas.json']))
  expect((await names('anna', `${HANDBOOK}/chapters`)).length).toBeGreaterThan(1)
  expect(await page.evaluate(async () => (await indexedDB.databases()).map((d) => d.name))).toContain('rope-canvas-nextcloud-anna')

  // Only what changed is written.
  await docTitle(page).fill('Our second handbook')
  await expect(bar(page).getByRole('status')).toHaveText('Changed since saved in Nextcloud')
  expect(await writes(page, async () => { await save(page); await expect(bar(page).getByRole('status')).toHaveText('Saved in Nextcloud') })).toEqual(['handbook.ropecanvas.json'])

  // Ben opens it with a click in Files, and the way back leads to its folder.
  const ben = await as(browser, 'ben')
  await ben.page.goto(`/index.php/apps/files/?dir=/${encodeURIComponent(HANDBOOK)}`)
  await ben.page.getByRole('button', { name: 'Open in RopeCanvas: handbook.ropecanvas.json' }).click()
  await expect(docTitle(ben.page)).toHaveValue('Our second handbook')
  await expect(bar(ben.page).getByRole('status')).toHaveText('Saved in Nextcloud')
  await expect(bar(ben.page).getByRole('link', { name: 'Files' })).toHaveAttribute('href', new RegExp(`${encodeURIComponent('/Our handbook')}$`))
  expect([...errors, ...ben.errors]).toEqual([])
})

test('two people work on chapters of one handbook', async ({ browser }) => {
  const [a, b] = await Promise.all([as(browser, 'anna'), as(browser, 'ben')])
  const [one, two] = await names('anna', `${HANDBOOK}/chapters`)
  // A click on a chapter's file opens that chapter, as part of its handbook.
  await Promise.all([open(a.page, `/${HANDBOOK}/chapters/${one}`), open(b.page, `/${HANDBOOK}/chapters/${two}`)])
  const old = await chapterTitle('anna', two)
  await expect(docTitle(b.page)).toHaveValue(old)
  await docTitle(a.page).fill('One by Anna')
  expect(await writes(a.page, async () => { await save(a.page); await expect(bar(a.page).getByRole('status')).toHaveText('Saved in Nextcloud') })).toEqual([`chapters/${one}`])

  // Different chapters: both changes stay, without a question.
  await docTitle(b.page).fill('Two by Ben')
  await expect(bar(b.page).getByRole('status')).toHaveText('Changed since saved in Nextcloud')
  expect(await writes(b.page, async () => { await save(b.page); await expect(bar(b.page).getByRole('status')).toHaveText('Saved in Nextcloud') })).toEqual([`chapters/${two}`])
  await expect(docTitle(b.page)).toHaveValue('Two by Ben')
  expect([await chapterTitle('anna', one), await chapterTitle('anna', two)]).toEqual(['One by Anna', 'Two by Ben'])

  // The same chapter: Anna is asked, and nothing is written until she answers.
  await open(a.page, `/${HANDBOOK}/chapters/${two}`)
  await expect(docTitle(a.page)).toHaveValue('Two by Ben')
  await docTitle(b.page).fill('Ben once more')
  await save(b.page)
  await expect.poll(() => chapterTitle('anna', two)).toBe('Ben once more')
  await docTitle(a.page).fill('Two by Anna')
  await save(a.page)
  const question = a.page.getByRole('dialog', { name: 'Changed on both sides' })
  await expect(question).toContainText('Ben once more')
  await question.getByRole('button', { name: 'Cancel' }).click()
  await expect(bar(a.page).getByRole('status')).toHaveText('Changed since saved in Nextcloud')
  expect(await chapterTitle('anna', two)).toBe('Ben once more')
  await expect(docTitle(a.page)).toHaveValue('Two by Anna')
  expect([...a.errors, ...b.errors]).toEqual([])
})

test('a file that changes while a handbook is being saved is not written over', async ({ browser }) => {
  const { page, errors } = await as(browser, 'ben')
  const [one] = await names('ben', `${HANDBOOK}/chapters`)
  await open(page, `/${HANDBOOK}/chapters/${one}`)
  await docTitle(page).fill('One by Ben')
  // Somebody else's version arrives after everything was read, just before ours is written.
  let turn = 0
  await page.route((u) => decodeURIComponent(u.pathname).endsWith(one), async (route) => {
    if (route.request().method() === 'PUT' && turn++ === 0) {
      const now = await (await fetch(dav('anna', `${HANDBOOK}/chapters/${one}`), { headers: auth('anna') })).json() as { documents: { title: { en: string } }[] }
      now.documents[0].title.en = 'One in between'
      await fetch(dav('anna', `${HANDBOOK}/chapters/${one}`), { method: 'PUT', headers: auth('anna'), body: JSON.stringify(now) })
    }
    await route.continue()
  })
  await save(page)
  await expect(page.getByRole('dialog', { name: 'Changed on both sides' })).toContainText('One in between')
  expect(await chapterTitle('anna', one)).toBe('One in between')
  expect(errors).toEqual([])
})

test('the file of a chapter that is taken out of a handbook goes with the next save', async ({ browser }) => {
  const { page, errors } = await as(browser, 'anna')
  await open(page, `/${HANDBOOK}/handbook.ropecanvas.json`)
  const chapters = () => names('anna', `${HANDBOOK}/chapters`), before = await chapters()
  // Somebody else's new chapter, which no handbook names yet.
  const early = await (await fetch(dav('ben', `${HANDBOOK}/chapters/${before[0]}`), { headers: auth('ben') })).json() as { documents: { id: string }[] }
  early.documents[0].id = 'early-chapter'
  expect((await fetch(dav('ben', `${HANDBOOK}/chapters/early.ropecanvas.json`), { method: 'PUT', headers: auth('ben'), body: JSON.stringify(early) })).status).toBe(201)
  const outline = page.getByRole('navigation', { name: 'Outline' })
  await outline.locator('.outline-item').filter({ hasText: 'Chapter' }).last().click()
  await outline.getByRole('button', { name: 'Delete' }).click()
  await save(page)
  await expect(page.locator('.toast')).toContainText(/unused files? removed/)
  await expect(bar(page).getByRole('status')).toHaveText('Saved in Nextcloud')
  const after = await chapters()
  expect(after).toContain('early.ropecanvas.json')
  expect(after.length).toBe(before.length)
  expect(errors).toEqual([])
})

test('a first save that was interrupted goes on with the next one', async ({ browser }) => {
  const { page, errors } = await as(browser, 'anna')
  await page.goto('/index.php/apps/ropecanvas/')
  await page.getByRole('button', { name: 'Designs', exact: true }).click()
  const designs = page.getByRole('dialog', { name: 'Designs' })
  await designs.getByRole('button', { name: 'Examples' }).click()
  await designs.getByRole('region', { name: 'Hauling and lowering' }).getByRole('button', { name: /^Hauling and lowering Handbook/ }).click()
  await page.getByRole('button', { name: 'Edit a copy' }).click()
  await docTitle(page).fill('Interrupted')
  // The network goes when the chapters are there and the handbook itself is not.
  await page.route((u) => u.pathname.endsWith('/handbook.ropecanvas.json'), (r) => (r.request().method() === 'PUT' ? r.abort() : r.continue()))
  await save(page)
  const dialog = page.getByRole('dialog', { name: 'Save to Nextcloud' })
  await dialog.getByLabel('Folder').fill(`/${FOLDER}`)
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(dialog.getByRole('alert')).toContainText('Nextcloud cannot be reached')
  expect(await names('anna', `${FOLDER}/Interrupted`)).toEqual(['chapters', 'drawings'])
  // Again from the dialog, which is still open, and then after a new start.
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(dialog.getByRole('alert')).toContainText('Nextcloud cannot be reached')
  await page.unrouteAll()
  await page.reload()
  await expect(bar(page).getByRole('status')).toHaveText('Changed since saved in Nextcloud')
  await save(page)
  await expect(bar(page).getByRole('status')).toHaveText('Saved in Nextcloud')
  expect(await names('anna', `${FOLDER}/Interrupted`)).toEqual(['chapters', 'drawings', 'handbook.ropecanvas.json'])
  expect(errors).toEqual([])
})

test('a document in one file opens, and gets a folder of its own when it is saved', async ({ browser }) => {
  const { page, errors } = await as(browser, 'anna')
  await page.goto('/index.php/apps/ropecanvas/')
  await page.getByRole('button', { name: 'Designs', exact: true }).click()
  const designs = page.getByRole('dialog', { name: 'Designs' })
  await designs.getByRole('button', { name: 'Documents' }).click()
  await designs.getByRole('button', { name: 'New notice' }).click()
  await docTitle(page).fill('Notice 1')
  await page.getByText('Export', { exact: true }).click()
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Document file, with its drawings' }).click()])
  expect((await fetch(dav('anna', `${FOLDER}/one.ropecanvas.json`), { method: 'PUT', headers: auth('anna'), body: readFileSync(await file.path()) })).status).toBe(201)

  const ben = await as(browser, 'ben')
  await ben.page.goto(`/index.php/apps/ropecanvas/?file=${encodeURIComponent(`/${FOLDER}/one.ropecanvas.json`)}`)
  await expect(docTitle(ben.page)).toHaveValue('Notice 1')
  await expect(bar(ben.page)).toContainText('Not in Nextcloud yet')
  await save(ben.page)
  const dialog = ben.page.getByRole('dialog', { name: 'Save to Nextcloud' })
  await dialog.getByLabel('Folder').fill(`/${FOLDER}`)
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(bar(ben.page).getByRole('status')).toHaveText('Saved in Nextcloud')
  expect(await names('anna', `${FOLDER}/Notice 1`)).toEqual(['notice.ropecanvas.json'])
  expect([...errors, ...ben.errors]).toEqual([])
})

test('says so when a file is gone', async ({ browser }) => {
  const { page } = await as(browser, 'ben')
  await page.goto('/index.php/apps/ropecanvas/?file=/nothing.ropecanvas.json')
  await expect(page.getByText('This file is no longer in Nextcloud.')).toBeVisible()
})

const lists = async (p: Page, tab: 'My designs' | 'Documents') => {
  await p.getByRole('button', { name: 'Designs', exact: true }).click()
  const d = p.getByRole('dialog', { name: 'Designs' })
  await d.getByRole('button', { name: tab }).first().click()
  return d
}
const move = async (from: string, to: string) => expect((await fetch(dav('anna', from), { method: 'MOVE', headers: { ...auth('anna'), Destination: dav('anna', to) } })).status).toBe(201)
const gone = async (path: string) => expect((await fetch(dav('anna', path), { headers: auth('anna') })).status).toBe(404)

test('a drawing opened from the lists is as it is in Nextcloud, also after it was moved', async ({ browser }) => {
  const { page, errors } = await as(browser, 'anna')
  const status = bar(page).getByRole('status')
  await page.goto(`/index.php/apps/ropecanvas/?folder=${encodeURIComponent(`/${FOLDER}`)}`)
  await title(page).fill('Listed')
  await save(page)
  await page.getByRole('dialog', { name: 'Save to Nextcloud' }).getByRole('button', { name: 'Save' }).click()
  await expect(status).toHaveText('Saved in Nextcloud')
  const file = `${FOLDER}/Listed.ropecanvas.json`, moved = `${FOLDER}/Handbooks/Renamed.ropecanvas.json`
  const change = async (path: string, to: string) => {
    const now = await saved('ben', path)
    now.design.title = to
    expect((await fetch(dav('ben', path), { method: 'PUT', headers: auth('ben'), body: JSON.stringify(now) })).ok).toBe(true)
  }
  const away = async () => { const d = await lists(page, 'My designs'); await d.getByRole('button', { name: 'New design' }).click(); await expect(bar(page)).toContainText('Not in Nextcloud yet') }

  // The list says where it is, and whether it was changed here since.
  await title(page).fill('Listed 2')
  let d = await lists(page, 'My designs')
  await expect(d.getByText(`Nextcloud, changed here since: /${FOLDER}/Listed`)).toBeVisible()
  await d.getByRole('button', { name: 'Close' }).click()
  await save(page)
  await expect(status).toHaveText('Saved in Nextcloud')
  await away()

  // Changed by Ben only: his is brought in when it is opened from the list.
  await change(file, 'Listed by Ben')
  d = await lists(page, 'My designs')
  await d.getByText(`Nextcloud: /${FOLDER}/Listed`).click()
  await expect(title(page)).toHaveValue('Listed by Ben')
  await expect(status).toHaveText('Saved in Nextcloud')

  // Changed here as well: nothing happens until she asks for it.
  await title(page).fill('Listed by Anna')
  await expect(status).toHaveText('Changed since saved in Nextcloud')
  await away()
  await change(file, 'Ben once more')
  d = await lists(page, 'My designs')
  await d.getByText(`Nextcloud, changed here since: /${FOLDER}/Listed`).click()
  await expect(status).toHaveText('Changed by others and here since saved in Nextcloud')
  await expect(title(page)).toHaveValue('Listed by Anna')
  await bar(page).getByRole('button', { name: 'Bring in their changes' }).click()
  const question = page.getByRole('dialog', { name: 'Changed on both sides' })
  await expect(question).toContainText('Ben once more')
  await question.getByRole('combobox').selectOption('theirs')
  await question.getByRole('button', { name: 'Import' }).click()
  await expect(title(page)).toHaveValue('Ben once more')
  await expect(status).toHaveText('Saved in Nextcloud')

  // Moved and renamed while it is open: the save follows it.
  await move(file, moved)
  await title(page).fill('After the move')
  await save(page)
  await expect(status).toHaveText('Saved in Nextcloud')
  await expect(bar(page)).toContainText('Renamed')
  expect((await saved('anna', moved)).design.title).toBe('After the move')
  await gone(file)

  // Deleted: it can be saved in a new place.
  await fetch(dav('anna', moved), { method: 'DELETE', headers: auth('anna') })
  await page.reload()
  await expect(status).toHaveText('No longer in Nextcloud')
  await save(page)
  const dialog = page.getByRole('dialog', { name: 'Save to Nextcloud' })
  await expect(dialog.getByLabel('Folder')).toHaveValue(`/${FOLDER}/Handbooks`)
  await dialog.getByLabel('Name').fill('Again')
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(status).toHaveText('Saved in Nextcloud')
  expect((await saved('anna', `${FOLDER}/Handbooks/Again.ropecanvas.json`)).design.title).toBe('After the move')
  expect(errors).toEqual([])
})

test('a handbook opened from the lists is as it is in Nextcloud, also after it was moved', async ({ browser }) => {
  const { page, errors } = await as(browser, 'anna')
  const status = bar(page).getByRole('status'), moved = `${FOLDER}/Moved handbook`
  await open(page, `/${HANDBOOK}/handbook.ropecanvas.json`)
  let d = await lists(page, 'Documents')
  // The handbook and its chapters.
  expect(await d.getByText(`Nextcloud: /${HANDBOOK}`).count()).toBeGreaterThan(1)
  await d.getByRole('button', { name: 'New notice' }).click()
  await expect(bar(page)).toContainText('Not in Nextcloud yet')

  await move(HANDBOOK, moved)
  const path = `${moved}/handbook.ropecanvas.json`
  const book = async () => (await (await fetch(dav('ben', path), { headers: auth('ben') })).json()) as { documents: { title: { en: string } }[] }
  const now = await book()
  now.documents[0].title.en = 'Handbook by Ben'
  expect((await fetch(dav('ben', path), { method: 'PUT', headers: auth('ben'), body: JSON.stringify(now) })).ok).toBe(true)
  d = await lists(page, 'Documents')
  await d.getByRole('list', { name: 'Handbooks' }).getByText(`Nextcloud: /${HANDBOOK}`).first().click()
  await expect(docTitle(page)).toHaveValue('Handbook by Ben')
  await expect(bar(page)).toContainText('Moved handbook')
  await expect(status).toHaveText('Saved in Nextcloud')
  await docTitle(page).fill('Handbook by both')
  await expect(status).toHaveText('Changed since saved in Nextcloud')
  await save(page)
  await expect(status).toHaveText('Saved in Nextcloud')
  expect((await book()).documents[0].title.en).toBe('Handbook by both')
  await gone(HANDBOOK)
  expect(errors).toEqual([])
})

const PACK = readFileSync('node_modules/rope-canvas/e2e/fixtures/test-content.ropecanvas-pack.json', 'utf8')
const PACKS = `${FOLDER}/Packs`
const putPack = async (name: string, file = 'team.ropecanvas-pack.json') => { const r = await fetch(dav('anna', `${PACKS}/${file}`), { method: 'PUT', headers: auth('anna'), body: JSON.stringify({ ...JSON.parse(PACK), name }) }); expect(r.ok).toBe(true) }
const content = async (p: Page) => {
  await p.goto('/index.php/apps/ropecanvas/')
  await p.getByRole('button', { name: 'Designs', exact: true }).click()
  const d = p.getByRole('dialog', { name: 'Designs' })
  await d.getByRole('button', { name: 'Content', exact: true }).click()
  return d
}

test('content packs come from a folder, follow its changes, and go with it', async ({ browser }) => {
  await fetch(dav('anna', PACKS), { method: 'MKCOL', headers: auth('anna') })
  await putPack('Team pack')
  const { page, errors } = await as(browser, 'ben')
  let d = await content(page)
  await d.getByRole('button', { name: 'Use packs from Nextcloud…' }).click()
  const choice = d.getByRole('region', { name: 'Choose a folder with content packs' })
  await expect(choice.getByRole('button', { name: 'Use the packs in this folder' })).toBeDisabled()
  await choice.getByRole('button', { name: FOLDER, exact: true }).click()
  await choice.getByRole('button', { name: 'Packs', exact: true }).click()
  await expect(choice).toContainText('Content packs here: team.')
  await choice.getByRole('button', { name: 'Use the packs in this folder' }).click()
  const pack = (name: string) => d.getByRole('listitem', { name, exact: true })
  await expect(pack('Team pack')).toContainText('From Nextcloud')
  await expect(pack('Team pack').getByRole('button', { name: /Remove|logo/ })).toHaveCount(0)

  // Replaced there, it is here with the next start. One that cannot be read changes nothing.
  await putPack('Team pack 2')
  d = await content(page)
  await expect(pack('Team pack 2')).toBeVisible()
  await fetch(dav('anna', `${PACKS}/team.ropecanvas-pack.json`), { method: 'PUT', headers: auth('anna'), body: '{"format": "ropecanvas-pack"' })
  await d.getByRole('button', { name: 'Look for changes' }).click()
  await expect(d.getByRole('alert')).toContainText('The version from before stays in use')
  await expect(pack('Team pack 2')).toBeVisible()

  // Without a connection to the files the copy goes on.
  await page.route(/remote\.php/, (r) => r.abort())
  d = await content(page)
  await expect(pack('Team pack 2')).toBeVisible()
  await page.unrouteAll()

  // Turned off, it stays off, for this person.
  await pack('Team pack 2').getByLabel('In use').uncheck()
  d = await content(page)
  await expect(pack('Team pack 2').getByLabel('In use')).not.toBeChecked()

  await fetch(dav('anna', PACKS), { method: 'DELETE', headers: auth('anna') })
  d = await content(page)
  await expect(d.getByRole('alert')).toContainText('is no longer there for you')
  await expect(d.getByText('No content packs installed.')).toBeVisible()
  await d.getByRole('button', { name: 'Stop using this folder' }).click()
  await expect(d.getByRole('button', { name: 'Use packs from Nextcloud…' })).toBeVisible()
  expect(errors).toEqual([])
})

test('a click on a pack in Files installs it', async ({ browser }) => {
  expect((await fetch(dav('anna', `${FOLDER}/one.ropecanvas-pack.json`), { method: 'PUT', headers: auth('anna'), body: PACK })).status).toBe(201)
  const { page, errors } = await as(browser, 'anna')
  await page.goto(`/index.php/apps/files/?dir=/${encodeURIComponent(FOLDER)}`)
  await page.getByRole('button', { name: 'Install in RopeCanvas: one.ropecanvas-pack.json' }).click()
  await expect(page.locator('.toast')).toContainText('Installed “Test content”')
  const d = await content(page)
  await expect(d.getByRole('listitem', { name: 'Test content', exact: true })).toContainText('Imported')
  expect(errors).toEqual([])
})
