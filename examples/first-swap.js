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

const BASE_USDC = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913'
const ARB_USDC = '0xaf88d065e77c8cc2239327c5edb3a432268e5831'

export async function firstSwap (nearIntents) {
  const options = {
    fromToken: BASE_USDC,
    toToken: ARB_USDC,
    toChain: 'arbitrum',
    fromTokenAmount: 5_000_000n // 5 USDC, in base units (6 decimals)
  }

  const quote = await nearIntents.quoteSwidge(options)
  console.log('Minimum received:', quote.toTokenAmountMin, 'Fees:', quote.fees)

  const result = await nearIntents.swidge(options)
  console.log('Deposit tx:', result.hash, 'Swap id:', result.id)

  const status = await nearIntents.waitForCompletion(result.id)
  console.log('Status:', status.status)
  return status
}
