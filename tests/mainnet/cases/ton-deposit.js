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
  name: 'ton-deposit',
  plan: 'T6: TON deposit (normal wallet), USDT jetton -> USDC Arbitrum. Set NEAR_INTENTS_MAINNET_TON_TOKEN=native for a native TON deposit. Checks that no memo is returned (D11) and records the first jetton transfer fee (S10).',
  wallets: ['ton', 'evm (recipient address only)'],
  async run (ctx) {
    const token = ctx.env.NEAR_INTENTS_MAINNET_TON_TOKEN === 'native' ? 'native' : TON_USDT
    const account = await ctx.account('ton', { chain: 'ton' })
    const protocol = ctx.protocol(account)
    const recipient = await ctx.evmAddress()
    const amount = await ctx.amountForUsd('ton', token)

    const { quote, result, status } = await ctx.swidge(protocol, { fromToken: token, toToken: ARB_USDC, toChain: 'arbitrum', recipient, fromTokenAmount: amount })

    ctx.check('D11 TON quotes carry no memo', result.depositMemo === undefined, { depositMemo: result.depositMemo })
    const estimated = quote.fees.find(fee => fee.type === 'network')?.amount
    const paid = result.fees.find(fee => fee.type === 'network')?.amount
    ctx.check('U9 TON first-transfer fee: estimate vs paid recorded', estimated !== undefined && paid !== undefined, { estimated, paid })
    ctx.check('swap completed', status.status === 'completed', status.rawStatus)
  }
}
