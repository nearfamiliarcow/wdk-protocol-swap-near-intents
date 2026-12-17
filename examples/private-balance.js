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

// Experimental. One private balance for the whole wallet. The owner is chosen once (here EVM
// account 0, the default rule) and every chain's protocol gets the same 'owner'. Store 'owner'
// with your app settings and pass it back as 'savedOwner': it is public data, and a different
// owner later would hide the funds of the old one.
export async function createPrivateWallet (seedPhrase, savedOwner) {
  const wdk = new WDK(seedPhrase)
    .registerWallet('ethereum', WalletManagerEvm, { provider: 'https://ethereum-rpc.publicnode.com' })
    .registerWallet('solana', WalletManagerSolana, { rpcUrl: 'https://api.mainnet-beta.solana.com' })
    .registerWallet('tron', WalletManagerTron, { provider: 'https://api.trongrid.io' })

  // Reads addresses only: nothing is signed or sent.
  const owner = savedOwner ?? await resolveConfidentialOwner(wdk, { blockchains: CHAINS })

  const config = { apiKey: process.env.NEAR_INTENTS_API_KEY, confidentialBalance: { owner } }
  for (const chain of CHAINS) wdk.registerProtocol(chain, 'near-intents', NearIntentsSwidgeProtocol, config)

  return { wdk, owner }
}

// Experimental. The owner account signs in once; the Solana account then shows the same private
// address and balance, and quotes a move of its USDT into that balance. Only the owner account
// spends: a spend from the Solana protocol throws CONFIDENTIAL_NOT_OWNER.
export async function moveToPrivateFromSolana (wdk, amount) {
  const owner = (await wdk.getAccount('ethereum', 0)).getSwidgeProtocol('near-intents')
  const solana = (await wdk.getAccount('solana', 0)).getSwidgeProtocol('near-intents')

  await owner.authenticateConfidentialBalance() // a wallet message signature, no transaction

  const privateAddress = await solana.getConfidentialAccountId() // the owner id, on every chain
  const balances = await solana.getConfidentialBalances() // read with the owner's session
  const quote = await solana.quoteSwidge({ fromToken: SOL_USDT, toToken: SOL_USDT, fromTokenAmount: amount, toConfidentialBalance: true })
  // solana.swidge(...) with the same options sends the deposit from the Solana account.

  return { privateAddress, balances, toTokenAmountMin: quote.toTokenAmountMin }
}
