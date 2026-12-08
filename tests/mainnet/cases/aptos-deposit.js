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

import { APTOS_USDT, ARB_USDC } from '../lib/context.js'

export default {
  name: 'aptos-deposit',
  plan: 'T6: Aptos deposit, USDT -> USDC Arbitrum.',
  wallets: ['aptos', 'evm (recipient address only)'],
  async run (ctx) {
    const account = await ctx.account('aptos', { chain: 'aptos' })
    const protocol = ctx.protocol(account)
    const recipient = await ctx.evmAddress()
    const amount = await ctx.amountForUsd('aptos', APTOS_USDT)

    const { result, status } = await ctx.swidge(protocol, { fromToken: APTOS_USDT, toToken: ARB_USDC, toChain: 'arbitrum', recipient, fromTokenAmount: amount })

    ctx.check('deposit reported to 1Click', result.depositSubmitted === true, result.depositSubmitError?.message)
    ctx.check('swap completed', status.status === 'completed', status.rawStatus)
  }
}
