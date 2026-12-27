// Puts the PHP side beside the built scripts in build/ropecanvas. In place, as a running container has the folder mounted.
import { copyFileSync, cpSync } from 'node:fs'
import { join } from 'node:path'

const root = join(import.meta.dirname, '..'), out = join(root, 'build/ropecanvas')
for (const dir of ['appinfo', 'img', 'lib', 'templates']) cpSync(join(root, dir), join(out, dir), { recursive: true })
copyFileSync(join(root, 'LICENSE'), join(out, 'LICENSE'))
