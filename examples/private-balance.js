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

import NearIntentsSwidgeProtocol from '@defuse-protocol/wdk-protocol-swidge-near-intents'

const SOL_USDT = 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB' // USDT on Solana

// 'wdk', 'owner' and 'otherBalances' come from walletCreated, walletLaunched or walletRestored
// (examples/choose-owner.js).

// Merges another private balance of the wallet (an entry of otherBalances) into the
// owner's: one private send per token, signed by the account that owns that balance.
export async function mergeIntoOwner (wdk, owner, other) {
  const from = new NearIntentsSwidgeProtocol(await wdk.getAccount(other.blockchain, other.index), { apiKey: process.env.NEAR_INTENTS_API_KEY })
  const ownerAccount = await wdk.getAccount(owner.blockchain, owner.index)
  // The owner's checksummed address (EVM, Tron) or, for a Solana owner, its owner id.
  const recipient = owner.family === 'solana' ? owner.accountId : await ownerAccount.getAddress()

  const sends = []
  for (const { token, amount } of other.balances.filter(({ amount }) => amount > 0n)) {
    sends.push(await from.swidge({ fromConfidentialBalance: true, toConfidentialBalance: true, fromToken: token, toToken: token, recipient, fromTokenAmount: amount }))
  }
  return sends
}

// The owner account signs in once; the Solana account then shows the same private
// address and balance, and quotes a move of its USDT into that balance. Only the owner account
// spends: a spend from the Solana protocol throws CONFIDENTIAL_NOT_OWNER.
export async function moveToPrivateFromSolana (wdk, owner, amount) {
  const ownerProtocol = (await wdk.getAccount(owner.blockchain, owner.index)).getSwidgeProtocol('near-intents')
  const solana = (await wdk.getAccount('solana', 0)).getSwidgeProtocol('near-intents')

  await ownerProtocol.ensureConfidentialSession() // a wallet message signature, no transaction

  const privateAddress = await solana.getConfidentialAccountId() // the owner id, on every chain
  const balances = await solana.getConfidentialBalances() // read with the owner's session
  const quote = await solana.quoteSwidge({ fromToken: SOL_USDT, toToken: SOL_USDT, fromTokenAmount: amount, toConfidentialBalance: true })
  // solana.swidge(...) with the same options sends the deposit from the Solana account.

  return { privateAddress, balances, toTokenAmountMin: quote.toTokenAmountMin }
}
