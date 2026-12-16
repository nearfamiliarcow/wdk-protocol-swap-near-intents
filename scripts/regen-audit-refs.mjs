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

// Regenerates the PLAN-AUDIT.md line refs against the working tree (dev tool, not shipped).
// Refs: `file:fn:line[-line]`, `file:line[-line]`, `:fn:line`, `:line` (the file is taken from the
// previous ref in the same row; `P` is the protocol file). Each ref is read at a base commit (its
// line text), then found again in the current file: the k-th identical line inside the named
// function (or the whole file). Checks: same text, and for named refs the line lies inside the
// function. Usage: node scripts/regen-audit-refs.mjs [--write] [base commits...]

import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'

const args = process.argv.slice(2)
const write = args.includes('--write')
const bases = args.filter(a => a !== '--write')
const BASES = bases.length ? bases : ['HEAD']
const P = 'src/near-intents-swidge-protocol.js'
const AUDIT = 'PLAN-AUDIT.md'

const cache = new Map()
function lines (file, rev) {
  const key = `${rev ?? 'WORKTREE'}:${file}`
  if (!cache.has(key)) {
    let text = ''
    try {
      text = rev ? execFileSync('git', ['show', `${rev}:${file}`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }) : readFileSync(file, 'utf8')
    } catch {
      // The file does not exist at that base commit (e.g. a module added later): no lines.
    }
    cache.set(key, text === '' ? [] : text.split('\n'))
  }
  return cache.get(key)
}

/** 1-based [definition line, closing brace line] of a function or method, or null. */
export function fnRange (src, name) {
  const esc = name.replace(/[$#]/g, '\\$&')
  const def = new RegExp(`^(\\s*)(export\\s+)?(default\\s+)?(async\\s+)?(function\\s+)?(static\\s+)?#?${esc}\\s*\\(`)
  const hits = []
  src.forEach((l, i) => { if (def.test(l) && (/\bfunction\b/.test(l) || /\{\s*$/.test(l))) hits.push(i) })
  if (hits.length !== 1) return null
  const start = hits[0]
  const indent = src[start].match(/^(\s*)/)[1]
  for (let i = start + 1; i < src.length; i++) {
    if (src[i].startsWith(indent + '}')) return [start + 1, i + 1]
  }
  return null
}

function locate (file, fn, oldLine) {
  const cur = lines(file)
  const range = fn ? fnRange(cur, fn) : [1, cur.length]
  if (!range) return { error: `function ${fn} not found now` }

  // A named ref that is the definition line in some base stays the definition line (even if
  // the signature changed since). This also picks the right base for each ref.
  if (fn) {
    for (const rev of BASES) {
      const oldRange = fnRange(lines(file, rev), fn)
      if (oldRange && oldRange[0] === oldLine) return { line: range[0], rev, text: cur[range[0] - 1], range, def: true }
    }
  }

  // Otherwise: the k-th identical non-trivial line inside the function (or file).
  for (const rev of BASES) {
    const old = lines(file, rev)
    const text = old[oldLine - 1]
    if (text === undefined || /^\s*[})\]]*[;,]?\s*$/.test(text)) continue
    const oldRange = fn ? fnRange(old, fn) : [1, old.length]
    if (!oldRange || oldLine < oldRange[0] || oldLine > oldRange[1]) continue
    const k = old.slice(oldRange[0] - 1, oldLine).filter(l => l === text).length
    let seen = 0
    for (let i = range[0]; i <= range[1]; i++) {
      if (cur[i - 1] === text && ++seen === k) return { line: i, rev, text, range }
    }
    return { error: `text not found now: ${text.trim()}` }
  }
  return { error: 'no base commit where the ref lands on a non-trivial line inside the function' }
}

const REF = /`([A-Za-z0-9_./-]*):(?:([A-Za-z_#$][\w$#]*):)?(\d+)(?:-(\d+))?`/g
const audit = readFileSync(AUDIT, 'utf8').split('\n')
let checked = 0
const problems = []

const out = audit.map((row, r) => {
  let file = null
  return row.replace(REF, (all, f, fn, a, b) => {
    if (f) file = f === 'P' ? P : f
    if (!file || !file.endsWith('.js')) return all
    const res = [locate(file, fn, Number(a))]
    if (b) {
      // Range end: same offset from the start, and the same text as in the start's base.
      const start = res[0]
      if (start.error) res.push(start)
      else {
        const line = start.line + Number(b) - Number(a)
        const text = lines(file, start.rev)[Number(b) - 1]
        res.push(text === lines(file)[line - 1] ? { line, rev: start.rev, text, range: start.range } : { error: `range end text differs: ${text?.trim()}` })
      }
    }
    for (const x of res) {
      checked++
      if (x.error) { problems.push(`L${r + 1} ${all}: ${x.error}`); continue }
      if (lines(file)[x.line - 1] !== x.text) problems.push(`L${r + 1} ${all}: text differs`)
      if (fn && (x.line < x.range[0] || x.line > x.range[1])) problems.push(`L${r + 1} ${all}: outside ${fn}`)
    }
    if (res.some(x => x.error)) return all
    const rebuilt = `\`${f}:${fn ? fn + ':' : ''}${res.map(x => x.line).join('-')}\``
    console.log(`L${r + 1}: ${all} -> ${rebuilt} [${res[0].rev}${fn ? ` ${fn} ${res[0].range.join('-')}` : ''}] ${res[0].text.trim().slice(0, 60)}`)
    return rebuilt
  })
})

console.log(`\nline numbers checked: ${checked}; problems: ${problems.length}`)
for (const p of problems) console.log('  ' + p)
if (write && problems.length === 0) writeFileSync(AUDIT, out.join('\n'))
