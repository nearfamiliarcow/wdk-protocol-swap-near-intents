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

import {
  NearIntentsErrorReason,
  ProviderError
} from '@defuse-protocol/wdk-protocol-swidge-near-intents'

const BALANCE_USDT = 'nep141:usdt.tether-token.near' // USDT as getConfidentialBalances() reports it
const ARB_USDT0 = '0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9' // USDT0 on Arbitrum

// Experimental. Withdraws USDT from the NEAR Confidential Balance to any wallet, here as USDT0 on
// Arbitrum. The account signs one intent (a wallet message signature) and sends no transaction.
export async function withdrawUsdt (nearIntents, recipient, amount) {
  await nearIntents.authenticateConfidentialBalance() // the balance is read before the quote

  const options = { fromConfidentialBalance: true, fromToken: BALANCE_USDT, toToken: ARB_USDT0, toChain: 'arbitrum', fromTokenAmount: amount, recipient }
  const preview = await nearIntents.quoteSwidge(options) // dry: nothing is read, signed or sent
  console.log('The recipient gets at least', preview.toTokenAmountMin)

  try {
    const result = await nearIntents.swidge(options)
    // The debit of the balance confirms the spend (getSwidgeStatus is a second check).
    return await nearIntents.waitForConfidentialSettlement(result)
  } catch (error) {
    // The signed intent may still execute until error.intentDeadline: do not spend again before
    // the balance shows whether it did. The error carries the quote, so the same check works.
    if (error instanceof ProviderError && error.reason === NearIntentsErrorReason.INTENT_OUTCOME_UNKNOWN) {
      const outcome = await nearIntents.waitForConfidentialSettlement(error, { timeoutMs: 600_000 })
      return { ...outcome, intentDeadline: error.intentDeadline } // 'TIMEOUT': not seen yet, can still run
    }
    throw error
  }
}
