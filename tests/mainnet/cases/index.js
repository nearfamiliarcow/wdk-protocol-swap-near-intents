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

// The T6 cases, in the order of the plan's proposed set, then the cases added for behaviours
// that unit tests cannot verify (U1-U9 in PLAN-AUDIT.md).

import usdcBaseArbExactIn from './usdc-base-arb-exact-in.js'
import usdtTronEvm from './usdt-tron-evm.js'
import solanaEvm from './solana-evm.js'
import btcMaxSend from './btc-max-send.js'
import tonDeposit from './ton-deposit.js'
import tonGasless from './ton-gasless.js'
import aptosDeposit from './aptos-deposit.js'
import confidentialBasic from './confidential-basic.js'
import exactOut from './exact-out.js'
import gasless4337 from './gasless-4337.js'
import shortDeposit from './short-deposit.js'
import keylessVsKeyed from './keyless-vs-keyed.js'
import flexInput from './flex-input.js'
import tronGasfree from './tron-gasfree.js'

export const CASES = [
  usdcBaseArbExactIn,
  usdtTronEvm,
  solanaEvm,
  btcMaxSend,
  tonDeposit,
  tonGasless,
  aptosDeposit,
  confidentialBasic,
  exactOut,
  gasless4337,
  shortDeposit,
  keylessVsKeyed,
  flexInput,
  tronGasfree
]
