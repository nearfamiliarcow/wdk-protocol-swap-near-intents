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

import { ConfidentialSwapError, ConfidentialSwapErrorReason, QuoteVerificationError } from '../../../index.js'
import { ARB_USDC, BASE_USDC } from '../lib/context.js'

export default {
  name: 'flex-input',
  plan: "FLEX_INPUT checks with a partner key. U2: does 1Click accept FLEX_INPUT + confidential 'basic', and if not, does its rejection text match the module's mapping? U3: is amountIn == requested amount and minAmountIn <= amountIn? Then one live FLEX_INPUT swap (confidential if accepted, else public).",
  wallets: ['evm'],
  needsApiKey: true,
  async run (ctx) {
    const account = await ctx.account('evm', { chain: 'base' })
    const protocol = ctx.protocol(account, { keyed: true, fromChain: 'base' })
    const fromTokenAmount = await ctx.amountForUsd('base', BASE_USDC)
    const options = { fromToken: BASE_USDC, toToken: ARB_USDC, toChain: 'arbitrum', fromTokenAmount, swapType: 'FLEX_INPUT' }

    let confidential = true
    try {
      const quote = await protocol.quoteSwidge({ ...options, confidential: true })
      ctx.check('U2 FLEX_INPUT + basic accepted by 1Click', quote.confidentiality === 'basic')
      ctx.check('U3 FLEX_INPUT amountIn == requested, minAmountIn <= amountIn', quote.fromTokenAmount === fromTokenAmount && quote.minAmountIn <= quote.fromTokenAmount, { fromTokenAmount: quote.fromTokenAmount, minAmountIn: quote.minAmountIn })
    } catch (error) {
      confidential = false
      if (error instanceof ConfidentialSwapError && error.reason === ConfidentialSwapErrorReason.FLEX_INPUT_UNSUPPORTED) {
        ctx.check('U2 FLEX_INPUT + basic rejected and mapped to CONFIDENTIAL_FLEX_INPUT_UNSUPPORTED', true, { status: error.status, apiMessage: error.apiMessage })
      } else if (error instanceof QuoteVerificationError) {
        ctx.check('U3 FLEX_INPUT quote passes the module checks', false, { error, rawQuote: ctx.lastQuoteBody?.slice(0, 2000) })
        return
      } else {
        ctx.check('U2 FLEX_INPUT + basic rejection is mapped by the module', false, { error, apiMessage: error.apiMessage, status: error.status })
      }
    }

    if (!confidential) {
      try {
        const quote = await protocol.quoteSwidge({ ...options, confidential: false })
        ctx.check('U3 FLEX_INPUT (public) amountIn == requested, minAmountIn <= amountIn', quote.fromTokenAmount === fromTokenAmount && quote.minAmountIn <= quote.fromTokenAmount, { fromTokenAmount: quote.fromTokenAmount, minAmountIn: quote.minAmountIn })
      } catch (error) {
        ctx.check('U3 FLEX_INPUT (public) quote passes the module checks', false, { error, rawQuote: ctx.lastQuoteBody?.slice(0, 2000) })
        return
      }
    }

    const { result, status } = await ctx.swidge(protocol, { ...options, confidential })
    ctx.check('live FLEX_INPUT deposit is amountIn', result.swapType === 'FLEX_INPUT' && result.fromTokenAmount === fromTokenAmount, { minAmountIn: result.minAmountIn })
    ctx.check('FLEX_INPUT swap completed', status.status === 'completed', status.rawStatus)
  }
}
