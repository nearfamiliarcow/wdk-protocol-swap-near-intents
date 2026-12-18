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
import { sha256 } from '@noble/hashes/sha2.js'
import { hex } from '@scure/base'

import { MS_PER_SECOND } from './constants.js'
import { NearIntentsErrorReason, OneClickApiError, OneClickRequestError, truncateBody } from './errors.js'
import { asRecord, parseServiceUrl, sleep, toIntegerOption } from './utils.js'

/** @typedef {import('./near-intents-swidge-protocol.js').OneClickQuoteRequest} OneClickQuoteRequest */
/** @typedef {import('./near-intents-swidge-protocol.js').OneClickQuoteResponse} OneClickQuoteResponse */
/** @typedef {import('./errors.js').OneClickApiPath} OneClickApiPath */
/** @typedef {import('./confidential-signers.js').SignedPayload} SignedPayload */
/** @typedef {import('./near-intents-swidge-protocol.js').ConfidentialSigningStandard} ConfidentialSigningStandard */

/**
 * A fetch implementation with the signature of the global `fetch`.
 *
 * @internal
 * @typedef {typeof globalThis.fetch} FetchFunction
 */

/**
 * The configuration of a 1Click API client.
 *
 * @internal
 * @typedef {Object} OneClickClientConfig
 * @property {string} [baseUrl] - The 1Click API base url (default: 'https://1click.chaindefuser.com').
 * @property {string} [apiKey] - The 1Click partner key (JWT), sent as the 'X-API-Key' header (default: none, keyless requests).
 * @property {FetchFunction} [fetch] - A custom fetch implementation (default: the global fetch).
 * @property {number} [timeoutMs] - The timeout of every request, in milliseconds (default: 15,000).
 * @property {number} [retries] - The max. number of retries of a failed GET request (default: 2).
 * @property {number} [retryDelayMs] - The base delay of the exponential retry backoff, in milliseconds (default: 300).
 */

/**
 * A token of the 1Click token list (GET /v0/tokens).
 *
 * @internal
 * @typedef {Object} OneClickToken
 * @property {string} assetId - The 1Click asset id (e.g., 'nep141:...').
 * @property {number} decimals - The number of decimals of the token's base unit.
 * @property {string} blockchain - The 1Click id of the chain the token lives on.
 * @property {string} symbol - The token's ticker symbol.
 * @property {number} [price] - The token price, in USD.
 * @property {string} [priceUpdatedAt] - When 1Click last updated the price (ISO 8601).
 * @property {string | null} [contractAddress] - The token contract address; absent, null or empty for native tokens.
 * @property {string} [coingeckoId] - The token's CoinGecko id.
 */

/**
 * A transaction listed in the swap details of a 1Click status.
 *
 * @internal
 * @typedef {Object} OneClickTransactionDetails
 * @property {string} hash - The hash of the transaction on its chain.
 * @property {string} [explorerUrl] - The block explorer url of the transaction.
 */

/**
 * The details of the executed swaps, withdrawals and refunds of a 1Click status: the fields the
 * module reads.
 *
 * @internal
 * @typedef {Object} OneClickSwapDetails
 * @property {string} [depositedAmount] - The amount the deposit address received, in base units.
 * @property {string} [refundedAmount] - The amount refunded to the refund address, in base units.
 * @property {string} [refundReason] - The 1Click refund reason.
 * @property {OneClickTransactionDetails[]} [originChainTxHashes] - The transactions on the source chain.
 * @property {OneClickTransactionDetails[]} [destinationChainTxHashes] - The transactions on the destination chain.
 */

/**
 * The status of a swap, as returned by 1Click (GET /v0/status and POST /v0/deposit/submit).
 *
 * @internal
 * @typedef {Object} OneClickStatusResponse
 * @property {string} [correlationId] - The 1Click correlation id, for support requests.
 * @property {string} status - The swap status: 'KNOWN_DEPOSIT_TX', 'PENDING_DEPOSIT', 'INCOMPLETE_DEPOSIT', 'PROCESSING', 'SUCCESS', 'REFUNDED' or 'FAILED'.
 * @property {string} [updatedAt] - When the status last changed (ISO 8601).
 * @property {OneClickQuoteResponse} [quoteResponse] - The quote response of the swap's original quote.
 * @property {OneClickSwapDetails} [swapDetails] - The details of the executed swaps, withdrawals and refunds.
 */

/**
 * The body of a deposit notification (POST /v0/deposit/submit).
 *
 * @internal
 * @typedef {Object} OneClickDepositSubmitRequest
 * @property {string} txHash - The hash of the deposit transaction.
 * @property {string} depositAddress - The deposit address of the quote.
 * @property {string} [memo] - The deposit memo, if the quote had one.
 * @property {string} [nearSenderAccount] - The sender account, for deposits on NEAR only.
 */

/**
 * The body of a NEAR Confidential Balance authentication (POST /v0/auth/authenticate).
 *
 * @internal
 * @typedef {Object} OneClickAuthenticateRequest
 * @property {SignedPayload} signedData - The authentication payload, signed by the account.
 */

