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

import { BASE_USDC, SOL_USDC } from '../lib/context.js'

export default {
  name: 'solana-evm',
  plan: 'T6: USDC Solana -> USDC Base.',
  wallets: ['solana', 'evm (recipient address only)'],
  async run (ctx) {
    const account = await ctx.account('solana', { chain: 'sol' })
    const protocol = ctx.protocol(account)
    const recipient = await ctx.evmAddress()
    const amount = await ctx.amountForUsd('sol', SOL_USDC)

    const { result, status } = await ctx.swidge(protocol, { fromToken: SOL_USDC, toToken: BASE_USDC, toChain: 'base', recipient, fromTokenAmount: amount })

    ctx.check('deposit reported to 1Click', result.depositSubmitted === true, result.depositSubmitError?.message)
    ctx.check('swap completed', status.status === 'completed', status.rawStatus)
  }
}
