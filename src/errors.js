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

import { ProviderError, ValueError, WdkError } from '@tetherto/wdk-wallet/protocols'

/**
 * Maximum number of characters of a response body kept on an error.
 *
 * @internal
 */
export const MAX_ERROR_BODY_LENGTH = 500

/**
 * The details of a failed 1Click request.
 *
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
 * @param {Error} error - The error that receives the details.
 * @param {OneClickErrorDetails} details - The request details to copy.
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
 * An error that represents a failed call to the 1Click API: the API could not be reached, timed
 * out, answered with an unexpected HTTP status, or returned a malformed body. Carries the HTTP
 * status, the 1Click correlation id and a truncated response body. Never carries the API key.
 */
export class OneClickApiError extends ProviderError {
  /**
   * Creates a new 1Click API error.
   *
   * @param {string} message - The error's message.
   * @param {OneClickErrorDetails & { reason: string, cause?: unknown }} options - The error's details.
   */
  constructor (message, options) {
    super(message, { reason: options.reason, cause: options.cause })

    this.name = 'OneClickApiError'

    /**
     * The HTTP method of the failed request.
     *
     * @type {string}
     */
    this.method = undefined
    /**
     * The API path of the failed request (no query string, no host).
     *
     * @type {string}
     */
    this.path = undefined
    /**
     * The HTTP status code, if a response was received.
     *
     * @type {number | undefined}
     */
    this.status = undefined
    /**
     * The 1Click correlation id, if the response had one.
     *
     * @type {string | undefined}
     */
    this.correlationId = undefined
    /**
     * The response body, truncated to 500 characters.
     *
     * @type {string | undefined}
     */
    this.body = undefined
    /**
     * The 'message' field of the 1Click error response, if any.
     *
     * @type {string | undefined}
     */
    this.apiMessage = undefined

    assignDetails(this, options)
  }
}

/**
 * An error that represents a request the 1Click API rejected as invalid (HTTP 400 or 422), for
 * example an unsupported pair, an amount that is too low or a recipient in the wrong format.
 * Carries the HTTP status, the 1Click correlation id and a truncated response body.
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

    /**
     * The HTTP method of the failed request.
     *
     * @type {string}
     */
    this.method = undefined
    /**
     * The API path of the failed request (no query string, no host).
     *
     * @type {string}
     */
    this.path = undefined
    /**
     * The HTTP status code, if a response was received.
     *
     * @type {number | undefined}
     */
    this.status = undefined
    /**
     * The 1Click correlation id, if the response had one.
     *
     * @type {string | undefined}
     */
    this.correlationId = undefined
    /**
     * The response body, truncated to 500 characters.
     *
     * @type {string | undefined}
     */
    this.body = undefined
    /**
     * The 'message' field of the 1Click error response, if any.
     *
     * @type {string | undefined}
     */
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
 * An error that represents a quote that failed the on-device checks done before any deposit:
 * bad signature, echoed request or amounts that differ from the request, or an invalid deposit
 * address. Nothing was sent. Carries the 1Click correlation id when the quote has one.
 */
export class QuoteVerificationError extends ProviderError {
  /**
   * Creates a new quote verification error.
   *
   * @param {string} message - The error's message.
   * @param {{ reason: string, correlationId?: string, cause?: unknown }} options - The error's details.
   */
  constructor (message, options) {
    super(message, { reason: options.reason, cause: options.cause })

    this.name = 'QuoteVerificationError'

    /**
     * The 1Click correlation id of the quote, if it had one.
     *
     * @type {string | undefined}
     */
    this.correlationId = options.correlationId
  }
}

/**
 * An error that represents a quote that is past its deadline (reason 'QUOTE_EXPIRED') or older
 * than the 'maxQuoteAgeMs' limit (reason 'QUOTE_STALE'). Nothing was sent; request a new quote.
 */
export class QuoteExpiredError extends ProviderError {
  /**
   * Creates a new quote expired error.
   *
   * @param {string} message - The error's message.
   * @param {{ reason: 'QUOTE_EXPIRED' | 'QUOTE_STALE', correlationId?: string }} options - The error's details.
   */
  constructor (message, options) {
    super(message, { reason: options.reason })

    this.name = 'QuoteExpiredError'

    /**
     * The 1Click correlation id of the quote, if it had one.
     *
     * @type {string | undefined}
     */
    this.correlationId = options.correlationId
  }
}

/**
 * An error that represents a quote whose deposit address was already used for a deposit in this
 * process, by any protocol instance: each quote allows one send. Nothing was sent.
 */
