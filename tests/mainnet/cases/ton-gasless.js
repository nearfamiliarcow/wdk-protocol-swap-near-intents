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

import { ARB_USDC, TON_USDT } from '../lib/context.js'

export default {
  name: 'ton-gasless',
  plan: 'T6: TON deposit from a TON gasless account (D18): USDT jetton -> USDC Arbitrum, fee paid in the paymaster jetton.',
  wallets: ['ton-gasless', 'evm (recipient address only)'],
  async run (ctx) {
    const account = await ctx.account('ton-gasless', { chain: 'ton' })
    const protocol = ctx.protocol(account)
    const recipient = await ctx.evmAddress()
    const amount = await ctx.amountForUsd('ton', TON_USDT)

    const { quote, result, status } = await ctx.swidge(protocol, { fromToken: TON_USDT, toToken: ARB_USDC, toChain: 'arbitrum', recipient, fromTokenAmount: amount })

    ctx.check('gasless account detected (networkFeeMode token)', quote.networkFeeMode === 'token', quote.fees)
    ctx.check('TON gasless returns an on-chain hash that 1Click accepts', result.hashType === 'transaction' && result.depositSubmitted === true, { hash: result.hash, error: result.depositSubmitError?.message })
    ctx.check('swap completed', status.status === 'completed', status.rawStatus)
  }
}
