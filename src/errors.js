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

import { ProviderError, ValueError } from '@tetherto/wdk-wallet/protocols'

/** Maximum number of characters of a response body kept on an error. */
export const MAX_ERROR_BODY_LENGTH = 500

/**
 * @typedef {Object} OneClickErrorDetails
 * @property {string} method - The HTTP method of the failed request.
 * @property {string} path - The API path of the failed request (no query string, no host).
 * @property {number} [status] - The HTTP status code, if a response was received.
 * @property {string} [correlationId] - The 1Click correlation id, if the response had one.
 * @property {string} [body] - The response body, truncated to 500 characters.
 * @property {string} [apiMessage] - The 'message' field of the 1Click error response, if any.
 */

/**
 * Copies the request details onto an error.
 *
 * @param {Error} error - The error.
 * @param {OneClickErrorDetails} details - The details.
 */
function assignDetails (error, details) {
  error.method = details.method
  error.path = details.path
  error.status = details.status
  error.correlationId = details.correlationId
  error.body = details.body
  error.apiMessage = details.apiMessage
}

/**
 * Thrown when the 1Click API cannot be reached, times out, answers with an unexpected HTTP
 * status, or returns a malformed body. Carries the HTTP status, the 1Click correlation id and
 * a truncated response body. Never carries the API key.
 */
export class OneClickApiError extends ProviderError {
  /**
   * Creates a new 1Click api error.
   *
   * @param {string} message - The error's message.
   * @param {OneClickErrorDetails & { reason: string, cause?: unknown }} options - The error's details.
   */
  constructor (message, options) {
    super(message, { reason: options.reason, cause: options.cause })

    this.name = 'OneClickApiError'

    /** @type {string} */
    this.method = undefined
    /** @type {string} */
    this.path = undefined
    /** @type {number | undefined} */
    this.status = undefined
    /** @type {string | undefined} */
    this.correlationId = undefined
    /** @type {string | undefined} */
    this.body = undefined
    /** @type {string | undefined} */
    this.apiMessage = undefined

    assignDetails(this, options)
  }
}

/**
 * Thrown when the 1Click API rejects a request as invalid (HTTP 400 or 422), for example an
 * unsupported pair, an amount that is too low or a recipient in the wrong format. Carries the
 * HTTP status, the 1Click correlation id and a truncated response body.
 */
export class OneClickRequestError extends ValueError {
  /**
   * Creates a new 1Click request error.
   *
   * @param {string} message - The error's message.
   * @param {OneClickErrorDetails & { cause?: unknown }} options - The error's details.
   */
  constructor (message, options) {
    super(message, { cause: options.cause })

    this.name = 'OneClickRequestError'

    /** @type {string} */
    this.method = undefined
    /** @type {string} */
    this.path = undefined
    /** @type {number | undefined} */
    this.status = undefined
    /** @type {string | undefined} */
    this.correlationId = undefined
    /** @type {string | undefined} */
    this.body = undefined
    /** @type {string | undefined} */
    this.apiMessage = undefined

    assignDetails(this, options)
  }
}

/**
 * Reasons of {@link QuoteVerificationError}.
 *
 * @readonly
 * @enum {string}
 */
export const QuoteVerificationErrorReason = {
  /** The response is not a usable quote (missing fields, non-integer amounts, no deposit address). */
  INVALID_RESPONSE: 'INVALID_RESPONSE',
  /** The 1Click signature is missing or does not match the quote. */
  INVALID_SIGNATURE: 'INVALID_SIGNATURE',
  /** The echoed request or the quoted amounts do not match what the module asked for. */
  QUOTE_MISMATCH: 'QUOTE_MISMATCH',
  /** The deposit address is not a valid address on the source chain. */
  INVALID_DEPOSIT_ADDRESS: 'INVALID_DEPOSIT_ADDRESS'
}

/**
 * Thrown when a quote fails the on-device checks before any deposit (S1, S2): bad signature,
 * echoed request or amounts that differ from the request, or an invalid deposit address.
 * Nothing was sent. Carries the 1Click correlation id when the quote has one.
 */
