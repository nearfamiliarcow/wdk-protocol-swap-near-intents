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

const ETH_USDT = '0xdac17f958d2ee523a2206206994597c13d831ec7'
const ARB_USDT0 = '0xfd086bc7cd5c481dcc9c85ebe478a1c0b69fcbb9'

export async function payInUsdt (nearIntents, { merchant, price }) {
  const options = {
    fromToken: ETH_USDT,
    toToken: ARB_USDT0,
    toChain: 'arbitrum',
    recipient: merchant,
    toTokenAmount: price // the merchant receives at least this much USDT0
  }

  const quote = await nearIntents.quoteSwidge(options)
  console.log('The user pays', quote.fromTokenAmount, 'USDT (base units)')

  return nearIntents.swidge(options)
}
