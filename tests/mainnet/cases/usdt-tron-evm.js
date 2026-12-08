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

import { ARB_USDT0, TRON_USDT } from '../lib/context.js'

export default {
  name: 'usdt-tron-evm',
  plan: 'T6: USDT Tron -> USDT0 Arbitrum. Also records the estimated vs paid fee of a first TRC-20 transfer to a new deposit address (S10).',
  wallets: ['tron', 'evm (recipient address only)'],
  async run (ctx) {
    const account = await ctx.account('tron', { chain: 'tron' })
    const protocol = ctx.protocol(account)
    const recipient = await ctx.evmAddress()
    const amount = await ctx.amountForUsd('tron', TRON_USDT)

    const { quote, result, status } = await ctx.swidge(protocol, { fromToken: TRON_USDT, toToken: ARB_USDT0, toChain: 'arbitrum', recipient, fromTokenAmount: amount })

    const estimated = quote.fees.find(fee => fee.type === 'network')?.amount
    const paid = result.fees.find(fee => fee.type === 'network')?.amount
    ctx.check('U9 Tron first-transfer fee: estimate vs paid recorded', estimated !== undefined && paid !== undefined, { estimated, paid, estimateCoveredIt: estimated !== undefined && paid !== undefined && estimated >= paid })
    ctx.check('swap completed', status.status === 'completed', status.rawStatus)
  }
}
