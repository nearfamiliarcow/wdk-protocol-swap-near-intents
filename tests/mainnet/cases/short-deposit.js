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

const DEADLINE_MS = 15 * 60 * 1000

export default {
  name: 'short-deposit',
  plan: 'T6: deliberate short deposit (M7, D9). The harness account wrapper sends 90% of amountIn (the module itself never does). Expects action-required with the shortfall, then a refund after the 15 min deadline. Checks U6: how 1Click lists the refund transaction.',
  wallets: ['evm'],
  async run (ctx) {
    const account = await ctx.account('evm', { chain: 'base', adjust: (amount) => amount * 9n / 10n })
    const protocol = ctx.protocol(account, { fromChain: 'base', deadlineMs: DEADLINE_MS })
    const amount = await ctx.amountForUsd('base', BASE_USDC)
    const sent = amount * 9n / 10n

    const { result, status } = await ctx.swidge(protocol, { fromToken: BASE_USDC, toToken: ARB_USDC, toChain: 'arbitrum', fromTokenAmount: amount }, { timeoutMs: DEADLINE_MS })

    ctx.check('M7 incomplete deposit is action-required', status.status === 'action-required', status.rawStatus)
    ctx.check('M7 shortfall = amountIn - sent', status.actionRequired?.shortfall === amount - sent, status.actionRequired)
    ctx.check('M7 deadline reported', typeof status.actionRequired?.deadline === 'number', status.actionRequired?.deadline)

    const final = await protocol.waitForCompletion(result.id, { intervalMs: 30_000, timeoutMs: DEADLINE_MS + 60 * 60 * 1000, returnOnActionRequired: false })
    ctx.record.swidges.at(-1).transactions = final.transactions
    ctx.log('FINAL', { status: final.status, refundedAmount: final.refundedAmount, refundReason: final.refundReason, transactions: final.transactions })
    ctx.check('refunded after the deadline', final.status === 'refunded', final.rawStatus)
    ctx.check('refunded amount = what was sent', final.refundedAmount === sent, { refundedAmount: final.refundedAmount, sent })

    // U6: the 1Click status has no refund transaction field. Record where the refund shows up.
    const raw = await ctx.client().getExecutionStatus(result.depositAddress)
    ctx.check('U6 raw swapDetails recorded (refund transaction labelling)', true, raw.swapDetails)
  }
}
