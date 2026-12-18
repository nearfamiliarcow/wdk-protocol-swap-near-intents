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

// When the private balance or history screen opens (a moment the app controls),
// make sure of the session: no request while it is valid, a silent renewal near its expiry, and
// a wallet signature only when it cannot be renewed (signed out, or the refresh token expired:
// 7 days after the sign-in, measured on mainnet 2026-12-18). 600_000 (10 minutes) is the largest
// minValidityMs: access tokens last 15 minutes.
export async function openPrivateBalance (ownerProtocol) {
  const { obtained } = await ownerProtocol.ensureConfidentialSession({ minValidityMs: 600_000 })
  console.log('NEAR Confidential Balance session:', obtained) // 'cached', 'refreshed' or 'signed'
  return ownerProtocol.getConfidentialBalances()
}

// Any NEAR Confidential Balance call (a balance read, a status, a spend, a wait)
// that needs a new sign-in throws an error with 'reauth': the account that must sign. Ask the
// user, sign in on the protocol of that account (ownerProtocol), and try once more. A wait that
// stopped this way carries 'progress' and 'resume' (the same call and arguments).
export async function withSignIn (ownerProtocol, call) {
  try {
    return await call()
  } catch (error) {
    if (error?.reauth === undefined) throw error
    if (error.progress !== undefined) console.log('Stopped for a sign-in; progress so far:', error.progress)
    await ownerProtocol.ensureConfidentialSession()
    return call()
  }
}
