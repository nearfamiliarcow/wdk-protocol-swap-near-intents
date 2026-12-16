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

'use strict'

import {
  ConfidentialSwapError,
  ConfidentialSwapErrorReason,
  OneClickRequestError,
  QuoteVerificationError,
  QuoteVerificationErrorReason,
  copyApiDetails
} from './errors.js'
import { MAX_KEYLESS_APP_FEE_BPS, MAX_TOTAL_FEE_BPS } from './referral.js'
import { verifyQuoteSignature } from './quote-signature.js'
import { sameAddress } from './addresses.js'
import { isNativeToken } from './token-registry.js'

/** @typedef {import('./near-intents-swidge-protocol.js').AppFee} AppFee */
/** @typedef {import('./near-intents-swidge-protocol.js').OneClickQuoteRequest} OneClickQuoteRequest */
/** @typedef {import('./near-intents-swidge-protocol.js').OneClickQuoteResponse} OneClickQuoteResponse */
/** @typedef {import('./one-click-client.js').OneClickToken} OneClickToken */
/** @typedef {import('./token-registry.js').TokenSnapshot} TokenSnapshot */

/**
 * The chains and tokens of a quote request, used for error messages.
 *
 * @internal
 * @typedef {Object} QuotePair
 * @property {string} sourceChain - The 1Click source chain id.
 * @property {string} destinationChain - The 1Click destination chain id.
 * @property {OneClickToken} originToken - The 1Click token sent from the source chain.
 * @property {OneClickToken} destinationToken - The 1Click token received on the destination chain.
 */

/** The 1Click asset id of native Bitcoin (quotes with Bitcoin on either side do not verify). */
const BTC_ASSET_ID = 'nep141:btc.omft.near'

/** The echoed request fields that must equal the requested ones exactly. */
const ECHOED_FIELDS = ['dry', 'swapType', 'originAsset', 'destinationAsset', 'depositType', 'recipientType', 'refundType', 'referral', 'amount', 'slippageTolerance']

/** The echoed address fields, compared as addresses of their chain. */
const ECHOED_ADDRESS_FIELDS = ['recipient', 'refundTo']

/** The quote amounts that must be integer strings. */
const AMOUNT_FIELDS = ['amountIn', 'amountOut', 'minAmountOut']

/**
 * Tells whether a value is a string of decimal digits.
 *
 * @internal
 * @param {unknown} value - The value to check.
 * @returns {boolean} True if the value is an integer string.
 */
export function isIntegerString (value) {
  return typeof value === 'string' && /^\d+$/.test(value)
}

/**
 * Tells whether a value of untrusted data is a non-null object.
 *
 * @param {unknown} value - A value of a quote response or of a thrown error.
 * @returns {boolean} True if the value is a non-null object.
 */
function isRecord (value) {
  return value !== null && typeof value === 'object'
}

/**
 * Returns a value of untrusted data as a record, or an empty record.
 *
 * @param {unknown} value - A value of a quote response or of a thrown error, whose fields are read.
 * @returns {Record<string, unknown>} The value if it is a non-null object, else an empty object.
 */
function asRecord (value) {
  return isRecord(value) ? /** @type {Record<string, unknown>} */ (value) : {}
}

/**
 * Builds a verification error about a quote response.
 *
 * @internal
 * @param {string} problem - What is wrong with the quote, put into the message.
 * @param {QuoteVerificationErrorReason} reason - The reason of the error.
 * @param {unknown} response - The quote response, as received; its correlation id, if a string, is put on the error.
 * @param {string} [hint] - An optional explanation, starting with a space, put at the end (default: none).
 * @returns {QuoteVerificationError} The error, with the response's correlation id.
 */
export function quoteError (problem, reason, response, hint = '') {
  const id = /** @type {{ correlationId?: unknown } | undefined} */ (response)?.correlationId
  const correlationId = typeof id === 'string' ? id : undefined
  return new QuoteVerificationError(`Unusable 1Click quote: ${problem}.${correlationId ? ` (correlationId: ${correlationId})` : ''} Nothing was sent.${hint}`, { reason, correlationId })
}

/**
 * Explains a known cause of a failed quote signature, if there is one: Bitcoin on either side,
 * or a '(DEPRECATED)' 1Click asset.
 *
 * @internal
 * @param {OneClickQuoteRequest} request - The quote request, whose origin and destination assets are checked.
 * @param {TokenSnapshot} [snapshot] - The token list snapshot, if known.
 * @returns {string} The hint, starting with a space, or ''.
 */
