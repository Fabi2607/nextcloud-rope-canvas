// The licences of the packages that the built scripts may contain parts of, as those ask for.
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

export function notices(root) {
  const { packages } = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8'))
  const all = Object.entries(packages).filter(([path, p]) => path && !p.dev && !p.optional && existsSync(join(root, path)))
  return `This app is built with parts of the following packages.\n\n${all.map(([path, p]) => {
    const dir = join(root, path), own = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
    // Some keep them in a folder.
    const files = readdirSync(dir, { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? (/^licen[cs]es$/i.test(f.name) ? readdirSync(join(dir, f.name)).map((x) => join(f.name, x)) : []) : /^(licen[cs]e|copying|notice|ofl)/i.test(f.name) ? [f.name] : []))
    return `${'='.repeat(78)}\n${path.split('node_modules/').pop()} ${p.version}, ${p.license ?? own.license ?? 'see its repository'}\n\n${files.map((f) => readFileSync(join(dir, f), 'utf8').trim()).join('\n\n')}`
  }).join('\n\n')}\n`
}