/**
 * The body of an intent generation for a quote (POST /v0/generate-intent).
 *
 * @internal
 * @typedef {Object} OneClickGenerateIntentRequest
 * @property {'swap_transfer'} type - The intent type: a transfer to the quote's deposit address.
 * @property {ConfidentialSigningStandard} standard - The signing standard of the signer.
 * @property {string} signerId - The owner id of the signer.
 * @property {string} depositAddress - The deposit address of the live quote.
 */

/**
 * The unsigned intent 1Click generated (POST /v0/generate-intent), checked for shape only.
 *
 * @internal
 * @typedef {Object} OneClickGeneratedIntent
 * @property {string} standard - The signing standard 1Click formatted the payload for.
 * @property {string} payload - The payload to sign, as the exact JSON string 1Click returned.
 * @property {string} [correlationId] - The 1Click correlation id of the generation, if it had one.
 */

/**
 * The body of a signed intent submission (POST /v0/submit-intent).
 *
 * @internal
 * @typedef {Object} OneClickSubmitIntentRequest
 * @property {'swap_transfer'} type - The intent type: a transfer to the quote's deposit address.
 * @property {SignedPayload} signedData - The generated payload, signed by the account.
 */

/**
 * The outcome of a signed intent submission (POST /v0/submit-intent), checked for shape.
 *
 * @internal
 * @typedef {Object} OneClickSubmittedIntent
 * @property {string} intentHash - The hash of the submitted intent.
 * @property {string} [correlationId] - The 1Click correlation id of the submission, if it had one.
 */

/**
 * The User-Session tokens 1Click issued at a sign-in (POST /v0/auth/authenticate,
 * AuthenticateResponseDto), checked for shape.
 *
 * @internal
 * @typedef {Object} OneClickSessionTokens
 * @property {string} accessToken - The User-Session access token.
 * @property {number} expiresIn - How long the access token is valid, in seconds.
 * @property {string} refreshToken - The refresh token, which renews the access token without a signature.
 * @property {number} refreshExpiresIn - How long the refresh token is valid, in seconds.
 */

/**
 * The access token 1Click issued for a refresh token (POST /v0/auth/refresh, RefreshResponseDto),
 * checked for shape.
 *
 * @internal
 * @typedef {Object} OneClickAccessToken
 * @property {string} accessToken - The new User-Session access token.
 * @property {number} expiresIn - How long the access token is valid, in seconds.
 */

/**
 * The body of an access token renewal (POST /v0/auth/refresh, RefreshRequestDto).
 *
 * @internal
 * @typedef {Object} OneClickRefreshRequest
 * @property {string} refreshToken - The refresh token of the session.
 */

/**
 * A NEAR Confidential Balance entry (GET /v0/account/balances).
 *
 * @internal
 * @typedef {Object} OneClickBalanceEntry
 * @property {string} tokenId - The 1Click asset id of the token.
 * @property {string} available - The available amount, in base units, as a decimal string.
 * @property {string} source - The balance source: 'private'.
 */

/**
 * An abort signal that fires after a timeout, with a function that releases its timer.
 *
 * @internal
 * @typedef {Object} TimeoutSignal
 * @property {AbortSignal} signal - The signal, aborted once the timeout elapses.
 * @property {() => void} clear - Releases the timer behind the signal; a no-op when the runtime manages it.
 */

/**
 * The options of a single 1Click API request.
 *
 * @internal
 * @typedef {Object} OneClickRequestOptions
 * @property {OneClickQuoteRequest | OneClickDepositSubmitRequest | OneClickAuthenticateRequest | OneClickRefreshRequest | OneClickGenerateIntentRequest | OneClickSubmitIntentRequest} [body] - The request body, sent as JSON.
 * @property {string} [query] - The url-encoded query string, without the leading '?'.
 * @property {number} [timeoutMs] - The timeout of the request, in milliseconds (default: the client's timeout).
 * @property {string} [bearer] - A User-Session access token, sent as 'Authorization: Bearer <token>' (default: none).
 * @property {string[]} [secrets] - Values removed from every error of the request, like the API key (default: none).
 * @property {boolean} [privateResponse] - True if a successful response holds private data: an error about its body carries neither the body nor the parse error (default: false).
 * @property {AbortSignal} [signal] - The caller's abort signal: it ends the request and the retry backoff at once (default: none).
 * @property {(body: unknown) => string | undefined} [check] - Checks a parsed successful body: a returned problem makes the attempt a malformed response (INVALID_RESPONSE), retried like a transient failure for a GET (default: none).
 */

/**
 * An HTTP response with its body read as text.
 *
 * @internal
 * @typedef {Object} HttpExchange
 * @property {Response} response - The HTTP response of the request, with its status and headers.
 * @property {string} responseText - The response body, as text.
 */

/**
 * The default 1Click API base url.
 *
 * @internal
 */
export const DEFAULT_BASE_URL = 'https://1click.chaindefuser.com'

/**
 * The default timeout of every request, in milliseconds.
 *
 * @internal
 */
export const DEFAULT_TIMEOUT_MS = 15_000

/**
 * The default max. number of retries of a failed GET request.
 *
 * @internal
 */
export const DEFAULT_RETRIES = 2