export function signatureFailureHint (request, snapshot) {
  const assets = [request.originAsset, request.destinationAsset]

  if (assets.includes(BTC_ASSET_ID) || assets.some(id => snapshot?.byAssetId.get(id)?.blockchain === 'btc')) {
    return ' This is likely the known 1Click issue: quotes with Bitcoin as the source or the destination currently fail signature verification, so Bitcoin is blocked until 1Click fixes it.'
  }

  for (const id of assets) {
    const token = snapshot?.byAssetId.get(id)
    if (!snapshot || !token || !token.symbol.toUpperCase().includes('DEPRECATED')) continue
    const replacement = isNativeToken(token) ? snapshot.findNative(token.blockchain) : snapshot.findEquivalent(token, token.blockchain)
    const suggestion = replacement && replacement.assetId !== id ? ` Use the current asset '${replacement.assetId}' instead.` : ''
    return ` The asset '${id}' is marked deprecated by 1Click, and quotes for deprecated assets fail signature verification.${suggestion}`
  }

  return ''
}

/**
 * Checks the app fees 1Click returned in the quote against the requested ones. The recipients
 * must match exactly and in the same order. Each returned fee must equal the requested fee or,
 * keyless only, half of it (rounded down or up).
 *
 * @internal
 * @param {AppFee[] | undefined} requested - The app fees of the quote request, if any.
 * @param {unknown} echoed - The app fees in the quote's echoed request.
 * @param {boolean} authenticated - True if the quote was requested on an authenticated path.
 * @returns {boolean} True if the echo is acceptable.
 */
export function appFeesEchoMatches (requested, echoed, authenticated) {
  const want = requested ?? []
  const got = Array.isArray(echoed) ? echoed : []
  if (want.length !== got.length) return false

  return want.every((appFee, index) => {
    const echo = got[index]
    if (echo === null || typeof echo !== 'object' || echo.recipient !== appFee.recipient) return false
    if (echo.fee === appFee.fee) return true
    return !authenticated && (echo.fee === Math.floor(appFee.fee / 2) || echo.fee === Math.ceil(appFee.fee / 2))
  })
}

/**
 * Returns the app fees 1Click echoed in a quote, as plain { recipient, fee } objects.
 *
 * @internal
 * @param {OneClickQuoteResponse} response - The verified quote response.
 * @returns {AppFee[]} The echoed app fees (empty if none).
 */
export function echoedAppFees (response) {
  const list = response.quoteRequest.appFees
  return Array.isArray(list) ? list.map(({ recipient, fee }) => ({ recipient, fee })) : []
}

/**
 * Verifies a quote response against the request that produced it: the response shape, the
 * 1Click signature, the echoed request fields and the quoted amounts. A quote that fails any
 * check is never used (fail closed).
 *
 * @internal
 * @param {OneClickQuoteRequest} request - The quote request the response must echo.
 * @param {unknown} response - The quote response, as received.
 * @param {Object} options - The signing key, the authentication state and the token list used to verify the response.
 * @param {string} options.publicKey - The 1Click quote signing public key.
 * @param {boolean} options.authenticated - True if the quote was requested on an authenticated path.
 * @param {TokenSnapshot} [options.snapshot] - The token list snapshot, for a hint on signature failures.
 * @returns {OneClickQuoteResponse} The response, unchanged, once every check passed.
 * @throws {QuoteVerificationError} If the response is malformed (INVALID_RESPONSE), its signature is invalid (INVALID_SIGNATURE), or it does not match the request (QUOTE_MISMATCH).
 */
