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

import { ARB_USDC } from '../lib/context.js'
import { MainnetRefusal } from '../lib/guard.js'

export default {
  name: 'btc-max-send',
  plan: 'T6: BTC -> USDC Arbitrum with a max send (M3, M4). Fund the BTC wallet with no more than the run cap: the whole spendable balance is sent.',
  wallets: ['btc', 'evm (recipient address only)'],
  async run (ctx) {
    const account = await ctx.account('btc', { chain: 'btc' })
    const protocol = ctx.protocol(account)
    const recipient = await ctx.evmAddress()

    const max = await protocol.getMaxSwidgeAmount({ fromToken: 'native' })
    const usd = await ctx.usdOf('btc', 'native', max)
    ctx.log('max', { max, usd })
    if (usd === undefined || usd > ctx.budget.remainingUsd) {
      throw new MainnetRefusal(`The BTC max send is worth $${usd?.toFixed(2)}, above the remaining budget $${ctx.budget.remainingUsd.toFixed(2)}. Fund the wallet with less.`)
    }

    // A BTC deposit needs confirmations: the default deadline is 2 hours (D10).
    const startedAt = Date.now()
    const { result, status } = await ctx.swidge(protocol, { fromToken: 'native', toToken: ARB_USDC, toChain: 'arbitrum', recipient, useMaxAmount: true })

    ctx.check('max send went out (requoted is reported)', result.fromTokenAmount > 0n, { fromTokenAmount: result.fromTokenAmount, requoted: result.requoted, initialFromTokenAmount: result.initialFromTokenAmount })
    ctx.check('2 h BTC deadline (D10)', result.expiry !== undefined && result.expiry * 1000 - startedAt > 100 * 60 * 1000, { expiry: result.expiry })
    ctx.check('swap completed', status.status === 'completed', status.rawStatus)

    const left = await account.getBalance()
    ctx.check('U5 a real wallet max send leaves only dust (M3 estimate on a UTXO wallet)', left < max / 10n, { left })
  }
}
