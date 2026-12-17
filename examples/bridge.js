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

const ETH_USDT = '0xdAC17F958D2ee523a2206206994597C13D831ec7' // USDT on Ethereum (chain A)
const ARB_USDT0 = '0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9' // USDT0 on Arbitrum (chain B)
const BALANCE_ETH_USDT = 'nep141:eth-0xdac17f958d2ee523a2206206994597c13d831ec7.omft.near' // USDT on Ethereum, as the balance holds it after the shield

// Option A, the default: one confidential swap from Ethereum to Arbitrum. One quote, one deposit,
// no sign-in. The deposit and the payout are public, close in time and amount.
export async function bridgeNow (nearIntents, recipient, amount) {
  const result = await nearIntents.swidge({
    fromToken: ETH_USDT,
    toToken: ARB_USDT0,
    toChain: 'arbitrum',
    fromTokenAmount: amount,
    recipient,
    confidential: true
  })
  return nearIntents.waitForCompletion(result.id)
}

// Option B, step 1 (experimental): shield USDT on Ethereum into the NEAR Confidential Balance.
export async function shieldOnEthereum (nearIntents, amount) {
  await nearIntents.authenticateConfidentialBalance()
  const before = await nearIntents.getConfidentialBalances()

  const result = await nearIntents.swidge({ fromToken: ETH_USDT, toToken: ETH_USDT, fromTokenAmount: amount, toConfidentialBalance: true })
  return nearIntents.waitForConfidentialSettlement(result, { before }) // the balance confirms the shield
}

// Option B, step 2, later and in any amount (experimental): withdraw from the balance to
// Arbitrum. Costs the fees of a second quote and one more signed intent.
export async function withdrawOnArbitrum (nearIntents, recipient, amount) {
  await nearIntents.authenticateConfidentialBalance()

  const result = await nearIntents.swidge({
    fromConfidentialBalance: true,
    fromToken: BALANCE_ETH_USDT,
    toToken: ARB_USDT0,
    toChain: 'arbitrum',
    fromTokenAmount: amount,
    recipient
  })
  return nearIntents.waitForConfidentialSettlement(result) // debited; arrival on Arbitrum is on-chain
}
