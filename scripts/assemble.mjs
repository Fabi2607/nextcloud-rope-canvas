// Puts the PHP side beside the built scripts in build/ropecanvas. In place, as a running container has the folder mounted.
import { copyFileSync, cpSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { notices } from './notices.mjs'

const root = join(import.meta.dirname, '..'), out = join(root, 'build/ropecanvas')
for (const dir of ['appinfo', 'img', 'lib', 'templates']) cpSync(join(root, dir), join(out, dir), { recursive: true })
for (const file of ['LICENSE', 'CHANGELOG.md', 'SECURITY.md']) copyFileSync(join(root, file), join(out, file))
writeFileSync(join(out, 'THIRD-PARTY.txt'), notices(root))
