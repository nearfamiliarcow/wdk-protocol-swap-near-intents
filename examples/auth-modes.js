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

// No key. 1Click charges its keyless fee. Swaps are public.
export function keyless (account) {
  return new NearIntentsSwidgeProtocol(account)
}

// Partner key in the app. Anyone who has the app can extract it.
export function localKey (account) {
  return new NearIntentsSwidgeProtocol(account, {
    apiKey: process.env.NEAR_INTENTS_API_KEY
  })
}

// Your proxy forwards requests to https://1click.chaindefuser.com and adds the X-API-Key header.
export function proxy (account) {
  return new NearIntentsSwidgeProtocol(account, {
    baseUrl: 'https://near-intents-proxy.example.com'
  })
}

// Your backend requests quotes with the key. Status, tokens and deposit reports go to 1Click directly.
export function backendQuotes (account) {
  return new NearIntentsSwidgeProtocol(account, {
    quoteProvider: async (request) => {
      const response = await fetch('https://api.example.com/near-intents/quote', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(request)
      })
      const body = await response.json()
      if (!response.ok) {
        throw Object.assign(new Error(body.message ?? `HTTP ${response.status}`), { status: response.status })
      }
      return body // the 1Click response, unchanged
    }
  })
}

// On your backend: forward the request to 1Click with your key. Return the response unchanged.
export async function quoteHandler (request) {
  const response = await fetch('https://1click.chaindefuser.com/v0/quote', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-API-Key': process.env.NEAR_INTENTS_API_KEY },
    body: JSON.stringify(request)
  })
  return { status: response.status, body: await response.json() }
}
