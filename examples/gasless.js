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

// ERC-4337 and Tron gas-free wallets return an operation id, not the on-chain hash.
// When your app has the on-chain hash, report it. This is optional: 1Click also
// detects the deposit at the deposit address.
export async function reportOnChainHash (nearIntents, result, onChainHash) {
  if (result.hashType === 'transaction') return // swidge already reported it
  await nearIntents.reportDepositTransaction(result.id, onChainHash)
}
