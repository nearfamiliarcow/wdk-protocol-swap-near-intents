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

/** Waits for the UserOperation receipt and returns the bundle transaction hash, if the wallet exposes it. */
async function onChainHash (account, userOpHash, log) {
  for (let i = 0; i < 60; i++) {
    const receipt = await account.getUserOperationReceipt(userOpHash)
    const hash = receipt?.receipt?.transactionHash ?? receipt?.transactionHash
    if (typeof hash === 'string') return hash
    if (receipt) log('UserOperation receipt without a transaction hash', receipt)
    await new Promise(resolve => setTimeout(resolve, 5_000))
  }
  return undefined
}

export default {
  name: 'gasless-4337',
  plan: 'T6 (D18): ERC-4337 account on Base, USDC -> USDC Arbitrum, fee in the paymaster token. Checks U4: the UserOperation hash is not submitted, reportDepositTransaction with the on-chain hash is accepted, and the swap completes.',
  wallets: ['evm-erc-4337'],
  async run (ctx) {
    const account = await ctx.account('evm-erc-4337', { chain: 'base' })
    const protocol = ctx.protocol(account, { fromChain: 'base' })
    const amount = await ctx.amountForUsd('base', BASE_USDC)

    const { quote, result } = await ctx.swidge(protocol, { fromToken: BASE_USDC, toToken: ARB_USDC, toChain: 'arbitrum', fromTokenAmount: amount }, false)

    ctx.check('4337 account detected', result.hashType === 'user-operation', { networkFeeMode: quote.networkFeeMode })
    ctx.check('UserOperation hash not submitted as a tx hash', result.depositSubmitted === false && result.depositSubmitError?.reason === 'NOT_A_CHAIN_TX_HASH')

    const txHash = await onChainHash(account, result.hash, ctx.log)
    ctx.log('on-chain hash of the UserOperation', txHash)
    if (txHash !== undefined) {
      try {
        await protocol.reportDepositTransaction(result.id, txHash)
        ctx.check('U4 reportDepositTransaction accepted for a 4337 deposit', true, txHash)
      } catch (error) {
        ctx.check('U4 reportDepositTransaction accepted for a 4337 deposit', false, error)
      }
    } else {
      ctx.check('U4 on-chain hash readable from getUserOperationReceipt', false)
    }

    const status = await protocol.waitForCompletion(result.id, { intervalMs: 10_000, timeoutMs: 60 * 60 * 1000, notFoundGraceMs: 10 * 60 * 1000 })
    ctx.record.swidges.at(-1).transactions = status.transactions
    ctx.log('FINAL', { status: status.status, transactions: status.transactions })
    ctx.check('swap completed', status.status === 'completed', status.rawStatus)
  }
}