export function verifyQuoteResponse (request, response, { publicKey, authenticated, snapshot }) {
  const { INVALID_RESPONSE, INVALID_SIGNATURE, QUOTE_MISMATCH } = QuoteVerificationErrorReason
  const candidate = asRecord(response)
  const requested = /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (request))

  if (!isRecord(candidate.quote) || !isRecord(candidate.quoteRequest)) {
    throw quoteError('the response has no quote or quoteRequest', INVALID_RESPONSE, response)
  }
  const quote = /** @type {Record<string, unknown>} */ (candidate.quote)
  const echoed = /** @type {Record<string, unknown>} */ (candidate.quoteRequest)

  for (const field of AMOUNT_FIELDS) {
    if (!isIntegerString(quote[field])) {
      throw quoteError(`quote.${field} is not an integer amount`, INVALID_RESPONSE, response)
    }
  }

  if (echoed.referral !== request.referral) {
    throw quoteError(`the quote's referral '${echoed.referral}' is not '${request.referral}'`, QUOTE_MISMATCH, response)
  }

  if (!verifyQuoteSignature(/** @type {OneClickQuoteResponse} */ (response), publicKey)) {
    // Live quotes with Bitcoin on either side, and quotes for '(DEPRECATED)' assets, currently
    // fail here (cause on 1Click's side). Fail closed: an unverified quote is never used.
    if (typeof candidate.signature !== 'string') {
      throw quoteError('it is not signed', INVALID_SIGNATURE, response)
    }
    throw quoteError('its 1Click signature did not verify', INVALID_SIGNATURE, response, signatureFailureHint(request, snapshot))
  }

  for (const field of ECHOED_FIELDS) {
    if (echoed[field] !== requested[field]) {
      throw quoteError(`the quote's ${field} '${echoed[field]}' is not the requested '${requested[field]}'`, QUOTE_MISMATCH, response)
    }
  }

  for (const field of ECHOED_ADDRESS_FIELDS) {
    if (!sameAddress(echoed[field], requested[field])) {
      throw quoteError(`the quote's ${field} '${echoed[field]}' is not the requested '${requested[field]}'`, QUOTE_MISMATCH, response)
    }
  }

  const confidentiality = echoed.confidentiality ?? 'public'
  if (confidentiality !== request.confidentiality) {
    throw quoteError(`the quote's confidentiality '${confidentiality}' is not the requested '${request.confidentiality}'`, QUOTE_MISMATCH, response)
  }

  if (!appFeesEchoMatches(request.appFees, echoed.appFees, authenticated)) {
    throw quoteError("the quote's app fees are not the requested ones", QUOTE_MISMATCH, response)
  }

  const amount = BigInt(request.amount)
  const amountIn = BigInt(/** @type {string} */ (quote.amountIn))
  const amountOut = BigInt(/** @type {string} */ (quote.amountOut))
  const minAmountOut = BigInt(/** @type {string} */ (quote.minAmountOut))

  if (amountIn <= 0n) {
    throw quoteError('the quoted input is zero', QUOTE_MISMATCH, response)
  }

  if (request.swapType === 'EXACT_OUTPUT') {
    if (amountOut < amount) {
      throw quoteError(`the quoted output ${amountOut} is below the requested ${amount}`, QUOTE_MISMATCH, response)
    }
    if (isIntegerString(quote.minAmountIn) && BigInt(quote.minAmountIn) > amountIn) {
      throw quoteError(`the quoted min. input ${quote.minAmountIn} exceeds the max. input ${amountIn}`, QUOTE_MISMATCH, response)
    }
  } else if (amountIn !== amount) {
    throw quoteError(`the quoted input ${amountIn} differs from the requested ${amount}`, QUOTE_MISMATCH, response)
  } else if (request.swapType === 'FLEX_INPUT' && isIntegerString(quote.minAmountIn) && BigInt(quote.minAmountIn) > amountIn) {
    throw quoteError(`the quoted min. input ${quote.minAmountIn} exceeds the input ${amountIn}`, QUOTE_MISMATCH, response)
  }

  if (minAmountOut > amountOut) {
    throw quoteError(`the quoted min. output ${minAmountOut} exceeds the output ${amountOut}`, QUOTE_MISMATCH, response)
  }

  return /** @type {OneClickQuoteResponse} */ (response)
}

/**
 * Maps a 1Click rejection of a confidential quote to a ConfidentialSwapError: HTTP 401/403 (or
 * an authentication message) about confidential quotes means a partner key is needed; a 4xx
 * naming confidentiality or flex on a FLEX_INPUT swap means 1Click refused that combination.
 * The request is never retried as public.
 *
 * @internal
 * @param {unknown} error - The error of the API or the quote provider.
 * @param {OneClickQuoteRequest} request - The quote request, whose confidentiality and swap type decide the mapping.
 * @returns {ConfidentialSwapError | undefined} The mapped error, or undefined if the error is not about confidentiality.
 */