export class QuoteAlreadyUsedError extends ProviderError {
  /**
   * Creates a new quote already used error.
   *
   * @param {string} message - The error's message.
   * @param {{ correlationId?: string }} [options] - The error's details.
   */
  constructor (message, options = {}) {
    super(message, { reason: 'QUOTE_ALREADY_USED' })

    this.name = 'QuoteAlreadyUsedError'

    /**
     * The 1Click correlation id of the quote, if it had one.
     *
     * @type {string | undefined}
     */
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
  /** 1Click rejected confidentiality for a FLEX_INPUT swap. */
  FLEX_INPUT_UNSUPPORTED: 'CONFIDENTIAL_FLEX_INPUT_UNSUPPORTED'
}

/**
 * An error that represents a confidential quote refused by 1Click: confidential swaps need a
 * partner API key (or a proxy / quoteProvider that adds one), or 1Click rejected confidentiality
 * for the requested swap type. The module never downgrades a confidential request to public on
 * its own; set 'confidential: false' to swap publicly. Nothing was sent. Carries the HTTP status,
 * correlation id and 1Click message of the rejection.
 */
export class ConfidentialSwapError extends ProviderError {
  /**
   * Creates a new confidential swap error.
   *
   * @param {string} message - The error's message.
   * @param {{ reason: string, cause?: unknown }} options - The error's details.
   */
  constructor (message, options) {
    super(message, { reason: options.reason, cause: options.cause })

    this.name = 'ConfidentialSwapError'

    /**
     * The HTTP method of the rejected request, if known.
     *
     * @type {string | undefined}
     */
    this.method = undefined
    /**
     * The API path of the rejected request (no query string, no host), if known.
     *
     * @type {string | undefined}
     */
    this.path = undefined
    /**
     * The HTTP status code of the rejection, if known.
     *
     * @type {number | undefined}
     */
    this.status = undefined
    /**
     * The 1Click correlation id of the rejection, if known.
     *
     * @type {string | undefined}
     */
    this.correlationId = undefined
    /**
     * The response body of the rejection, truncated to 500 characters.
     *
     * @type {string | undefined}
     */
    this.body = undefined
    /**
     * The 'message' field of the 1Click error response, if any.
     *
     * @type {string | undefined}
     */
    this.apiMessage = undefined
  }
}

/**
 * Copies the 1Click request details (status, correlation id, body) from one error onto another.
 *
 * @internal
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
 * @internal
 * @param {string} body - The response body to truncate.
 * @returns {string} The body cut to MAX_ERROR_BODY_LENGTH characters, with a '…[truncated]' marker when it was longer.
 */
export function truncateBody (body) {
  if (body.length <= MAX_ERROR_BODY_LENGTH) return body
  return body.slice(0, MAX_ERROR_BODY_LENGTH) + '…[truncated]'
}

/**
 * Returns the class names of an error: its 'name' and the constructor names along its prototype
 * chain. Classes are matched by name, so that errors from a second copy of
 * `@tetherto/wdk-wallet` (or of `@tetherto/wdk-policies`) are recognised too.
 *
 * @internal
 * @param {unknown} error - The error.
 * @returns {Set<string>} The class names, empty for a value that is not an object.
 */
export function errorClassNames (error) {
  /** @type {Set<string>} */
  const names = new Set()
  if (error === null || typeof error !== 'object') return names

  const name = /** @type {{ name?: unknown }} */ (error).name
  if (typeof name === 'string') names.add(name)

  for (let proto = Object.getPrototypeOf(error); proto !== null; proto = Object.getPrototypeOf(proto)) {
    const constructorName = proto.constructor?.name
    if (typeof constructorName === 'string' && constructorName !== '') names.add(constructorName)
  }

  return names
}

/**
 * Tells whether an error is a WDK error (a sub-class of `WdkError`).
 *
 * @internal
 * @param {unknown} error - The error to check.
 * @returns {boolean} True if the error is a WDK error.
 */
export function isWdkError (error) {
  return errorClassNames(error).has('WdkError')
}

/**
 * An error that represents a wait for a swidge to complete that the caller aborted through
 * its abort signal. The signal's reason is the 'cause'.
 */
export class WaitAbortedError extends WdkError {
  /**
   * Creates a new wait aborted error.
   *
   * @param {string} message - The error's message.
   * @param {{ cause?: unknown }} [options] - The error's options: the abort reason as 'cause'.
   */
  constructor (message, options) {
    super(message, options)

    this.name = 'WaitAbortedError'
  }
}

/**
 * Collects the messages of an error, its ethers-style details and its causes.
 *
 * @param {any} error - The error to read, along with up to two levels of causes.
 * @returns {string} The messages, joined with ' | '.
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
 * @internal
 * @param {unknown} error - The wallet error to inspect.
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
