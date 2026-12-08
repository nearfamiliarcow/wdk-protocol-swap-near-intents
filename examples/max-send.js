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

const ARB_USDC = '0xaf88d065e77c8cc2239327c5edb3a432268e5831'

export async function swapAllEth (nearIntents) {
  const max = await nearIntents.getMaxSwidgeAmount({ fromToken: 'native' })
  console.log('Spendable ETH after the gas reserve:', max)

  const result = await nearIntents.swidge({
    fromToken: 'native',
    toToken: ARB_USDC,
    toChain: 'arbitrum',
    useMaxAmount: true
  })

  if (result.requoted) {
    console.log('Balance or gas changed. Requoted from', result.initialFromTokenAmount, 'to', result.fromTokenAmount)
  }
  return result
}
