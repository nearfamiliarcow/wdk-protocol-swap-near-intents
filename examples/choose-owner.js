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
const MAIN_CHAIN = { family: 'evm' } // your app's owner choice: EVM account 0 (also the default)

function openWallet (seedPhrase) {
  return new WDK(seedPhrase)
    .registerWallet('ethereum', WalletManagerEvm, { provider: 'https://ethereum-rpc.publicnode.com' })
    .registerWallet('solana', WalletManagerSolana, { rpcUrl: 'https://api.mainnet-beta.solana.com' })
    .registerWallet('tron', WalletManagerTron, { provider: 'https://api.trongrid.io' })
}

// Gives the protocol of every chain the same owner: one private balance for the whole wallet.
function registerNearIntents (wdk, owner) {
  const config = { apiKey: process.env.NEAR_INTENTS_API_KEY }
  for (const chain of CHAINS) wdk.registerProtocol(chain, 'near-intents', NearIntentsSwidgeProtocol, { ...config, confidentialBalance: { owner } })
}

// 1. The wallet was just created in your app: there is nothing to find, so no discovery and
// no signature. Also use this call for a hardware wallet (see the guide). Save ownerRecord.
export async function walletCreated (seedPhrase) {
  const wdk = openWallet(seedPhrase)
  const { owner, ownerRecord } = await resolveConfidentialOwner(wdk, { blockchains: CHAINS, owner: MAIN_CHAIN, discover: false })
  registerNearIntents(wdk, owner)
  return { wdk, owner, ownerRecord }
}

// 2. Every later launch: pass the saved record. It is checked against the wallet; nothing is
// signed or sent, and the owner cannot change.
export async function walletLaunched (seedPhrase, savedRecord) {
  const wdk = openWallet(seedPhrase)
  const { owner } = await resolveConfidentialOwner(wdk, { blockchains: CHAINS, stored: savedRecord })
  registerNearIntents(wdk, owner)
  return { wdk, owner }
}

// 3. Restore, import, new device or reinstall: no record, so discovery. Each candidate signs in
// once (a message signature, no gas) and the one that holds funds becomes the owner. Save
// ownerRecord; if otherBalances is not empty, offer a merge (mergeIntoOwner below).
export async function walletRestored (seedPhrase) {
  const wdk = openWallet(seedPhrase)
  const config = { apiKey: process.env.NEAR_INTENTS_API_KEY }
  const { owner, ownerRecord, otherBalances } = await resolveConfidentialOwner(wdk, { blockchains: CHAINS, owner: MAIN_CHAIN, config })
  registerNearIntents(wdk, owner)
  return { wdk, owner, ownerRecord, otherBalances }
}
