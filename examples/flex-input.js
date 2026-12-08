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

export async function flexSwap (nearIntents) {
  const options = {
    fromToken: BASE_USDC,
    toToken: ARB_USDC,
    toChain: 'arbitrum',
    fromTokenAmount: 100_000_000n, // 100 USDC
    swapType: 'FLEX_INPUT',
    slippage: 0.01
  }

  const quote = await nearIntents.quoteSwidge(options)
  console.log('Any total deposit from', quote.minAmountIn, 'is swapped')

  return nearIntents.swidge(options) // sends exactly quote.fromTokenAmount
}