/**
 * The default base delay of the exponential retry backoff, in milliseconds.
 *
 * @internal
 */
export const DEFAULT_RETRY_DELAY_MS = 300

/** The shortest access token lifetime a sign-in accepts: 1 minute, in seconds. */
const MIN_SESSION_LIFETIME_S = 60

/** The longest access token lifetime a sign-in accepts: 24 hours, in seconds. */
const MAX_SESSION_LIFETIME_S = 86_400

/** The shortest refresh token lifetime a sign-in accepts: 1 minute, in seconds. */
const MIN_REFRESH_LIFETIME_S = 60

/** The longest delay between two attempts of a GET request, in ms. */
const MAX_RETRY_DELAY_MS = 5_000

/** The errors of failed attempts that a GET request retries (timeouts, network errors, HTTP 408, 429 and 5xx, and a body its 'check' refuses). */
const RETRYABLE = new WeakSet()

/** An EVM-style address: 0x and 40 hex characters, compared without regard to case. */
const HEX_ADDRESS = /^0x[0-9a-fA-F]{40}$/

/**
 * Tells whether a deposit address a status answer names is the one asked for: the same string,
 * or the same 0x hex address in another letter case (1Click may echo the EIP-55 form).
 *
 * @param {unknown} named - The address the answer names.
 * @param {string} asked - The address asked for.
 * @returns {boolean} True if they are the same address.
 */
function sameDepositAddress (named, asked) {
  if (named === asked) return true
  return typeof named === 'string' && HEX_ADDRESS.test(named) && HEX_ADDRESS.test(asked) && named.toLowerCase() === asked.toLowerCase()
}

/**
 * Finds why a status answer belongs to another swap than the one asked for: it names another
 * deposit address in 'quoteResponse.quote.depositAddress', or, when a memo was asked for, another
 * memo in 'quoteResponse.quote.depositMemo'. A field the answer does not name is not checked.
 *
 * @param {unknown} body - The parsed status answer (untrusted).
 * @param {string} depositAddress - The deposit address asked for.
 * @param {string} [depositMemo] - The deposit memo asked for, if any.
 * @returns {string | undefined} The problem, or undefined if the answer is for the swap asked for.
 */
function foreignStatusProblem (body, depositAddress, depositMemo) {
  const quote = asRecord(asRecord(asRecord(body).quoteResponse).quote)
  if (quote.depositAddress !== undefined && !sameDepositAddress(quote.depositAddress, depositAddress)) {
    return `it is for the deposit address '${String(quote.depositAddress)}', not '${depositAddress}'`
  }
  if (depositMemo !== undefined && quote.depositMemo !== undefined && quote.depositMemo !== depositMemo) {
    return `it is for the deposit memo '${String(quote.depositMemo)}', not '${depositMemo}'`
  }
  return undefined
}

// The domain prefix keeps the fingerprint of no use outside this module.

/** The domain prefix hashed with the API key into its fingerprint. */
const FINGERPRINT_DOMAIN = 'wdk-protocol-swidge-near-intents session scope\n'

/**
 * The NEAR Confidential Balance session scope of a 1Click client: an opaque object, one per base
 * url and API key, that holds nothing.
 *
 * @internal
 * @typedef {Readonly<Record<string, never>>} SessionScope
 */

/**
 * The NEAR Confidential Balance session scopes of the process: one per base url and API key
 * fingerprint. The map keys, which hold the fingerprints, never leave this module.
 *
 * @type {Map<string, SessionScope>}
 */
const SESSION_SCOPES = new Map()

/**
 * Tells whether a value of a balances response is a well-formed balance entry: a non-empty
 * 'tokenId', an integer string 'available' and a string 'source'.
 *
 * @param {unknown} value - An element of the 'balances' list.
 * @returns {boolean} True if the entry has the expected shape.
 */
function isBalanceEntry (value) {
  const { tokenId, available, source } = asRecord(value)
  return typeof tokenId === 'string' && tokenId !== '' &&
    typeof available === 'string' && /^\d+$/.test(available) &&
    typeof source === 'string'
}

/**
 * Creates an abort signal that fires after the given time. Uses `AbortSignal.timeout` when
 * the runtime has it, and falls back to an `AbortController` with `setTimeout` otherwise.
 *
 * @internal
 * @param {number} ms - The timeout, in milliseconds.
 * @returns {TimeoutSignal} The signal, and a function to release its timer.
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
 * Links a timeout signal with the caller's abort signal: the result aborts when either does.
 * Without a caller signal, the timeout signal is returned as is.
 *
 * @internal
 * @param {TimeoutSignal} timeout - The timeout signal of the request.
 * @param {AbortSignal} [callerSignal] - The caller's abort signal, if any.
 * @returns {TimeoutSignal} The linked signal, and a function that releases the timer and the listeners.
 */
export function linkSignals (timeout, callerSignal) {
  if (callerSignal === undefined) return timeout

  const controller = new AbortController()
  const abort = () => controller.abort(callerSignal.aborted ? callerSignal.reason : timeout.signal.reason)
  if (callerSignal.aborted || timeout.signal.aborted) abort()
  callerSignal.addEventListener('abort', abort, { once: true })
  timeout.signal.addEventListener('abort', abort, { once: true })

  return {
    signal: controller.signal,
    clear: () => {
      timeout.clear()
      callerSignal.removeEventListener('abort', abort)
      timeout.signal.removeEventListener('abort', abort)
    }
  }
}

