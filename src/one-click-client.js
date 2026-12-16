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

import { ProviderErrorReason } from '@tetherto/wdk-wallet'
import { ValueError } from '@tetherto/wdk-wallet/protocols'

import { OneClickApiError, OneClickRequestError, truncateBody } from './errors.js'

/** @typedef {typeof globalThis.fetch} FetchFunction */

/**
 * @typedef {Object} OneClickClientConfig
 * @property {string} [baseUrl] - The 1Click API base URL (default: 'https://1click.chaindefuser.com').
 * @property {string} [apiKey] - 1Click partner key (JWT), sent as X-API-Key. Expected for production; without it quotes are keyless, public only, and carry the keyless fee.
 * @property {FetchFunction} [fetch] - A custom fetch implementation (default: the global fetch).
 * @property {number} [timeoutMs] - The timeout of every request, in milliseconds (default: 15000).
 * @property {number} [retries] - The max. number of retries of a failed GET request (default: 2). POST requests are never retried.
 * @property {number} [retryDelayMs] - The base delay of the exponential retry backoff, in milliseconds (default: 300).
 */

/**
 * @typedef {Object} OneClickToken
 * @property {string} assetId - The 1Click asset id.
 * @property {number} decimals - The token decimals.
 * @property {string} blockchain - The 1Click chain id.
 * @property {string} symbol - The token symbol.
 * @property {number} [price] - The token price in USD.
 * @property {string} [priceUpdatedAt] - When the price was last updated.
 * @property {string | null} [contractAddress] - The token contract address; absent for native tokens.
 * @property {string} [coingeckoId] - The CoinGecko id.
 */

export const DEFAULT_BASE_URL = 'https://1click.chaindefuser.com'
export const DEFAULT_TIMEOUT_MS = 15_000
export const DEFAULT_RETRIES = 2
export const DEFAULT_RETRY_DELAY_MS = 300

const MAX_RETRY_DELAY_MS = 5_000

const INVALID_RESPONSE = 'INVALID_RESPONSE'
const NOT_FOUND = 'NOT_FOUND'
const RATE_LIMITED = 'RATE_LIMITED'

/**
 * Creates an abort signal that fires after the given time. Uses `AbortSignal.timeout` when
 * the runtime has it, and falls back to an `AbortController` with `setTimeout` otherwise
 * (S5: older runtimes and some Bare builds lack `AbortSignal.timeout`).
 *
 * @param {number} ms - The timeout, in milliseconds.
 * @returns {{ signal: AbortSignal, clear: () => void }} The signal, and a function to release its timer.
 */
export function createTimeoutSignal (ms) {
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
    return { signal: AbortSignal.timeout(ms), clear: () => {} }
  }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), ms)
  return { signal: controller.signal, clear: () => clearTimeout(timer) }
}

/**
 * @param {number} ms - The delay.
 * @returns {Promise<void>}
 */
