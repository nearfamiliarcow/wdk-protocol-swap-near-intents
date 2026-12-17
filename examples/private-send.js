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

const BALANCE_USDT = 'nep141:usdt.tether-token.near' // USDT as getConfidentialBalances() reports it

// Experimental. Sends USDT from this account's NEAR Confidential Balance into another owner's.
// 'recipientId' is the recipient's owner id: '0x...' with its EIP-55 checksum (EVM or Tron
// owner) or 64 hex characters (Solana owner), not a chain address. A wrong id loses the funds:
// confirm it with the recipient. One signed intent, no transaction; the token stays the same.
export async function sendPrivately (nearIntents, recipientId, amount) {
  await nearIntents.authenticateConfidentialBalance() // the balance is read before the quote

  const result = await nearIntents.swidge({
    fromConfidentialBalance: true,
    toConfidentialBalance: true,
    fromToken: BALANCE_USDT,
    toToken: BALANCE_USDT,
    fromTokenAmount: amount,
    recipient: recipientId
  })

  // 1Click has no status for a spend: settled once your balance is debited.
  return nearIntents.waitForConfidentialSettlement(result)
}
