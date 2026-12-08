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
import { QuoteVerificationError } from '../../../index.js'

export default {
  name: 'confidential-basic',
  plan: "T6: confidential 'basic' swap with a partner key (D8 default), USDC Base -> Arbitrum. Checks U1: a keyed basic quote echoes confidentiality 'basic'.",
  wallets: ['evm'],
  needsApiKey: true,
  async run (ctx) {
    const account = await ctx.account('evm', { chain: 'base' })
    const protocol = ctx.protocol(account, { keyed: true, fromChain: 'base' })
    const amount = await ctx.amountForUsd('base', BASE_USDC)
    const options = { fromToken: BASE_USDC, toToken: ARB_USDC, toChain: 'arbitrum', fromTokenAmount: amount }

    let swidge
    try {
      swidge = await ctx.swidge(protocol, options)
    } catch (error) {
      if (error instanceof QuoteVerificationError) {
        ctx.check('U1 keyed basic quote echoes basic', false, { error, rawQuote: ctx.lastQuoteBody?.slice(0, 2000) })
        return
      }
      throw error
    }

    const { quote, result, status } = swidge
    ctx.check('U1 keyed basic quote echoes basic (dry and live)', quote.confidentiality === 'basic' && result.confidentiality === 'basic' && result.quoteResponse.quoteRequest.confidentiality === 'basic')
    ctx.check('swap completed', status.status === 'completed', status.rawStatus)
    ctx.check('deposit and payout are ordinary on-chain transactions (documented)', status.transactions.length >= 2, status.transactions)
  }
}
