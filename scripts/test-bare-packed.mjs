// Copyright 2026 Defuse Labs
//
// Licensed under the Apache License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License.
// You may obtain a copy of the License at
//
//     http://www.apache.org/licenses/LICENSE-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.

// `npm run test:bare-packed` (WDK review M16 and M19): packs this package, installs the tarball
// and @tetherto/wdk into tmp/bare-packed (ignored by git) from the local npm cache only
// (`--offline`: no network), checks there is one @tetherto/wdk-wallet, then copies
// tests/bare/packed-flow.js there and runs the main flow from the packed Bare entry with the
// `bare` binary from devDependencies. Run `npm install` once first so the cache has the
// dependencies.

import { execFileSync, spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const dir = join(root, 'tmp', 'bare-packed')
const windows = process.platform === 'win32'
const npm = windows ? 'npm.cmd' : 'npm'
const bare = join(root, 'node_modules', '.bin', windows ? 'bare.cmd' : 'bare')

rmSync(dir, { recursive: true, force: true })
mkdirSync(dir, { recursive: true })

const packed = execFileSync(npm, ['pack', '--silent', '--pack-destination', dir], { cwd: root, encoding: 'utf8' })
const tarball = packed.trim().split('\n').pop()
console.log(`packed ${tarball}`)

writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'bare-packed-check', private: true, type: 'module' }, null, 2) + '\n')

// M16: the tarball installs next to WDK core (the version in devDependencies) with a single
// copy of @tetherto/wdk-wallet.
const { devDependencies } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const wdk = `@tetherto/wdk@${devDependencies['@tetherto/wdk']}`
execFileSync(npm, ['install', '--offline', '--no-audit', '--no-fund', `./${tarball}`, wdk], { cwd: dir, stdio: 'inherit' })

const tree = JSON.parse(execFileSync(npm, ['ls', '@tetherto/wdk-wallet', '--all', '--json'], { cwd: dir, encoding: 'utf8' }))
const versions = new Set()
;(function collect (node) {
  for (const [name, child] of Object.entries(node.dependencies ?? {})) {
    if (name === '@tetherto/wdk-wallet') versions.add(child.version)
    collect(child)
  }
})(tree)
if (versions.size !== 1) {
  console.error(`expected one @tetherto/wdk-wallet version, found: ${[...versions].join(', ') || 'none'}`)
  process.exit(1)
}
console.log(`packed install with ${wdk}: one @tetherto/wdk-wallet (${[...versions][0]})`)

copyFileSync(join(root, 'tests', 'bare', 'packed-flow.js'), join(dir, 'packed-flow.js'))

const result = spawnSync(bare, ['packed-flow.js'], { cwd: dir, stdio: 'inherit' })
process.exit(result.status ?? 1)