/**
 * Returns the fetch implementation requests are sent with: the custom one if given, else a
 * function that calls the global fetch at request time.
 *
 * @internal
 * @param {FetchFunction} [customFetch] - The configured fetch implementation, if any.
 * @returns {FetchFunction} The fetch implementation to send requests with.
 */
export function resolveFetch (customFetch) {
  return customFetch ?? ((input, init) => globalThis.fetch(input, init))
}

/**
 * Sends a request and reads its body as text. Settles as soon as the abort signal of `init`
 * fires, even with a fetch implementation that ignores the signal.
 *
 * @internal
 * @param {FetchFunction} fetch - The fetch implementation to send the request with.
 * @param {string} url - The url of the request.
 * @param {RequestInit} init - The request, with the abort signal that ends the wait.
 * @returns {Promise<HttpExchange>} The response and its body, as text.
 * @throws {unknown} The fetch error, or the signal's reason once it aborts.
 */
export async function fetchUntilAborted (fetch, url, init) {
  const signal = /** @type {AbortSignal} */ (init.signal)
  const aborted = new Promise((resolve, reject) => {
    if (signal.aborted) reject(signal.reason)
    signal.addEventListener('abort', () => reject(signal.reason), { once: true })
  })

  const exchange = (async () => {
    const response = await fetch(url, init)
    const responseText = await response.text()
    return { response, responseText }
  })()

  // The loser of the race settles later; keep its rejection from going unhandled.
  aborted.catch(() => {})
  exchange.catch(() => {})

  return /** @type {HttpExchange} */ (await Promise.race([exchange, aborted]))
}

/**
 * A fetch-based client for the NEAR Intents 1Click API. Handles the base url, the
 * 'X-API-Key' header, timeouts, bounded GET retries and typed errors. Requests without an API
 * key are keyless; POST requests are never retried.
 *
 * The API key never appears in the object's enumerable properties, in `JSON.stringify`
 * output or in error messages; neither do the signatures and access tokens of NEAR
 * Confidential Balance requests, which the client never stores.
 *
 * @internal
 */
export default class OneClickClient {
  /**
   * The 1Click partner key, if configured.
   *
   * @type {string | undefined}
   */
  #apiKey

  /**
   * The fetch implementation every request is sent with.
   *
   * @type {FetchFunction}
   */
  #fetch

  // The fingerprint stays in this private field and in the scope map: never logged, returned or
  // serialised.

  /**
   * The non-reversible fingerprint of the API key (sha256, hex), or '' without one.
   *
   * @type {string}
   */
  #keyFingerprint

