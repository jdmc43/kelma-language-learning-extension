// @kelma/words, copied into the extension (it ships its files as they are, without a bundler):
// extension/vendor/kelma-words/, with the commit it came from. Run after updating the
// devDependency: npm run vendor:words
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
const from = new URL('../node_modules/@kelma/words/', import.meta.url)
const to = new URL('../extension/vendor/kelma-words/', import.meta.url)
const pkg = JSON.parse(await readFile(new URL('package.json', from), 'utf8'))
const lock = JSON.parse(await readFile(new URL('../package-lock.json', import.meta.url), 'utf8'))
const resolved = lock.packages?.['node_modules/@kelma/words']?.resolved || ''
await rm(to, { recursive: true, force: true })
await mkdir(to, { recursive: true })
// As .js (every browser serves an extension's .js as JavaScript), imports rewritten to match;
// node.mjs (Node's file reading) left out.
for (const name of await readdir(new URL('src/', from))) {
  if (name === 'node.mjs' || !/\.m?js$/.test(name)) continue
  const code = (await readFile(new URL(`src/${name}`, from), 'utf8')).replace(/(from\s+'\.\/[^']+)\.mjs'/g, "$1.js'")
  await writeFile(new URL(name.replace(/\.mjs$/, '.js'), to), code)
}
await writeFile(new URL('VERSION', to), `@kelma/words ${pkg.version}\n${resolved}\nApache-2.0: https://github.com/jdmc43/kelma-words\nDo not edit: npm run vendor:words\n`)
console.log(`vendored @kelma/words ${pkg.version} (${resolved.split('/').pop()})`)
