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
import NearIntentsSwidgeProtocol from '@defuse-protocol/wdk-protocol-swidge-near-intents'

export async function createNearIntents (seedPhrase) {
  const wdk = new WDK(seedPhrase)
    .registerWallet('ethereum', WalletManagerEvm, { provider: 'https://ethereum-rpc.publicnode.com' })
    .registerProtocol('ethereum', 'near-intents', NearIntentsSwidgeProtocol, {
      apiKey: process.env.NEAR_INTENTS_API_KEY, // 1Click partner key (JWT), from your config
      appName: process.env.APP_NAME // optional, see "Attribution and app fees"
    })

  const account = await wdk.getAccount('ethereum', 0)
  return account.getSwidgeProtocol('near-intents')
}
