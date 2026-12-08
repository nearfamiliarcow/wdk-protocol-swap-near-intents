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

import { ConfidentialSwapError } from '@defuse-protocol/wdk-protocol-swidge-near-intents'

export async function quoteWithPrivacyLabel (nearIntents, options) {
  try {
    const quote = await nearIntents.quoteSwidge(options)
    console.log(quote.confidential ? 'Confidential swap' : 'Public swap')
    return quote
  } catch (error) {
    if (error instanceof ConfidentialSwapError) {
      // 1Click refused the confidential quote (no partner key reached it). Nothing was sent.
      // Ask the user before you retry publicly.
      console.log('Confidential swaps are not available:', error.message)
    }
    throw error
  }
}

export async function quotePublicly (nearIntents, options) {
  return nearIntents.quoteSwidge({ ...options, confidential: false })
}
