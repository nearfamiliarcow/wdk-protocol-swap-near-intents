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

import { ARB_USDC, BASE_USDC } from '../lib/context.js'

export default {
  name: 'usdc-base-arb-exact-in',
  plan: 'T6: USDC Base -> Arbitrum, exact-in, keyless (public).',
  wallets: ['evm'],
  async run (ctx) {
    const account = await ctx.account('evm', { chain: 'base' })
    const protocol = ctx.protocol(account, { fromChain: 'base' })
    const amount = await ctx.amountForUsd('base', BASE_USDC)

    const { quote, result, status } = await ctx.swidge(protocol, { fromToken: BASE_USDC, toToken: ARB_USDC, toChain: 'arbitrum', fromTokenAmount: amount })

    ctx.check('keyless default is public (D8a)', quote.confidentiality === 'public')
    ctx.check('deposit is exactly the requested amount (M1)', result.fromTokenAmount === amount)
    ctx.check('deposit reported to 1Click (S4)', result.depositSubmitted === true, result.depositSubmitError?.message)
    ctx.check('swap completed (A5)', status.status === 'completed', status.rawStatus)
    ctx.check('status lists source and destination transactions (A3)', ['source', 'destination'].every(type => status.transactions.some(tx => tx.type === type)), status.transactions)
  }
}