function sleep (ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

/**
 * @param {unknown} value - The value.
 * @param {string} name - The option name.
 * @returns {number | undefined} The value as a non-negative integer, or undefined.
 */
function nonNegativeInteger (value, name) {
  if (value === undefined) return undefined
  if (!Number.isSafeInteger(value) || /** @type {number} */ (value) < 0) {
    throw new ValueError(`The '${name}' option must be a non-negative integer.`)
  }
  return /** @type {number} */ (value)
}

/**
 * Internal fetch-based client for the NEAR Intents 1Click API. Handles the base url, the
 * 'X-API-Key' header, timeouts, bounded GET retries and typed errors. No business logic.
 *
 * The API key is held in a private field: it never appears in the object's enumerable
 * properties, in `JSON.stringify` output, in logs or in error messages.
 */
export default class OneClickClient {
  /** @type {string | undefined} */
  #apiKey

  /** @type {FetchFunction} */
  #fetch

  /**
   * Creates a new 1Click client.
   *
   * @param {OneClickClientConfig} [config] - The client configuration.
   * @throws {ValueError} If the configuration is invalid.
   */
  constructor (config = {}) {
    const { baseUrl = DEFAULT_BASE_URL, apiKey, fetch: customFetch } = config

    if (apiKey !== undefined && (typeof apiKey !== 'string' || apiKey.trim() === '')) {
      throw new ValueError("The 'apiKey' option must be a non-empty string.")
    }

    if (customFetch !== undefined && typeof customFetch !== 'function') {
      throw new ValueError("The 'fetch' option must be a function.")
    }

    if (customFetch === undefined && typeof globalThis.fetch !== 'function') {
      throw new ValueError("No global 'fetch' is available in this runtime; pass the 'fetch' option.")
    }

    /**
     * The API base url, without trailing slashes.
     *
     * @type {string}
     */
    this.baseUrl = OneClickClient.normalizeBaseUrl(baseUrl)

    /**
     * The timeout of every request, in milliseconds.
     *
     * @type {number}
     */
    this.timeoutMs = nonNegativeInteger(config.timeoutMs, 'timeoutMs') ?? DEFAULT_TIMEOUT_MS

    /**
     * The max. number of retries of a failed GET request.
     *
     * @type {number}
     */
    this.retries = nonNegativeInteger(config.retries, 'retries') ?? DEFAULT_RETRIES

    /**
     * The base delay of the exponential retry backoff, in milliseconds.
     *
     * @type {number}
     */
    this.retryDelayMs = nonNegativeInteger(config.retryDelayMs, 'retryDelayMs') ?? DEFAULT_RETRY_DELAY_MS

    this.#apiKey = apiKey?.trim()
    this.#fetch = customFetch ?? ((input, init) => globalThis.fetch(input, init))
  }

  /**
   * Validates and normalises a base url.
   *
   * @param {unknown} baseUrl - The base url.
   * @returns {string} The base url without trailing slashes.
   * @throws {ValueError} If the base url is not a valid http(s) url.
   */
  static normalizeBaseUrl (baseUrl) {
    let url
    try {
      url = new URL(/** @type {string} */ (baseUrl))
    } catch {
      throw new ValueError("The 'baseUrl' option must be a valid http(s) url.")
    }

    if (url.protocol !== 'https:' && url.protocol !== 'http:') {
      throw new ValueError("The 'baseUrl' option must be a valid http(s) url.")
    }

    if (url.username || url.password) {
      throw new ValueError("The 'baseUrl' option must not contain credentials.")
    }

    return url.toString().replace(/\/+$/, '')
  }

  /**
   * True if an API key is configured.
   *
   * @type {boolean}
   */
  get hasApiKey () {
    return this.#apiKey !== undefined
  }

  /**
   * Fetches the list of supported tokens (GET /v0/tokens).
   *
   * @returns {Promise<OneClickToken[]>} The tokens.
   * @throws {OneClickApiError} If the request fails or the response is malformed.
   */
  async getTokens () {
    const tokens = await this._request('GET', '/v0/tokens')

    if (!Array.isArray(tokens)) {
      throw this._invalidResponse('GET', '/v0/tokens', 'expected an array of tokens')
    }

    return tokens
  }

  /**
   * Requests a quote (POST /v0/quote). Never retried: a live quote creates a deposit address.
   *
   * @param {Object} request - The quote request body.
   * @returns {Promise<any>} The quote response.
   * @throws {OneClickRequestError} If 1Click rejects the request as invalid.
   * @throws {OneClickApiError} If the request fails or the response is malformed.
   */
  async getQuote (request) {
    const waitMs = Number.isSafeInteger(request?.quoteWaitingTimeMs) ? request.quoteWaitingTimeMs : 0
    return this._request('POST', '/v0/quote', { body: request, timeoutMs: this.timeoutMs + waitMs })
  }

  /**
   * Gets the execution status of a swap (GET /v0/status).
   *
   * @param {string} depositAddress - The deposit address.
   * @param {string} [depositMemo] - The deposit memo, if the quote had one.
   * @returns {Promise<any>} The status response.
   * @throws {OneClickApiError} If the request fails (status 404 if the deposit address is unknown).
   */
  async getExecutionStatus (depositAddress, depositMemo) {
    const params = new URLSearchParams({ depositAddress })
    if (depositMemo) params.set('depositMemo', depositMemo)
    return this._request('GET', '/v0/status', { query: params.toString() })
  }

  /**
   * Notifies 1Click of a deposit transaction (POST /v0/deposit/submit). Never retried.
   *
   * @param {{ txHash: string, depositAddress: string, memo?: string, nearSenderAccount?: string }} request - The request body.
   * @returns {Promise<any>} The response.
   * @throws {OneClickRequestError} If 1Click rejects the request as invalid.
   * @throws {OneClickApiError} If the request fails.
   */
  async submitDepositTx (request) {
    return this._request('POST', '/v0/deposit/submit', { body: request })
  }

  /**
   * Performs a request with timeout and, for GET only, bounded retries with backoff.
   *
   * @protected
   * @param {'GET' | 'POST'} method - The HTTP method.
   * @param {string} path - The API path.
   * @param {{ body?: unknown, query?: string, timeoutMs?: number }} [options] - The request options.
   * @returns {Promise<any>} The parsed JSON body.
   */
  async _request (method, path, options = {}) {
    const maxAttempts = method === 'GET' ? this.retries + 1 : 1

    for (let attempt = 1; ; attempt++) {
      try {
        return await this._attempt(method, path, options)
      } catch (error) {
        const retryable = error instanceof OneClickApiError && error.retryable === true

        if (!retryable || attempt >= maxAttempts) {
          if (error instanceof OneClickApiError) delete error.retryable
          throw error
        }

        const backoff = this.retryDelayMs * 2 ** (attempt - 1)
        const delay = Math.min(Math.max(backoff, error.retryAfterMs ?? 0), MAX_RETRY_DELAY_MS)
        delete error.retryable
        await sleep(delay)
      }
    }
  }

  /**
   * Performs a single request attempt.
   *
   * @private
   * @param {string} method - The HTTP method.
   * @param {string} path - The API path.
   * @param {{ body?: unknown, query?: string, timeoutMs?: number }} options - The request options.
   * @returns {Promise<any>} The parsed JSON body.
   */
  async _attempt (method, path, { body, query, timeoutMs = this.timeoutMs }) {
    const url = `${this.baseUrl}${path}${query ? `?${query}` : ''}`

    /** @type {Record<string, string>} */
    const headers = { Accept: 'application/json' }
    if (this.#apiKey !== undefined) headers['X-API-Key'] = this.#apiKey

    /** @type {RequestInit} */
    const init = { method, headers }
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json'
      init.body = JSON.stringify(body)
    }

    const { signal, clear } = createTimeoutSignal(timeoutMs)
    init.signal = signal

    let status, text, retryAfter

    try {
      const aborted = new Promise((resolve, reject) => {
        if (signal.aborted) reject(signal.reason)
        signal.addEventListener('abort', () => reject(signal.reason), { once: true })
      })

      const exchange = (async () => {
        const response = await this.#fetch(url, init)
        const responseText = await response.text()
        return { response, responseText }
      })()

      // The loser of the race settles later; keep its rejection from going unhandled.
      aborted.catch(() => {})
      exchange.catch(() => {})

      const { response, responseText } = /** @type {any} */ (await Promise.race([exchange, aborted]))

      status = response.status
      text = responseText
      retryAfter = response.headers?.get?.('retry-after')
    } catch (cause) {
      if (signal.aborted) {
        const error = new OneClickApiError(`1Click API ${method} ${path} timed out after ${timeoutMs} ms.`, {
          reason: ProviderErrorReason.REQUEST_TIMEOUT, method, path, cause: this._scrubCause(cause)
        })
        error.retryable = true
        throw error
      }

      const error = new OneClickApiError(`1Click API ${method} ${path} could not be reached.`, {
        reason: ProviderErrorReason.NETWORK_ERROR, method, path, cause: this._scrubCause(cause)
      })
      error.retryable = true
      throw error
    } finally {
      clear()
    }

    const safeText = this._scrub(typeof text === 'string' ? text : '')

    if (status < 200 || status >= 300) {
      throw this._httpError(method, path, status, safeText, retryAfter)
    }

    try {
      return JSON.parse(safeText)
    } catch (cause) {
      throw this._invalidResponse(method, path, 'the body is not valid JSON', status, safeText, cause)
    }
  }

  /**
   * Builds the error for a non-2xx response.
   *
   * @private
   * @param {string} method - The HTTP method.
   * @param {string} path - The API path.
   * @param {number} status - The HTTP status.
   * @param {string} text - The (scrubbed) response body.
   * @param {string | null | undefined} retryAfter - The Retry-After header.
   * @returns {OneClickApiError | OneClickRequestError} The error.
   */
  _httpError (method, path, status, text, retryAfter) {
    let apiMessage, correlationId
    try {
      const parsed = JSON.parse(text)
      if (typeof parsed?.message === 'string') apiMessage = parsed.message
      else if (Array.isArray(parsed?.message)) apiMessage = parsed.message.join('; ')
      if (typeof parsed?.correlationId === 'string') correlationId = parsed.correlationId
    } catch { }

    const details = { method, path, status, correlationId, body: truncateBody(text), apiMessage }
    const suffix = `${apiMessage ? `: ${truncateBody(apiMessage)}` : ''}${correlationId ? ` (correlationId: ${correlationId})` : ''}`

    if (status === 400 || status === 422) {
      return new OneClickRequestError(`1Click API rejected ${method} ${path} (HTTP ${status})${suffix}`, details)
    }

    let reason
    if (status === 401) reason = ProviderErrorReason.UNAUTHORIZED
    else if (status === 403) reason = ProviderErrorReason.FORBIDDEN
    else if (status === 404) reason = NOT_FOUND
    else if (status === 408) reason = ProviderErrorReason.REQUEST_TIMEOUT
    else if (status === 429) reason = RATE_LIMITED
    else if (status >= 500) reason = ProviderErrorReason.INTERNAL_SERVER_ERROR
    else reason = INVALID_RESPONSE

    const hint = status === 401 ? ' Check the API key.' : ''
    const error = new OneClickApiError(`1Click API ${method} ${path} failed with HTTP ${status}${suffix}.${hint}`, { reason, ...details })

    if (status === 408 || status === 429 || status >= 500) {
      error.retryable = true
      const seconds = Number(retryAfter)
      if (Number.isFinite(seconds) && seconds > 0) error.retryAfterMs = seconds * 1000
    }

    return error
  }

  /**
   * @private
   * @param {string} method - The HTTP method.
   * @param {string} path - The API path.
   * @param {string} problem - What is wrong with the response.
   * @param {number} [status] - The HTTP status.
   * @param {string} [text] - The response body.
   * @param {unknown} [cause] - The cause.
   * @returns {OneClickApiError} The error.
   */
  _invalidResponse (method, path, problem, status, text, cause) {
    return new OneClickApiError(`1Click API ${method} ${path} returned a malformed response: ${problem}.`, {
      reason: INVALID_RESPONSE, method, path, status, body: text === undefined ? undefined : truncateBody(text), cause
    })
  }

  /**
   * Removes the API key from a string, in case a proxy or the API echoes it.
   *
   * @private
   * @param {string} text - The text.
   * @returns {string} The scrubbed text.
   */
  _scrub (text) {
    if (this.#apiKey === undefined || !text.includes(this.#apiKey)) return text
    return text.split(this.#apiKey).join('[redacted]')
  }

  /**
   * Keeps the cause of a transport error, unless its message contains the API key.
   *
   * @private
   * @param {unknown} cause - The cause.
   * @returns {unknown} The cause, or a scrubbed copy.
   */
  _scrubCause (cause) {
    const message = /** @type {any} */ (cause)?.message
    if (this.#apiKey !== undefined && typeof message === 'string' && message.includes(this.#apiKey)) {
      return new Error(this._scrub(message))
    }
    return cause
  }
}
