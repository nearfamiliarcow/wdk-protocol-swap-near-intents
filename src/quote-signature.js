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
//
// Quote signature verification ported from @defuse-protocol/one-click-sdk-typescript
// (src/quote-signature.ts, v0.1.26), Copyright Defuse Protocol, ISC license:
//
//   Permission to use, copy, modify, and/or distribute this software for any purpose with or
//   without fee is hereby granted, provided that the above copyright notice and this
//   permission notice appear in all copies.
//
// Changes: tweetnacl replaced by @noble/curves ed25519, json-stable-stringify replaced by the
// equivalent canonicalJson below (no CommonJS deps, runs under Bare).

'use strict'

import { ed25519 } from '@noble/curves/ed25519.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { base58 } from '@scure/base'

const ED25519_PREFIX = 'ed25519:'

/** The 1Click quote signing public key built into the 1Click TS SDK (K7). */
export const DEFAULT_QUOTE_SIGNING_PUBLIC_KEY = 'ed25519:reYaWhvwu8Jzo3WUM3zhn6VrhuMEF4eADL17qtRVifc'

/**
 * Deterministic JSON with sorted object keys, matching json-stable-stringify: object entries
 * whose value is undefined (or a function) are skipped, array holes become null.
 *
 * @param {unknown} value - The value.
 * @returns {string | undefined} The canonical JSON, or undefined for undefined values.
 */
export function canonicalJson (value) {
  if (value !== null && typeof value === 'object' && typeof (/** @type {any} */ (value).toJSON) === 'function') {
    value = /** @type {any} */ (value).toJSON()
  }

  if (value === undefined || typeof value === 'function') return undefined
  if (value === null || typeof value !== 'object') return JSON.stringify(value)

  if (Array.isArray(value)) {
    return `[${value.map(item => canonicalJson(item) ?? 'null').join(',')}]`
  }

  const record = /** @type {Record<string, unknown>} */ (value)
  const parts = []
  for (const key of Object.keys(record).sort()) {
    const json = canonicalJson(record[key])
    if (json !== undefined) parts.push(`${JSON.stringify(key)}:${json}`)
  }
  return `{${parts.join(',')}}`
}

/**
 * @param {unknown} value - A value.
 * @returns {unknown} The value, or undefined if falsy (the SDK's `x ? x : undefined`).
 */
function orUndefined (value) {
  return value || undefined
}

/**
 * The signed subset of the echoed quote request, as the 1Click SDK builds it.
 *
 * Scope: the 1Click docs (Verify Quote Signatures, "What is signed") describe the signed message
 * as `stringify({ ...quoteRequest, ...quoteResponse, timestamp })`, i.e. the whole request. The
 * SDK (verifyQuoteSignature, v0.1.26) and the signatures 1Click produces in production sign only
 * the fields below. Verified 2026-12-08 against the 7 production quotes in tests/fixtures: each
 * verifies with this subset and none verifies if the whole echoed request is hashed. So
 * `confidentiality` and `appFees` (and `depositMode`, `insured`) are NOT covered by the signature. They are protected by the S1 echo check in
 * the protocol (`_verifyQuote` compares the echoed values with the request) instead. That echo is
 * unsigned, so a quoteProvider or proxy is trusted for these two fields.
 *
 * @param {any} response - The quote response.
 * @returns {Record<string, unknown>} The signed request fields.
 */
function buildSignedQuoteRequest (response) {
  const r = response.quoteRequest
  return {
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
    quoteWaitingTimeMs: orUndefined(r.quoteWaitingTimeMs),
    referral: orUndefined(r.referral),
    virtualChainRecipient: orUndefined(r.virtualChainRecipient),
    virtualChainRefundRecipient: orUndefined(r.virtualChainRefundRecipient),
    customRecipientMsg: orUndefined(r.customRecipientMsg)
  }
}

/**
 * The signed subset of the quote, as the 1Click SDK builds it.
 *
 * @param {any} response - The quote response.
 * @returns {Record<string, unknown>} The signed quote fields.
 */
function buildSignedQuote (response) {
  const q = response.quote
  const signed = {
    amountIn: q.amountIn,
    amountInFormatted: q.amountInFormatted,
    amountInUsd: q.amountInUsd,
    minAmountIn: q.minAmountIn,
    amountOut: q.amountOut,
    amountOutFormatted: q.amountOutFormatted,
    amountOutUsd: q.amountOutUsd,
    minAmountOut: q.minAmountOut
  }

  if (response.quoteRequest.dry) return signed

  return {
    ...signed,
    depositAddress: orUndefined(q.depositAddress),
    depositMemo: orUndefined(q.depositMemo),
    deadline: orUndefined(q.deadline),
    timeWhenInactive: orUndefined(q.timeWhenInactive),
    timeEstimate: orUndefined(q.timeEstimate),
    refundFee: orUndefined(q.refundFee),
    withdrawFee: orUndefined(q.withdrawFee)
  }
}

/**
 * Computes the message 1Click signs for a quote response: base58(sha256(canonical json of the
 * signed request fields, the signed quote fields and the timestamp)).
 *
 * @param {any} response - The quote response.
 * @returns {string} The quote hash.
 */
export function quoteHash (response) {
  const data = canonicalJson({ ...buildSignedQuoteRequest(response), ...buildSignedQuote(response), timestamp: response.timestamp })
  return base58.encode(sha256(new TextEncoder().encode(/** @type {string} */ (data))))
}

/**
 * @param {string} value - An 'ed25519:'-prefixed (or bare) base58 key or signature.
 * @returns {Uint8Array} The bytes.
 */
function decodeEd25519Base58 (value) {
  return base58.decode(value.startsWith(ED25519_PREFIX) ? value.slice(ED25519_PREFIX.length) : value)
}

/**
 * Tells whether a string is a valid ed25519 public key ('ed25519:<base58>' or bare base58).
 *
 * @param {unknown} key - The key.
 * @returns {boolean} True if the key decodes to 32 bytes.
 */
export function isValidPublicKey (key) {
  if (typeof key !== 'string') return false
  try {
    return decodeEd25519Base58(key).length === 32
  } catch {
    return false
  }
}

/**
 * Verifies the 1Click signature of a quote response (S2). Never throws.
 *
 * @param {any} response - The quote response (with 'quote', 'quoteRequest', 'signature' and 'timestamp').
 * @param {string} [publicKey] - The 1Click quote signing public key (default: the key built into the 1Click SDK).
 * @returns {boolean} True if the signature is valid for the response.
 */
export function verifyQuoteSignature (response, publicKey = DEFAULT_QUOTE_SIGNING_PUBLIC_KEY) {
  try {
    if (typeof response?.signature !== 'string' || response.quote === null || typeof response.quote !== 'object' ||
      response.quoteRequest === null || typeof response.quoteRequest !== 'object') {
      return false
    }
    const signature = decodeEd25519Base58(response.signature)
    const key = decodeEd25519Base58(publicKey)
    const message = new TextEncoder().encode(quoteHash(response))
    return ed25519.verify(signature, message, key, { zip215: false })
  } catch {
    return false
  }
}
