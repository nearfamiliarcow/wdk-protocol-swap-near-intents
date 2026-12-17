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

const BALANCE_USDT = 'nep141:usdt.tether-token.near' // USDT on NEAR
const BALANCE_USDC = 'nep141:17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1' // USDC on NEAR

// Experimental. Swaps USDT to USDC inside the NEAR Confidential Balance: one signed intent, no
// transaction, nothing leaves the balance. Refunds also go back into the balance.
export async function swapPrivately (nearIntents, amount) {
  await nearIntents.authenticateConfidentialBalance()

  const result = await nearIntents.swidge({
    fromConfidentialBalance: true,
    toConfidentialBalance: true,
    fromToken: BALANCE_USDT,
    toToken: BALANCE_USDC,
    fromTokenAmount: amount
  })
  // 1Click has no status for a spend: settled once USDT is debited and USDC credited.
  return nearIntents.waitForConfidentialSettlement(result)
}
