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

// Mainnet test harness (plan T6, P5). SPENDS REAL FUNDS. Needs Tyler's OK before any run.
//
//   NEAR_INTENTS_MAINNET_TEST=I_UNDERSTAND_THIS_SPENDS_FUNDS \
//   NEAR_INTENTS_MAINNET_SEED='twelve words ...' \
//   npm run test:mainnet -- usdc-base-arb-exact-in
//
// `npm run test:mainnet -- --list` lists the cases. See tests/mainnet/README.md.
// Not part of `npm test`: jest ignores tests/mainnet/.

'use strict'

import {
  DEFAULT_MAX_USD,
  MAX_USD_VAR,
  MainnetRefusal,
  UsdBudget,
  assertNoEnvFile,
  assertOptIn,
  readUsd,
  takeSeed
} from './lib/guard.js'

async function main (args) {
  if (args.includes('--list') || args.includes('--help')) {
    const { CASES } = await import('./cases/index.js')
    console.log('Cases (run one or more by name, or "all"):')
    for (const c of CASES) console.log(`  ${c.name.padEnd(24)} wallets: ${c.wallets.join(', ')}${c.needsApiKey ? '; needs NEAR_INTENTS_API_KEY' : ''}\n  ${' '.repeat(24)} ${c.plan}`)
    return 0
  }

  // Gates first, before any wallet or network access.
  assertOptIn(process.env)
  assertNoEnvFile(process.execArgv, process.env.NODE_OPTIONS)
  const maxUsd = readUsd(process.env, MAX_USD_VAR, DEFAULT_MAX_USD)

  const { CASES } = await import('./cases/index.js')
  const selected = args.includes('all') ? CASES : args.map(name => CASES.find(c => c.name === name) ?? name)
  const unknown = selected.filter(c => typeof c === 'string')
  if (selected.length === 0 || unknown.length > 0) {
    throw new MainnetRefusal(`Name the cases to run (unknown: ${unknown.join(', ') || 'none given'}). Use --list.`)
  }

  const seed = takeSeed(process.env)
  const budget = new UsdBudget(maxUsd)
  const { createContext, show } = await import('./lib/context.js')

  console.log(`Mainnet run: ${selected.map(c => c.name).join(', ')}. Cap $${maxUsd} in deposits (network fees not counted).`)

  const records = []
  let failed = false

  for (const testCase of selected) {
    const ctx = createContext({ name: testCase.name, seed, env: process.env, budget })
    console.log(`\n=== ${testCase.name}: ${testCase.plan}`)
    try {
      await testCase.run(ctx)
    } catch (error) {
      ctx.record.error = { name: error?.name, message: error?.message, reason: error?.reason }
      ctx.log(`ERROR ${error?.name}: ${error?.message}`)
      if (error instanceof MainnetRefusal) ctx.log('refused: nothing was sent by this case after this point')
      failed = true
    } finally {
      ctx.dispose()
    }
    if (ctx.record.checks.some(check => !check.passed)) failed = true
    records.push(ctx.record)
  }

  // R5: tx hashes for the docs.
  console.log('\n=== Summary (R5: record these in PLAN-AUDIT.md)')
  console.log('| case | deposit address | source tx | destination tx | status | correlationId |')
  console.log('|---|---|---|---|---|---|')
  for (const record of records) {
    for (const s of record.swidges) {
      const source = (s.transactions ?? []).filter(tx => tx.type === 'source').map(tx => tx.hash).join(' ') || s.hash || ''
      const destination = (s.transactions ?? []).filter(tx => tx.type === 'destination').map(tx => tx.hash).join(' ')
      console.log(`| ${record.case} | ${s.depositAddress} | ${source} | ${destination} | ${s.status ?? ''} | ${s.correlationId ?? ''} |`)
    }
    for (const check of record.checks) console.log(`  ${check.passed ? 'PASS' : 'FAIL'} ${record.case}: ${check.label}`)
    if (record.error) console.log(`  ERROR ${record.case}: ${record.error.message}`)
  }
  console.log(`\nSpent $${budget.spentUsd.toFixed(2)} of $${maxUsd} in deposits.`)
  console.log('\nJSON:', show(records))

  return failed ? 1 : 0
}

main(process.argv.slice(2)).then(
  (code) => { process.exitCode = code },
  (error) => {
    console.error(error instanceof MainnetRefusal ? error.message : error)
    process.exitCode = 2
  }
)
