// Produce the native notices without embedding local Cargo registry paths.
// Keep copyright and notice files verbatim and reference repeated texts once.
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
const target = process.argv[2]
if (!['aarch64-linux-android', 'aarch64-apple-darwin'].includes(target))
  throw new Error('Unsupported target')
const read = (path) => readFileSync(path, 'utf8')
const metadata = JSON.parse(
  execFileSync(
    'cargo',
    ['metadata', '--locked', '--format-version', '1', '--filter-platform', target],
    { encoding: 'utf8', maxBuffer: 24 * 1024 * 1024 },
  ),
)
const texts = new Map()
function reference(text) {
  if (!texts.has(text)) texts.set(text, texts.size + 1)
  return '[' + texts.get(text) + ']'
}
const records = []
for (const pkg of metadata.packages
  .filter((p) => p.source)
  .sort((a, b) => a.name.localeCompare(b.name, 'en'))) {
  const dir = dirname(pkg.manifest_path)
  const names = readdirSync(dir)
    .filter(
      (n) =>
        /^(licenses?|licences?|unlicense|copying|notice|copyright)/i.test(n) &&
        statSync(join(dir, n)).isFile(),
    )
    .sort()
  if (pkg.license_file && !names.includes(pkg.license_file)) names.push(pkg.license_file)
  const ids = names.map((n) => reference(read(join(dir, n))))
  if (!ids.length) {
    if (!pkg.license?.includes('Apache-2.0')) throw new Error('Review license for ' + pkg.name)
    ids.push(reference(read('vendor/zxing/LICENSE')))
  }
  records.push(
    `${pkg.name} ${pkg.version} · ${pkg.license || 'see notice'} · ${ids.join(' ')}\nhttps://crates.io/crates/${pkg.name}/${pkg.version}`,
  )
}
if (target === 'aarch64-linux-android')
  records.push('ZXing core 3.5.3 · Apache-2.0 · ' + reference(read('vendor/zxing/LICENSE')))
const body =
  read('out/NOTICE.txt') +
  '\n\nRust dependencies (' +
  target +
  ')\n\n' +
  records.join('\n\n') +
  '\n\n' +
  [...texts].map(([text, id]) => '[' + id + ']\n' + text).join('\n\n')
writeFileSync('out/' + target + '-NOTICE.txt', body)
console.log('Native notices ·', records.length, 'packages,', texts.size, 'texts')
