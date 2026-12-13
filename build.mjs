import { cp, readFile, rm, writeFile } from 'node:fs/promises'

const source = new URL('./extension/', import.meta.url)
const manifest = JSON.parse(await readFile(new URL('manifest.json', source), 'utf8'))
for (const browser of ['chrome', 'firefox']) {
  const target = new URL(`./dist/${browser}/`, import.meta.url)
  await rm(target, { recursive: true, force: true })
  await cp(source, target, { recursive: true })
  const config = structuredClone(manifest)
  if (browser === 'chrome') {
    delete config.sidebar_action
    delete config.background.scripts
    delete config.browser_specific_settings
    // A copy-protected video's sound for its cards: asked when the learner turns it on.
    config.optional_permissions = [...new Set([...(config.optional_permissions || []), 'tabCapture'])]
  } else {
    delete config.side_panel
    delete config.background.service_worker
    config.permissions = config.permissions.filter(permission => permission !== 'sidePanel')
    // Sign-in, the page's subtitles and words, and the pages studied (library lookups with a Kelma account).
    config.browser_specific_settings.gecko.data_collection_permissions = { required: ['authenticationInfo', 'websiteContent', 'browsingActivity'] }
  }
  await writeFile(new URL('manifest.json', target), `${JSON.stringify(config, null, 2)}\n`)
}
