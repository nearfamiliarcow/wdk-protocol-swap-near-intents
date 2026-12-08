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

import NearIntentsSwidgeProtocol, { ConfidentialSwapError, ConfidentialSwapErrorReason } from '../../../index.js'
import { ARB_USDC, BASE_USDC } from '../lib/context.js'

/** Output difference in bps of the larger output. */
function diffBps (a, b) {
  return Number((a - b) * 1_000_000n / a) / 100
}

export default {
  name: 'keyless-vs-keyed',
  plan: 'T6: keyless vs keyed quote on the same route (dry quotes only, nothing is sent). Checks U1 (keyed basic echo), U7 (keyless fee vs the published +25 bps) and U8 (a custom fetch without a key counts as authenticated and gets ConfidentialSwapError).',
  wallets: ['evm (address only)'],
  needsApiKey: true,
  async run (ctx) {
    const address = await ctx.evmAddress()
    const fromTokenAmount = await ctx.amountForUsd('base', BASE_USDC, 100)
    const options = { fromChain: 'base', fromToken: BASE_USDC, toToken: ARB_USDC, toChain: 'arbitrum', recipient: address, refundAddress: address, fromTokenAmount }

    const keyless = await ctx.protocol(undefined).quoteSwidge(options)
    const keyedPublic = await ctx.protocol(undefined, { keyed: true }).quoteSwidge({ ...options, confidential: false })
    ctx.log('quotes for $100', { keyless: keyless.toTokenAmount, keyedPublic: keyedPublic.toTokenAmount })
    ctx.check('U7 keyless output is lower than keyed (published: +25 bps keyless)', keyless.toTokenAmount < keyedPublic.toTokenAmount, { differenceBps: diffBps(keyedPublic.toTokenAmount, keyless.toTokenAmount) })

    try {
      const keyedBasic = await ctx.protocol(undefined, { keyed: true }).quoteSwidge(options)
      ctx.check('U1 keyed default is basic and the echo matches', keyedBasic.confidentiality === 'basic', { toTokenAmount: keyedBasic.toTokenAmount })
    } catch (error) {
      ctx.check('U1 keyed default is basic and the echo matches', false, { error, rawQuote: ctx.lastQuoteBody?.slice(0, 2000) })
    }

    // A pass-through fetch without a key: the module treats it as authenticated (D8).
    const passThrough = new NearIntentsSwidgeProtocol(undefined, { fetch: (url, init) => globalThis.fetch(url, init) })
    try {
      await passThrough.quoteSwidge(options)
      ctx.check('U8 custom fetch without key gets ConfidentialSwapError', false, 'the quote was accepted')
    } catch (error) {
      ctx.check('U8 custom fetch without key gets ConfidentialSwapError', error instanceof ConfidentialSwapError && error.reason === ConfidentialSwapErrorReason.AUTHENTICATION_REQUIRED, error)
    }
  }
}