  /**
   * Creates a new 1Click client.
   *
   * @param {OneClickClientConfig} [config] - The client configuration.
   * @throws {ValueError} If the 'apiKey' option is blank.
   * @throws {ValueError} If no 'fetch' option is given and the runtime has no global fetch.
   * @throws {ValueError} If the 'baseUrl' option is not a valid http(s) url.
   * @throws {ValueError} If the 'baseUrl' option contains credentials.
   * @throws {ValueError} If the 'timeoutMs', 'retries' or 'retryDelayMs' option is not a non-negative integer.
   */
  constructor (config = {}) {
    const { baseUrl = DEFAULT_BASE_URL, apiKey, fetch: customFetch } = config

    if (apiKey !== undefined && apiKey.trim() === '') {
      throw new ValueError("The 'apiKey' option must not be empty.")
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
    this.timeoutMs = toIntegerOption(config.timeoutMs, 'timeoutMs') ?? DEFAULT_TIMEOUT_MS

    /**
     * The max. number of retries of a failed GET request.
     *
     * @type {number}
     */
    this.retries = toIntegerOption(config.retries, 'retries') ?? DEFAULT_RETRIES

    /**
     * The base delay of the exponential retry backoff, in milliseconds.
     *
     * @type {number}
     */
    this.retryDelayMs = toIntegerOption(config.retryDelayMs, 'retryDelayMs') ?? DEFAULT_RETRY_DELAY_MS

    this.#apiKey = apiKey?.trim()
    this.#fetch = resolveFetch(customFetch)
    this.#keyFingerprint = this.#apiKey === undefined ? '' : hex.encode(sha256(new TextEncoder().encode(FINGERPRINT_DOMAIN + this.#apiKey)))
  }

  /**
   * Returns the NEAR Confidential Balance session scope of this client: the same for every client
   * with the same base url and API key, and different otherwise. A session opened through one
   * client is used only by clients of the same scope.
   *
   * @returns {SessionScope} The session scope.
   */
  sessionScope () {
    const key = `${this.baseUrl}\n${this.#keyFingerprint}`
    let scope = SESSION_SCOPES.get(key)
    if (scope === undefined) {
      scope = Object.freeze({})
      SESSION_SCOPES.set(key, scope)
    }
    return scope
  }

  /**
   * Validates and normalises a 1Click API base url.
   *
   * @param {string} baseUrl - The base url to validate.
   * @returns {string} The base url without trailing slashes.
   * @throws {ValueError} If the base url is not a valid http(s) url.
   * @throws {ValueError} If the base url contains credentials.
   */
  static normalizeBaseUrl (baseUrl) {
    return parseServiceUrl(baseUrl, 'baseUrl', false).toString().replace(/\/+$/, '')
  }

  /**
   * Fetches the list of supported tokens (GET /v0/tokens).
   *
   * @returns {Promise<OneClickToken[]>} The unfiltered token list, as 1Click returns it.
   * @throws {OneClickApiError} If the request fails with an error.
   * @throws {OneClickApiError} If the response is not an array.
   */
  async getTokens () {
    const tokens = await this._request('GET', '/v0/tokens')

    if (!Array.isArray(tokens)) {
      throw this._invalidResponse('GET', '/v0/tokens', 'expected an array of tokens')
    }

    return /** @type {OneClickToken[]} */ (tokens)
  }

  /**
   * Requests a quote (POST /v0/quote). Never retried. The timeout is extended by the
   * request's 'quoteWaitingTimeMs'. A NEAR Confidential Balance access token, if given, is sent
   * as 'Authorization: Bearer <token>' and never appears in errors.
   *
   * @param {OneClickQuoteRequest} request - The body to send to POST /v0/quote.
   * @param {string} [accessToken] - The User-Session access token to send with the quote (default: none).
   * @returns {Promise<OneClickQuoteResponse>} The quote response, as 1Click returns it (not verified).
   * @throws {OneClickRequestError} If 1Click rejects the request as invalid (HTTP 400 or 422).
   * @throws {OneClickApiError} If the request fails with an error.
   */
  async getQuote (request, accessToken) {
    const waitMs = request.quoteWaitingTimeMs ?? 0
    return /** @type {Promise<OneClickQuoteResponse>} */ (this._request('POST', '/v0/quote', {
      body: request,
      timeoutMs: this.timeoutMs + waitMs,
      bearer: accessToken,
      secrets: accessToken === undefined ? [] : [accessToken]
    }))
  }

  /**
   * Gets the execution status of a swap (GET /v0/status). A NEAR Confidential Balance access
   * token, if given, is sent as 'Authorization: Bearer <token>' next to the API key and never
   * appears in errors: 1Click answers the status of a confidential quote only with the owner's
   * session (observed live, mainnet, 2026-12-17; not in the OpenAPI).
   *
   * @param {string} depositAddress - The deposit address of the swap's quote.
   * @param {string} [depositMemo] - The deposit memo, if the quote had one.
   * @param {string} [accessToken] - The owner's User-Session access token, for a shield or spend (default: none).
   * @param {AbortSignal} [signal] - The caller's abort signal, which ends the request and its retries (default: none).
   * @returns {Promise<OneClickStatusResponse>} The status response, as 1Click returns it (checked only to be for the deposit address and memo asked for).
   * @throws {OneClickApiError} If 1Click knows no swap for the deposit address (HTTP 404).
   * @throws {OneClickApiError} If the request fails with an error (HTTP 401 for a refused access token).
   * @throws {OneClickApiError} If every answer names another deposit address, or another deposit memo than the one asked for (reason INVALID_RESPONSE, after the GET retries).
   */
  async getExecutionStatus (depositAddress, depositMemo, accessToken, signal) {
    const params = new URLSearchParams({ depositAddress })
    if (depositMemo) params.set('depositMemo', depositMemo)
    // An answer for another swap is never mapped: it could report someone else's swap as final.
    return /** @type {Promise<OneClickStatusResponse>} */ (this._request('GET', '/v0/status', {
      query: params.toString(),
      bearer: accessToken,
      secrets: accessToken === undefined ? [] : [accessToken],
      signal,
      check: (body) => foreignStatusProblem(body, depositAddress, depositMemo || undefined)
    }))
  }

  /**
   * Notifies 1Click of a deposit transaction (POST /v0/deposit/submit). Never retried.
   *
   * @param {OneClickDepositSubmitRequest} request - The deposit transaction and the deposit address it was sent to.
   * @returns {Promise<OneClickStatusResponse>} The swap's status after the notification, as 1Click returns it (not verified).
   * @throws {OneClickRequestError} If 1Click rejects the request as invalid (HTTP 400 or 422).
   * @throws {OneClickApiError} If the request fails with an error.
   */
  async submitDepositTx (request) {
    return /** @type {Promise<OneClickStatusResponse>} */ (this._request('POST', '/v0/deposit/submit', { body: request }))
  }

  /**
   * Opens a NEAR Confidential Balance session with a signed authentication payload (POST
   * /v0/auth/authenticate). Never retried. The signature and the issued tokens never appear in
   * errors. The response must have every field of AuthenticateResponseDto (fail closed).
   *
   * @param {SignedPayload} signedData - The authentication payload, signed by the account.
   * @returns {Promise<OneClickSessionTokens>} The access token, the refresh token and their lifetimes.
   * @throws {OneClickRequestError} If 1Click rejects the request as invalid (HTTP 400 or 422).
   * @throws {OneClickApiError} If the request fails with an error.
   * @throws {OneClickApiError} If the response has no access token.
   * @throws {OneClickApiError} If the response has no lifetime ('expiresIn'), one that is not a number, or one outside 60 to 86400 seconds.
   * @throws {OneClickApiError} If the response has no refresh token, or no finite refresh lifetime ('refreshExpiresIn') of at least 60 seconds.
   */
  async authenticate (signedData) {
    const path = '/v0/auth/authenticate'
    const response = asRecord(await this._request('POST', path, {
      body: { signedData },
      secrets: [signedData.signature],
      privateResponse: true
    }))

    const { accessToken, expiresIn } = this._checkAccessToken(response, path)
    const { refreshToken, refreshExpiresIn } = response
    if (typeof refreshToken !== 'string' || refreshToken === '' || typeof refreshExpiresIn !== 'number' ||
      !(refreshExpiresIn >= MIN_REFRESH_LIFETIME_S && Number.isFinite(refreshExpiresIn))) {
      throw this._invalidResponse('POST', path, `expected a refresh token and a finite refreshExpiresIn of at least ${MIN_REFRESH_LIFETIME_S} seconds`)
    }

    return { accessToken, expiresIn, refreshToken, refreshExpiresIn }
  }

  /**
   * Renews the access token of a NEAR Confidential Balance session with its refresh token (POST
   * /v0/auth/refresh); nothing is signed. Retried once on a 5xx, a timeout or a network error,
   * never on a 4xx (HTTP 401: the refresh token is invalid or expired). The refresh token and the
   * new access token never appear in errors. The response must have every field of
   * RefreshResponseDto (fail closed).
   *
   * @param {string} refreshToken - The refresh token of the session.
   * @returns {Promise<OneClickAccessToken>} The new access token and its lifetime.
   * @throws {OneClickRequestError} If 1Click rejects the request as invalid (HTTP 400 or 422).
   * @throws {OneClickApiError} If the request fails with an error (HTTP 401 for an invalid or expired refresh token).
   * @throws {OneClickApiError} If the response has no access token, or no lifetime from 60 to 86400 seconds.
   */
  async refreshSession (refreshToken) {
    const path = '/v0/auth/refresh'
    /** @type {OneClickRequestOptions} */
    const options = { body: { refreshToken }, secrets: [refreshToken], privateResponse: true }

    let response
    try {
      response = await this._request('POST', path, options)
    } catch (error) {
      // One retry on a 5xx, a timeout or a network error (no status): a refresh signs nothing and
      // opens no deposit address. HTTP 408 and 429 are 4xx: never retried.
      const transient = error instanceof OneClickApiError && RETRYABLE.has(error) && (error.status === undefined || error.status >= 500)
      if (!transient) throw error
      await sleep(this.retryDelayMs)
      response = await this._request('POST', path, options)
    }

    return this._checkAccessToken(asRecord(response), path)
  }

  /**
   * Checks the access token and lifetime of a sign-in or refresh response. A lifetime outside 1
   * minute to 24 hours (including Infinity, which JSON writes as 1e400) fails: the token would
   * otherwise stay in memory for as long as the server says.
   *
   * @private
   * @param {Record<string, unknown>} response - The response body.
   * @param {OneClickApiPath} path - The API path of the request, for the error.
   * @returns {OneClickAccessToken} The access token and its lifetime.
   * @throws {OneClickApiError} If the access token or its lifetime is missing or malformed (reason INVALID_RESPONSE).
   */
  _checkAccessToken (response, path) {
    const { accessToken, expiresIn } = response
    if (typeof accessToken !== 'string' || accessToken === '' || typeof expiresIn !== 'number' ||
      !(expiresIn >= MIN_SESSION_LIFETIME_S && expiresIn <= MAX_SESSION_LIFETIME_S)) {
      throw this._invalidResponse('POST', path, `expected an access token and an expiresIn from ${MIN_SESSION_LIFETIME_S} to ${MAX_SESSION_LIFETIME_S} seconds`)
    }
    return { accessToken, expiresIn }
  }

  /**
   * Fetches the NEAR Confidential Balance of a session (GET /v0/account/balances), with the
   * access token sent as 'Authorization: Bearer <token>'. Retried like every GET request. The
   * access token never appears in errors.
   *
   * @param {string} accessToken - The User-Session access token.
   * @param {AbortSignal} [signal] - The caller's abort signal, which ends the request and its retries (default: none).
   * @returns {Promise<OneClickBalanceEntry[]>} The balance entries, as 1Click returns them, checked for shape.
   * @throws {OneClickApiError} If the request fails with an error (HTTP 401 for an invalid or expired token).
   * @throws {OneClickApiError} If the response is not a list of balance entries.
   */
  async getAccountBalances (accessToken, signal) {
    const path = '/v0/account/balances'
    const response = asRecord(await this._request('GET', path, {
      bearer: accessToken,
      secrets: [accessToken],
      privateResponse: true,
      signal
    }))

    const balances = response.balances
    if (!Array.isArray(balances) || !balances.every(isBalanceEntry)) {
      throw this._invalidResponse('GET', path, 'expected a list of balance entries')
    }

    return /** @type {OneClickBalanceEntry[]} */ (balances)
  }

  /**
   * Asks 1Click for the unsigned intent of a live quote (POST /v0/generate-intent): for a NEAR
   * Confidential Balance spend, a transfer to the quote's deposit address. Never retried. The
   * payload is returned as the exact string 1Click sent; it is not verified here.
   *
   * @param {OneClickGenerateIntentRequest} request - The signer, its standard and the deposit address of the quote.
   * @returns {Promise<OneClickGeneratedIntent>} The standard and payload string of the intent, and the correlation id.
   * @throws {OneClickRequestError} If 1Click rejects the request as invalid (HTTP 400 or 422).
   * @throws {OneClickApiError} If the request fails with an error.
   * @throws {OneClickApiError} If the response has no intent with a string standard and payload.
   */
  async generateIntent (request) {
    const path = '/v0/generate-intent'
    const response = asRecord(await this._request('POST', path, { body: request }))
    const { standard, payload } = asRecord(response.intent)

    if (typeof standard !== 'string' || typeof payload !== 'string') {
      throw this._invalidResponse('POST', path, 'expected an intent with a string standard and payload')
    }

    return { standard, payload, correlationId: typeof response.correlationId === 'string' ? response.correlationId : undefined }
  }

  /**
   * Submits a signed intent (POST /v0/submit-intent). Never retried. The signature never appears
   * in errors.
   *
   * @param {SignedPayload} signedData - The generated payload, signed by the account.
   * @returns {Promise<OneClickSubmittedIntent>} The intent hash and the correlation id.
   * @throws {OneClickRequestError} If 1Click rejects the request as invalid (HTTP 400 or 422).
   * @throws {OneClickApiError} If the request fails with an error.
   * @throws {OneClickApiError} If the response has no intent hash.
   */
  async submitIntent (signedData) {
    const path = '/v0/submit-intent'
    const response = asRecord(await this._request('POST', path, {
      body: { type: 'swap_transfer', signedData },
      secrets: [signedData.signature]
    }))

    const { intentHash, correlationId } = response
    if (typeof intentHash !== 'string' || intentHash === '') {
      throw this._invalidResponse('POST', path, 'expected an intent hash')
    }

    return { intentHash, correlationId: typeof correlationId === 'string' ? correlationId : undefined }
  }

  /**
   * Performs a request with timeout and, for GET only, bounded retries with backoff.
   *
   * @private
   * @param {'GET' | 'POST'} method - The HTTP method of the request; only GET requests are retried.
   * @param {OneClickApiPath} path - The API path (e.g., '/v0/quote').
   * @param {OneClickRequestOptions} [options] - The body, query, timeout, access token and secrets of the request.
   * @returns {Promise<unknown>} The parsed JSON body of the response.
   */
  async _request (method, path, options = {}) {
    const maxAttempts = method === 'GET' ? this.retries + 1 : 1

    for (let attempt = 1; ; attempt++) {
      try {
        return await this._attempt(method, path, options)
      } catch (error) {
        if (!(error instanceof OneClickApiError) || !RETRYABLE.has(error) || attempt >= maxAttempts) throw error

        const backoff = this.retryDelayMs * 2 ** (attempt - 1)
        const delay = Math.min(Math.max(backoff, error.retryAfterMs ?? 0), MAX_RETRY_DELAY_MS)
        // The caller's abort ends the backoff: the last error stands.
        if (await sleep(delay, options.signal)) throw error
      }
    }
  }

  /**
   * Performs a single request attempt.
   *
   * @private
   * @param {'GET' | 'POST'} method - The HTTP method of the request.
   * @param {OneClickApiPath} path - The API path (e.g., '/v0/quote').
   * @param {OneClickRequestOptions} options - The body, query, timeout, access token and secrets of the request.
   * @returns {Promise<unknown>} The parsed JSON body of the response.
   * @throws {OneClickApiError} If the request fails with an error.
   * @throws {OneClickRequestError} If 1Click rejects the request as invalid (HTTP 400 or 422).
   */
  async _attempt (method, path, { body, query, timeoutMs = this.timeoutMs, bearer, secrets = [], privateResponse = false, signal: callerSignal, check }) {
    const url = `${this.baseUrl}${path}${query ? `?${query}` : ''}`

    /** @type {Record<string, string>} */
    const headers = { Accept: 'application/json' }
    if (this.#apiKey !== undefined) headers['X-API-Key'] = this.#apiKey
    if (bearer !== undefined) headers.Authorization = `Bearer ${bearer}`

    /** @type {RequestInit} */
    const init = { method, headers }
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json'
      init.body = JSON.stringify(body)
    }

    const { signal, clear } = linkSignals(createTimeoutSignal(timeoutMs), callerSignal)
    init.signal = signal

    let status, text, retryAfter

    try {
      const { response, responseText } = await fetchUntilAborted(this.#fetch, url, init)

      status = response.status
      text = responseText
      retryAfter = response.headers.get('retry-after')
    } catch (cause) {
      if (callerSignal?.aborted) {
        // Not retried: the caller stopped waiting.
        throw new OneClickApiError(`1Click API ${method} ${path} was aborted by the caller.`, {
          reason: ProviderErrorReason.NETWORK_ERROR, method, path, cause: this._scrubCause(cause, secrets)
        })
      }

      if (signal.aborted) {
        const error = new OneClickApiError(`1Click API ${method} ${path} timed out after ${timeoutMs} ms.`, {
          reason: ProviderErrorReason.REQUEST_TIMEOUT, method, path, cause: this._scrubCause(cause, secrets)
        })
        RETRYABLE.add(error)
        throw error
      }

      const error = new OneClickApiError(`1Click API ${method} ${path} could not be reached.`, {
        reason: ProviderErrorReason.NETWORK_ERROR, method, path, cause: this._scrubCause(cause, secrets)
      })
      RETRYABLE.add(error)
      throw error
    } finally {
      clear()
    }

    const safeText = this._scrub(text, secrets)

    if (status < 200 || status >= 300) {
      throw this._httpError(method, path, status, safeText, retryAfter)
    }

    let parsed
    try {
      parsed = JSON.parse(safeText)
    } catch (cause) {
      // A private body (session tokens, balances) stays off the error, and so does the parse
      // error, whose message may quote the body.
      if (privateResponse) throw this._invalidResponse(method, path, 'the body is not valid JSON', status)
      throw this._invalidResponse(method, path, 'the body is not valid JSON', status, safeText, cause)
    }

    const problem = check?.(parsed)
    if (problem !== undefined) {
      const error = this._invalidResponse(method, path, problem, status)
      RETRYABLE.add(error)
      throw error
    }
    return parsed
  }

  /**
   * Builds the error for a non-2xx response.
   *
   * @private
   * @param {'GET' | 'POST'} method - The HTTP method of the failed request, set on the error.
   * @param {OneClickApiPath} path - The API path of the failed request, set on the error.
   * @param {number} status - The HTTP status of the response.
   * @param {string} text - The response body, with the API key removed.
   * @param {string | null} [retryAfter] - The value of the 'Retry-After' header, if any.
   * @returns {OneClickApiError | OneClickRequestError} A request error for HTTP 400 and 422, else an API error with the reason for the status.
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
    else if (status === 404) reason = NearIntentsErrorReason.NOT_FOUND
    else if (status === 408) reason = ProviderErrorReason.REQUEST_TIMEOUT
    else if (status === 429) reason = NearIntentsErrorReason.RATE_LIMITED
    else if (status >= 500) reason = ProviderErrorReason.INTERNAL_SERVER_ERROR
    else reason = NearIntentsErrorReason.INVALID_RESPONSE

    const hint = status === 401 ? ' Check the API key.' : ''
    const error = new OneClickApiError(`1Click API ${method} ${path} failed with HTTP ${status}${suffix}.${hint}`, { reason, ...details })

    if (status === 408 || status === 429 || status >= 500) {
      RETRYABLE.add(error)
      const seconds = Number(retryAfter)
      if (Number.isFinite(seconds) && seconds > 0) error.retryAfterMs = seconds * MS_PER_SECOND
    }

    return error
  }

  /**
   * Builds the error for a malformed response.
   *
   * @private
   * @param {'GET' | 'POST'} method - The HTTP method of the request, set on the error.
   * @param {OneClickApiPath} path - The API path of the request, set on the error.
   * @param {string} problem - What is wrong with the response.
   * @param {number} [status] - The HTTP status of the response.
   * @param {string} [text] - The response body, truncated onto the error.
   * @param {unknown} [cause] - The error raised while parsing the response, if any.
   * @returns {OneClickApiError} An API error with reason 'INVALID_RESPONSE'.
   */
  _invalidResponse (method, path, problem, status, text, cause) {
    return new OneClickApiError(`1Click API ${method} ${path} returned a malformed response: ${problem}.`, {
      reason: NearIntentsErrorReason.INVALID_RESPONSE, method, path, status, body: text === undefined ? undefined : truncateBody(text), cause
    })
  }

  /**
   * Removes the API key and the secrets of a request from a string, in case a proxy or the API
   * echoes them.
   *
   * @private
   * @param {string} text - The text to scrub.
   * @param {string[]} [secrets] - The secrets of the request: a signature or an access token (default: none).
   * @returns {string} The text, with every occurrence of the API key and of each secret replaced by '[redacted]'.
   */
  _scrub (text, secrets = []) {
    let result = text
    for (const secret of [this.#apiKey, ...secrets]) {
      if (secret && result.includes(secret)) result = result.split(secret).join('[redacted]')
    }
    return result
  }

  /**
   * Keeps the cause of a transport error, unless its message contains the API key or a secret of
   * the request.
   *
   * @private
   * @param {unknown} cause - The error raised by the transport.
   * @param {string[]} secrets - The secrets of the request: a signature or an access token.
   * @returns {unknown} The cause, or a new error with the API key and the secrets removed from its message.
   */
  _scrubCause (cause, secrets) {
    const message = /** @type {Error | undefined} */ (cause)?.message
    if (typeof message === 'string' && this._scrub(message, secrets) !== message) {
      return new Error(this._scrub(message, secrets))
    }
    return cause
  }
}
