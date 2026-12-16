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

/** @typedef {import('./near-intents-swidge-protocol.js').OneClickQuoteResponse} OneClickQuoteResponse */

/**
 * An object with a custom JSON representation, such as a Date.
 *
 * @internal
 * @typedef {Object} JsonSerializable
 * @property {() => unknown} toJSON - Returns the value to serialise in place of the object.
 */

/** The prefix of ed25519 keys and signatures in 1Click responses. */
const ED25519_PREFIX = 'ed25519:'

/** The length of an ed25519 public key, in bytes. */
const ED25519_KEY_LENGTH = 32

/**
 * The public key 1Click signs quotes with, as built into the 1Click TypeScript SDK
 * ('ed25519:' followed by the base58 key). The default key of verifyQuoteSignature.
 *
 * @type {'ed25519:reYaWhvwu8Jzo3WUM3zhn6VrhuMEF4eADL17qtRVifc'}
 */
export const DEFAULT_QUOTE_SIGNING_PUBLIC_KEY = 'ed25519:reYaWhvwu8Jzo3WUM3zhn6VrhuMEF4eADL17qtRVifc'

/**
 * Serialises a value to deterministic JSON with sorted object keys, matching
 * json-stable-stringify: object entries whose value is undefined (or a function) are skipped,
 * array holes become null, and objects with a toJSON method are serialised as its result.
 *
 * @internal
 * @param {unknown} value - The value to serialise, such as the signed fields of a quote.
 * @returns {string | undefined} The canonical JSON, or undefined if the value is undefined or a function.
 */
export function canonicalJson (value) {
  if (value !== null && typeof value === 'object' && typeof (/** @type {Record<string, unknown>} */ (value).toJSON) === 'function') {
    value = /** @type {JsonSerializable} */ (value).toJSON()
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
 * Maps falsy values to undefined, like the SDK's `x ? x : undefined`.
 *
 * @param {unknown} value - A field of the quote response that is signed only when it is truthy.
 * @returns {unknown} The value, or undefined if it is falsy.
 */
function orUndefined (value) {
  return value || undefined
}

// The 1Click docs ("Verify Quote Signatures", "What is signed") describe the signed message as
// `stringify({ ...quoteRequest, ...quoteResponse, timestamp })`, i.e. the whole request. The SDK
// and the signatures 1Click produces in production sign only the request fields picked below:
// each production quote in tests/fixtures verifies with this subset and none verifies if the
// whole echoed request is hashed. So `confidentiality`, `appFees`, `depositMode` and `insured`
// are not covered by the signature; the protocol compares their echoed values with the request
// instead, which trusts a quoteProvider or proxy for these fields.

/**
 * Picks the signed subset of the echoed quote request, as the 1Click SDK builds it.
 *
 * @param {OneClickQuoteResponse} response - The quote response whose echoed request is read.
 * @returns {Record<string, unknown>} The signed request fields.
 */
function buildSignedQuoteRequest (response) {
  const r = /** @type {Record<string, unknown>} */ (response.quoteRequest)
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
 * Picks the signed subset of the quote, as the 1Click SDK builds it. Live quotes also sign the
 * deposit fields; dry quotes sign only the amounts.
 *
 * @param {OneClickQuoteResponse} response - The quote response whose quote is read.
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
 * @internal
 * @param {OneClickQuoteResponse} response - The quote response to hash.
 * @returns {string} The base58 quote hash that the signature covers.
 */
export function quoteHash (response) {
  const data = canonicalJson({ ...buildSignedQuoteRequest(response), ...buildSignedQuote(response), timestamp: response.timestamp })
  return base58.encode(sha256(new TextEncoder().encode(/** @type {string} */ (data))))
}

/**
 * Decodes an ed25519 key or signature in base58, with or without the 'ed25519:' prefix.
 *
 * @param {string} value - An 'ed25519:'-prefixed (or bare) base58 key or signature.
 * @returns {Uint8Array} The decoded bytes.
 * @throws {Error} If the value is not valid base58.
 */
function decodeEd25519Base58 (value) {
  return base58.decode(value.startsWith(ED25519_PREFIX) ? value.slice(ED25519_PREFIX.length) : value)
}

/**
 * Tells whether a string is a valid ed25519 public key ('ed25519:<base58>' or bare base58).
 *
 * @internal
 * @param {string} key - The public key to check.
 * @returns {boolean} True if the key decodes to 32 bytes.
 */
export function isValidPublicKey (key) {
  try {
    return decodeEd25519Base58(key).length === ED25519_KEY_LENGTH
  } catch {
    return false
  }
}

/**
 * Verifies the 1Click signature of a quote response: the ed25519 signature over the hash of the
 * signed request and quote fields and the timestamp, as the 1Click TypeScript SDK computes it.
 * Checks the response shape at runtime: a response without a string 'signature' or without
 * 'quote' and 'quoteRequest' objects fails verification. Never throws: a malformed response,
 * signature or key yields false.
 *
 * @example
 * // 'response' is the parsed JSON body of a 1Click POST /v0/quote response.
 * if (!verifyQuoteSignature(response)) throw new Error('The quote is not signed by 1Click.')
 * @param {unknown} response - The 1Click quote response (a OneClickQuoteResponse) to verify, as received: raw parsed JSON is accepted.
 * @param {string} [publicKey] - The 1Click quote signing public key, 'ed25519:<base58>' or bare base58 (default: DEFAULT_QUOTE_SIGNING_PUBLIC_KEY).
 * @returns {boolean} True if the signature is valid for the response and key, false otherwise.
 * @see https://docs.near-intents.org/integration/distribution-channels/1click-api/verify-quote-signature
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
