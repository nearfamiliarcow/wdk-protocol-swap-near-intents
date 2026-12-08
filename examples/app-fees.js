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

export function withAppFee (account) {
  return new NearIntentsSwidgeProtocol(account, {
    apiKey: process.env.NEAR_INTENTS_API_KEY,
    appName: process.env.APP_NAME, // referral '<appname>-tether-wdk'
    appFees: [{ recipient: 'your-fee-account.near', fee: 30 }] // 30 bps (0.30%) of the input
  })
}
