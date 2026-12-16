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

// An independent implementation of the 1Click quote signature (the 1Click SDK algorithm), with a
// test key. Used by the jest tests and the Bare scripts, so they never import the module's src/.

import { ed25519 } from '@noble/curves/ed25519.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { base58 } from '@scure/base'

const TEST_SIGNING_SEED = new Uint8Array(32).fill(7)

/** The public key of the test signing key; configure it as 'quoteSigningPublicKey'. */
export const TEST_SIGNING_PUBLIC_KEY = `ed25519:${base58.encode(ed25519.getPublicKey(TEST_SIGNING_SEED))}`

function canonical (value) {
  if (value === undefined) return undefined
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(item => canonical(item) ?? 'null').join(',')}]`
  return `{${Object.keys(value).sort().filter(key => value[key] !== undefined).map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`
}

const or = (value) => value || undefined

function signedMessage (response) {
  const r = response.quoteRequest
  const q = response.quote
  const signed = {
    dry: r.dry,
    swapType: r.swapType,
    slippageTolerance: r.slippageTolerance,
    originAsset: r.originAsset,
    depositType: r.depositType,
    destinationAsset: r.destinationAsset,
    amount: r.amount,
    refundTo: r.refundTo,
    refundType: r.refundType,
    recipient: r.recipient,
    recipientType: r.recipientType,
    deadline: r.deadline,
    quoteWaitingTimeMs: or(r.quoteWaitingTimeMs),
    referral: or(r.referral),
    virtualChainRecipient: or(r.virtualChainRecipient),
    virtualChainRefundRecipient: or(r.virtualChainRefundRecipient),
    customRecipientMsg: or(r.customRecipientMsg),
    amountIn: q.amountIn,
    amountInFormatted: q.amountInFormatted,
    amountInUsd: q.amountInUsd,
    minAmountIn: q.minAmountIn,
    amountOut: q.amountOut,
    amountOutFormatted: q.amountOutFormatted,
    amountOutUsd: q.amountOutUsd,
    minAmountOut: q.minAmountOut,
    timestamp: response.timestamp
  }
  if (!r.dry) {
    Object.assign(signed, {
      depositAddress: or(q.depositAddress),
      depositMemo: or(q.depositMemo),
      deadline: or(q.deadline),
      timeWhenInactive: or(q.timeWhenInactive),
      timeEstimate: or(q.timeEstimate),
      refundFee: or(q.refundFee),
      withdrawFee: or(q.withdrawFee)
    })
  }
  return new TextEncoder().encode(base58.encode(sha256(new TextEncoder().encode(canonical(signed)))))
}

/**
 * Signs a quote response with the test key, in place, and returns it.
 */
export function signQuote (response) {
  response.signature = `ed25519:${base58.encode(ed25519.sign(signedMessage(response), TEST_SIGNING_SEED))}`
  return response
}