export function mapConfidentialRejection (error, request) {
  if (request.confidentiality !== 'basic' || !isRecord(error)) return undefined

  const source = asRecord(error)
  const message = typeof source.apiMessage === 'string' ? source.apiMessage : typeof source.message === 'string' ? source.message : ''
  const status = typeof source.status === 'number' ? source.status : undefined
  const correlation = typeof source.correlationId === 'string' ? ` (correlationId: ${source.correlationId})` : ''

  let mapped
  if (/confidential/i.test(message) && (status === 401 || status === 403 || /authenticat|unauthori[sz]ed|api key/i.test(message))) {
    mapped = new ConfidentialSwapError(
      `1Click requires partner authentication for confidential swaps (${message})${correlation}. Configure a partner API key ('apiKey'), or a proxy ('baseUrl') or 'quoteProvider' that adds one; or set 'confidential: false' to swap publicly. Nothing was sent.`,
      { reason: ConfidentialSwapErrorReason.AUTHENTICATION_REQUIRED, cause: error })
  } else if (request.swapType === 'FLEX_INPUT' && /confidential|flex/i.test(message) && status !== undefined && status >= 400 && status < 500) {
    mapped = new ConfidentialSwapError(
      `1Click rejected a confidential FLEX_INPUT swap (${message})${correlation}. Use an exact-in swap, or set 'confidential: false' for this FLEX_INPUT swap. Nothing was sent.`,
      { reason: ConfidentialSwapErrorReason.FLEX_INPUT_UNSUPPORTED, cause: error })
  } else {
    return undefined
  }

  const target = /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (mapped))
  for (const key of ['method', 'path', 'status', 'correlationId', 'body', 'apiMessage']) {
    if (source[key] !== undefined) target[key] = source[key]
  }
  return mapped
}

/**
 * Maps a 1Click quote rejection (HTTP 400 or 422) to an error with a clear message.
 *
 * @internal
 * @param {OneClickRequestError} error - The rejection of the quote request, with the 1Click message.
 * @param {OneClickQuoteRequest} request - The rejected quote request, whose app fees and addresses are named in the message.
 * @param {QuotePair} pair - The chains and tokens of the request.
 * @returns {OneClickRequestError} The error with a clear message, with the rejection as 'cause'.
 */
export function mapQuoteRejection (error, request, pair) {
  const message = error.apiMessage ?? ''
  const route = `${pair.originToken.symbol} on '${pair.sourceChain}' -> ${pair.destinationToken.symbol} on '${pair.destinationChain}'`

  let text
  if (Array.isArray(request.appFees) && request.appFees.length > 0 && /fee/i.test(message) &&
    !/too low|too small|minimum/i.test(message)) {
    const total = request.appFees.reduce((sum, appFee) => sum + appFee.fee, 0)
    text = `1Click rejected the 'appFees' (total ${total} bps; the module allows at most ${MAX_KEYLESS_APP_FEE_BPS} bps keyless and ${MAX_TOTAL_FEE_BPS} bps with a key): ${message}`
  } else if (/deposit\s*mode/i.test(message)) {
    // The module sends deposits without a memo ('SIMPLE', the API default); origins that
    // accept only MEMO deposits are rejected with "Incorrect depositMode".
    text = `1Click needs a memo deposit (depositMode MEMO) for ${route}; memo deposit chains are not supported as a source by this module: ${message}`
  } else if (/refund/i.test(message)) {
    text = `1Click rejected the refund address '${request.refundTo}' for '${pair.sourceChain}': ${message}`
  } else if (/recipient/i.test(message)) {
    text = `1Click rejected the recipient '${request.recipient}': it must be a valid address on '${pair.destinationChain}' (${message})`
  } else if (/too low|too small|minimum|at least/i.test(message)) {
    text = `The amount is too low for ${route}: ${message}`
  } else if (/^\s*failed to get quote\.?\s*$/i.test(message)) {
    // 1Click's generic answer, seen live for amounts below the route minimum (1 unit of USDC).
    text = `1Click returned no quote for ${route}. The amount may be below the route minimum, or the pair may not be supported; try a larger amount: ${message}`
  } else if (/not supported|unsupported|no route|no quote|failed to get quote|not found|not valid|invalid/i.test(message)) {
    text = `1Click cannot quote ${route}: ${message}`
  } else {
    text = `1Click rejected the quote request for ${route}: ${message || `HTTP ${error.status}`}`
  }

  if (error.correlationId) text += ` (correlationId: ${error.correlationId})`

  return copyApiDetails(new OneClickRequestError(text, { method: error.method, path: error.path, cause: error }), error)
}