export class QuoteVerificationError extends ProviderError {
  /**
   * @param {string} message - The error's message.
   * @param {{ reason: string, correlationId?: string, cause?: unknown }} options - The error's details.
   */
  constructor (message, options) {
    super(message, { reason: options.reason, cause: options.cause })

    this.name = 'QuoteVerificationError'

    /** @type {string | undefined} */
    this.correlationId = options.correlationId
  }
}

/**
 * Thrown when a quote is past its deadline or older than the 'maxQuoteAgeMs' limit (M5).
 * Nothing was sent; request a new quote. Reason 'QUOTE_EXPIRED' or 'QUOTE_STALE'.
 */
export class QuoteExpiredError extends ProviderError {
  /**
   * @param {string} message - The error's message.
   * @param {{ reason: 'QUOTE_EXPIRED' | 'QUOTE_STALE', correlationId?: string }} options - The error's details.
   */
  constructor (message, options) {
    super(message, { reason: options.reason })

    this.name = 'QuoteExpiredError'

    /** @type {string | undefined} */
    this.correlationId = options.correlationId
  }
}

/**
 * Thrown when a quote's deposit address was already used for a deposit in this process, by
 * any protocol instance (M6: one quote, one send). Nothing was sent.
 */
export class QuoteAlreadyUsedError extends ProviderError {
  /**
   * @param {string} message - The error's message.
   * @param {{ correlationId?: string }} [options] - The error's details.
   */
  constructor (message, options = {}) {
    super(message, { reason: 'QUOTE_ALREADY_USED' })

    this.name = 'QuoteAlreadyUsedError'

    /** @type {string | undefined} */
    this.correlationId = options.correlationId
  }
}

/**
 * Reasons of {@link ConfidentialSwapError}.
 *
 * @readonly
 * @enum {string}
 */
export const ConfidentialSwapErrorReason = {
  /** 1Click only quotes confidential swaps for authenticated partners (HTTP 401 without a key). */
  AUTHENTICATION_REQUIRED: 'CONFIDENTIAL_AUTHENTICATION_REQUIRED',
  /**
   * 1Click rejected a confidential FLEX_INPUT swap. Defensive fallback only: 1Click accepted
   * FLEX_INPUT + confidential 'basic' in keyed quotes on 2026-12-08.
   */
  FLEX_INPUT_UNSUPPORTED: 'CONFIDENTIAL_FLEX_INPUT_UNSUPPORTED'
}

/**
 * Thrown when 1Click refuses a confidential quote (D8): confidential swaps need a partner API
 * key (or a proxy / quoteProvider that adds one), or 1Click rejected confidentiality for the
 * requested swap type. The module never downgrades a confidential request to public on its
 * own; turn confidentiality off explicitly ('confidential: false') to swap publicly. Nothing
 * was sent. Carries the HTTP status, correlation id and 1Click message of the rejection.
 */
export class ConfidentialSwapError extends ProviderError {
  /**
   * @param {string} message - The error's message.
   * @param {{ reason: string, cause?: unknown }} options - The error's details.
   */
  constructor (message, options) {
    super(message, { reason: options.reason, cause: options.cause })

    this.name = 'ConfidentialSwapError'

    /** @type {string | undefined} */
    this.method = undefined
    /** @type {string | undefined} */
    this.path = undefined
    /** @type {number | undefined} */
    this.status = undefined
    /** @type {string | undefined} */
    this.correlationId = undefined
    /** @type {string | undefined} */
    this.body = undefined
    /** @type {string | undefined} */
    this.apiMessage = undefined
  }
}

/**
 * Copies the 1Click request details (status, correlation id, body) from one error onto another.
 *
 * @template {Error} E
 * @param {E} target - The error to enrich.
 * @param {unknown} source - The original error.
 * @returns {E} The enriched error.
 */
