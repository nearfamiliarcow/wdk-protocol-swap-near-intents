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

import WDK from '@tetherto/wdk'
import WalletManagerEvm from '@tetherto/wdk-wallet-evm'
import WalletManagerSolana from '@tetherto/wdk-wallet-solana'
import WalletManagerTron from '@tetherto/wdk-wallet-tron'
import NearIntentsSwidgeProtocol, { resolveConfidentialOwner } from '@defuse-protocol/wdk-protocol-swidge-near-intents'

const CHAINS = ['ethereum', 'solana', 'tron']
const SOL_USDT = 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB' // USDT on Solana

// Experimental. One private balance for the whole wallet, with an owner that never changes on its
// own. 'savedRecord' is the ownerRecord your app stored on an earlier run, or undefined on the
// first run, after a reinstall or on a new device: then each candidate owner signs in once (a
// message signature, no gas) and the one that already holds funds is kept. Store the returned
// ownerRecord (public data): the module cannot store anything itself.
export async function createPrivateWallet (seedPhrase, savedRecord) {
  const wdk = new WDK(seedPhrase)
    .registerWallet('ethereum', WalletManagerEvm, { provider: 'https://ethereum-rpc.publicnode.com' })
    .registerWallet('solana', WalletManagerSolana, { rpcUrl: 'https://api.mainnet-beta.solana.com' })
    .registerWallet('tron', WalletManagerTron, { provider: 'https://api.trongrid.io' })

  const config = { apiKey: process.env.NEAR_INTENTS_API_KEY }
  const { owner, ownerRecord, otherBalances } = await resolveConfidentialOwner(wdk, { blockchains: CHAINS, stored: savedRecord, config })

  for (const chain of CHAINS) wdk.registerProtocol(chain, 'near-intents', NearIntentsSwidgeProtocol, { ...config, confidentialBalance: { owner } })

  // Save ownerRecord now. otherBalances lists other private balances of this wallet (offer a merge).
  return { wdk, owner, ownerRecord, otherBalances }
}

// Experimental. Merges another private balance of the wallet (an entry of otherBalances) into the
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

// Experimental. The owner account signs in once; the Solana account then shows the same private
// address and balance, and quotes a move of its USDT into that balance. Only the owner account
// spends: a spend from the Solana protocol throws CONFIDENTIAL_NOT_OWNER.
export async function moveToPrivateFromSolana (wdk, owner, amount) {
  const ownerProtocol = (await wdk.getAccount(owner.blockchain, owner.index)).getSwidgeProtocol('near-intents')
  const solana = (await wdk.getAccount('solana', 0)).getSwidgeProtocol('near-intents')

  await ownerProtocol.authenticateConfidentialBalance() // a wallet message signature, no transaction

  const privateAddress = await solana.getConfidentialAccountId() // the owner id, on every chain
  const balances = await solana.getConfidentialBalances() // read with the owner's session
  const quote = await solana.quoteSwidge({ fromToken: SOL_USDT, toToken: SOL_USDT, fromTokenAmount: amount, toConfidentialBalance: true })
  // solana.swidge(...) with the same options sends the deposit from the Solana account.

  return { privateAddress, balances, toTokenAmountMin: quote.toTokenAmountMin }
}
