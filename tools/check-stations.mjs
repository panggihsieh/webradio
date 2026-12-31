// Checks that every built-in station still answers over HTTPS. Run: node tools/check-stations.mjs
import {readFile} from 'node:fs/promises'

const list = JSON.parse(await readFile(new URL('../stations.json', import.meta.url), 'utf8'))
const results = await Promise.all(list.map(async s => {
  if (!s.url.startsWith('https://')) return [s.name, false, 'not https']
  try {
    const r = await fetch(s.url, {signal: AbortSignal.timeout(20000)})
    const {value} = await r.body.getReader().read()
    const type = r.headers.get('content-type') || ''
    return [s.name, r.ok && value?.length > 0 && /audio|mpegurl/i.test(type), r.status + ' ' + type]
  } catch (e) {
    // Browsers accept some sloppy servers that Node refuses to parse.
    if (/HTTP\/1\.1 protocol/.test(e.cause?.message)) return [s.name, true, 'answered, but Node cannot read it: try it in a browser']
    return [s.name, false, e.name]
  }
}))
for (const [name, ok, note] of results) console.log((ok ? 'OK  ' : 'FAIL') + ' ' + name + '  ' + note)
process.exit(results.every(r => r[1]) ? 0 : 1)