export function copyApiDetails (target, source) {
  if (source instanceof OneClickApiError || source instanceof OneClickRequestError) {
    assignDetails(target, source)
  }

  return target
}

/**
 * Truncates a response body for inclusion in an error.
 *
 * @param {string} body - The body.
 * @returns {string} The truncated body.
 */
export function truncateBody (body) {
  if (body.length <= MAX_ERROR_BODY_LENGTH) return body
  return body.slice(0, MAX_ERROR_BODY_LENGTH) + '…[truncated]'
}

/**
 * Tells whether an error must cross this module untouched (A9, A10): policy violations from
 * `@tetherto/wdk-policies` and disposal errors from the wallet. Matched by name, so that a
 * second copy of either package does not break the check.
 *
 * @param {unknown} error - The error.
 * @returns {boolean} True if the error must be rethrown as-is.
 */
export function isPassThroughError (error) {
  const name = /** @type {any} */ (error)?.name
  return name === 'PolicyViolationError' || name === 'DisposalError'
}

/**
 * Tells whether an error is a WDK error (a sub-class of `WdkError`). Matched by the class
 * name along the prototype chain, so that errors from a second copy of `@tetherto/wdk-wallet`
 * (e.g. bundled by a wallet package) count too.
 *
 * @param {unknown} error - The error.
 * @returns {boolean} True if the error is a WDK error.
 */
export function isWdkError (error) {
  if (error === null || typeof error !== 'object') return false
  for (let proto = Object.getPrototypeOf(error); proto !== null; proto = Object.getPrototypeOf(proto)) {
    if (proto.constructor?.name === 'WdkError') return true
  }
  return false
}

/**
 * Collects the messages of an error, its ethers-style details and its causes.
 *
 * @param {any} error - The error.
 * @returns {string} The messages, joined.
 */
function errorText (error) {
  const parts = []
  for (let current = error, depth = 0; current && depth < 3; current = current.cause, depth++) {
    for (const value of [current.message, current.shortMessage, current.info?.error?.message, current.error?.message]) {
      if (typeof value === 'string') parts.push(value)
    }
  }
  return parts.join(' | ')
}

/**
 * Tells whether a wallet error says the account cannot pay, and which balance is short. Looks
 * at WDK error reasons (`TransferError`, `TransactionError`), the ethers `INSUFFICIENT_FUNDS`
 * code, and the usual node and wallet messages ("insufficient funds", "insufficient token
 * balance", "transfer amount exceeds balance"). A bare revert without data ("missing revert
 * data") is not counted: it does not say why the simulation failed.
 *
 * @param {unknown} error - The error.
 * @param {boolean} native - True if the source token is the native token.
 * @returns {'INSUFFICIENT_BALANCE' | 'INSUFFICIENT_TOKEN_BALANCE' | undefined} The swidge error reason, or undefined if the error is not clearly a balance error.
 */
export function balanceErrorReason (error, native) {
  if (error === null || typeof error !== 'object') return undefined
  const any = /** @type {any} */ (error)

  for (let current = any, depth = 0; current && depth < 3; current = current.cause, depth++) {
    if (current.reason === 'INSUFFICIENT_TOKEN_BALANCE') return 'INSUFFICIENT_TOKEN_BALANCE'
    if (current.reason === 'INSUFFICIENT_BALANCE' || current.code === 'INSUFFICIENT_FUNDS') return 'INSUFFICIENT_BALANCE'
  }

  const text = errorText(any)
  if (/insufficient token balance|transfer amount exceeds balance|exceeds token balance/i.test(text)) return 'INSUFFICIENT_TOKEN_BALANCE'
  if (/insufficient funds|insufficient (native|gas|eth|trx|sol|ton) balance/i.test(text)) return 'INSUFFICIENT_BALANCE'
  if (/insufficient balance|not enough (balance|funds)/i.test(text)) return native ? 'INSUFFICIENT_BALANCE' : 'INSUFFICIENT_TOKEN_BALANCE'
  return undefined
}
