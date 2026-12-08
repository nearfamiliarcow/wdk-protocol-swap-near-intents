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
  name: 'tron-gasfree',
  plan: 'D18: Tron gas-free account, USDT -> USDT0 Arbitrum. Checks U4: the relay transfer id is not submitted, 1Click detects the deposit on its own, and reportDepositTransaction with the on-chain hash 1Click reports is accepted.',
  wallets: ['tron-gasfree', 'evm (recipient address only)'],
  async run (ctx) {
    const account = await ctx.account('tron-gasfree', { chain: 'tron' })
    const protocol = ctx.protocol(account)
    const recipient = await ctx.evmAddress()
    const amount = await ctx.amountForUsd('tron', TRON_USDT)

    const { result, status } = await ctx.swidge(protocol, { fromToken: TRON_USDT, toToken: ARB_USDT0, toChain: 'arbitrum', recipient, fromTokenAmount: amount })

    ctx.check('gas-free account detected', result.hashType === 'gasfree-transfer' && result.networkFeeMode === 'token')
    ctx.check('relay id not submitted as a tx hash', result.depositSubmitted === false && result.depositSubmitError?.reason === 'NOT_A_CHAIN_TX_HASH')
    ctx.check('U4 1Click detects a gas-free deposit without a submit', status.status === 'completed', status.rawStatus)

    const source = status.transactions.find(tx => tx.type === 'source')
    if (source) {
      try {
        await protocol.reportDepositTransaction(result.id, source.hash)
        ctx.check('U4 reportDepositTransaction accepted for a gas-free deposit (after completion)', true, source.hash)
      } catch (error) {
        ctx.check('U4 reportDepositTransaction accepted for a gas-free deposit (after completion)', false, error)
      }
    }
  }
}
