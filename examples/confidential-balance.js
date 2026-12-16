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

import {
  ConfidentialSwapError,
  ConfidentialSwapErrorReason
} from '@defuse-protocol/wdk-protocol-swidge-near-intents'

// Experimental. The owner id is the account's own address (EVM: lowercase). No request is sent.
export async function showOwner (nearIntents) {
  console.log('NEAR Confidential Balance owner:', await nearIntents.getConfidentialAccountId())
}

// Experimental. Reads the NEAR Confidential Balance; signs in first when there is no valid session.
// The sign-in is a message signature in the wallet: no transaction, no funds move.
export async function readConfidentialBalance (nearIntents) {
  try {
    return await nearIntents.getConfidentialBalances()
  } catch (error) {
    const signInNeeded = error instanceof ConfidentialSwapError &&
      (error.reason === ConfidentialSwapErrorReason.SESSION_REQUIRED ||
        error.reason === ConfidentialSwapErrorReason.SESSION_EXPIRED)
    if (!signInNeeded) throw error

    await nearIntents.authenticateConfidentialBalance()
    return nearIntents.getConfidentialBalances()
  }
}
