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

import { ARB_USDT0, BASE_USDC } from '../lib/context.js'

export default {
  name: 'exact-out',
  plan: 'T6: exact-out, the pay-in-USDT recipe (D5): USDC Base -> exactly N USDT0 on Arbitrum to a recipient.',
  wallets: ['evm'],
  async run (ctx) {
    const account = await ctx.account('evm', { chain: 'base' })
    const protocol = ctx.protocol(account, { fromChain: 'base' })
    const recipient = ctx.env.NEAR_INTENTS_MAINNET_EVM_RECIPIENT || await account.getAddress()

    // Ask for about 80% of the case size as output, so the input stays within the case size.
    const toTokenAmount = await ctx.amountForUsd('arb', ARB_USDT0, ctx.caseUsd * 0.8)

    const { quote, result, status } = await ctx.swidge(protocol, { fromToken: BASE_USDC, toToken: ARB_USDT0, toChain: 'arbitrum', recipient, toTokenAmount })

    ctx.check('swap type EXACT_OUTPUT', result.swapType === 'EXACT_OUTPUT')
    ctx.check('quoted output covers the requested amount', result.toTokenAmount >= toTokenAmount, { requested: toTokenAmount, quoted: result.toTokenAmount })
    ctx.check('the deposit is the quoted amountIn (M1)', result.fromTokenAmount === BigInt(result.quoteResponse.quote.amountIn), { dryQuoteIn: quote.fromTokenAmount, liveIn: result.fromTokenAmount })
    ctx.check('swap completed', status.status === 'completed', status.rawStatus)
  }
}
