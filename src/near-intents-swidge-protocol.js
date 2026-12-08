// Copyright 2026 Defuse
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
  AccountRequiredError,
  MaximumFeeExceededError,
  NoSuchElementError,
  ProviderError,
  ReadOnlyAccountRequiredError,
  SwidgeError,
  SwidgeErrorReason,
  SwidgeProtocol,
  ValueError,
  WdkError
} from '@tetherto/wdk-wallet/protocols'

import OneClickClient from './one-click-client.js'
import { OneClickApiError, OneClickRequestError, copyApiDetails, isPassThroughError } from './errors.js'
import { buildReferral, validateAppFees } from './referral.js'
import { DEFAULT_TOKEN_CACHE_TTL_MS, getTokenSnapshot, isNativeToken } from './token-registry.js'
import {
  detectAccountFamily,
  getChainInfo,
  getDefaultDeadlineMs,
  isSourceChainFamily,
  toOneClickChainId
} from './chains.js'

/** @typedef {import('@tetherto/wdk-wallet').IWalletAccount} IWalletAccount */
/** @typedef {import('@tetherto/wdk-wallet').IWalletAccountReadOnly} IWalletAccountReadOnly */

/** @typedef {import('@tetherto/wdk-wallet/protocols').SwidgeOptions} SwidgeOptions */
/** @typedef {import('@tetherto/wdk-wallet/protocols').SwidgeFee} SwidgeFee */
/** @typedef {import('@tetherto/wdk-wallet/protocols').SwidgeQuote} SwidgeQuote */
/** @typedef {import('@tetherto/wdk-wallet/protocols').SwidgeResult} SwidgeResult */
/** @typedef {import('@tetherto/wdk-wallet/protocols').SwidgeStatus} SwidgeStatus */
/** @typedef {import('@tetherto/wdk-wallet/protocols').SwidgeTransaction} SwidgeTransaction */
/** @typedef {import('@tetherto/wdk-wallet/protocols').SwidgeProtocolConfig} SwidgeProtocolConfig */
/** @typedef {import('@tetherto/wdk-wallet/protocols').SwidgeStatusOptions} SwidgeStatusOptions */
/** @typedef {import('@tetherto/wdk-wallet/protocols').SwidgeStatusResult} SwidgeStatusResult */
/** @typedef {import('@tetherto/wdk-wallet/protocols').SwidgeSupportedChain} SwidgeSupportedChain */
/** @typedef {import('@tetherto/wdk-wallet/protocols').SwidgeSupportedToken} SwidgeSupportedToken */
/** @typedef {import('@tetherto/wdk-wallet/protocols').SwidgeSupportedTokensOptions} SwidgeSupportedTokensOptions */

/** @typedef {import('./one-click-client.js').OneClickToken} OneClickToken */
/** @typedef {import('./token-registry.js').TokenSnapshot} TokenSnapshot */
/** @typedef {import('./referral.js').AppFee} AppFee */

/**
 * A function that fetches a 1Click quote on the integrator's backend (D3). It receives the
 * complete POST /v0/quote request body built by the module (with the referral already set) and
 * must return the 1Click quote response unchanged.
 *
 * @callback QuoteProvider
 * @param {Object} request - The 1Click quote request body.
 * @returns {Promise<Object>} The 1Click quote response.
 */

/**
 * @typedef {Object} NearIntentsSwidgeProtocolConfig
 * @property {string} [apiKey] - The 1Click partner API key, sent as 'X-API-Key'. Optional: without a key, quotes carry an extra 1Click fee. A key used in a client app can be extracted from it.
 * @property {string} [baseUrl] - The 1Click API base url, e.g. the integrator's own proxy that adds the key (default: 'https://1click.chaindefuser.com').
 * @property {typeof fetch} [fetch] - A custom fetch implementation, used for every 1Click request.
 * @property {QuoteProvider} [quoteProvider] - Fetches quotes on the integrator's backend. Takes precedence over baseUrl and apiKey for quotes; status, tokens and deposit-submit requests still go to the 1Click API.
 * @property {string} [appName] - The integrator's app name; sets the 1Click referral to '<appname>-tether-wdk' (default referral: 'tether-wdk').
 * @property {AppFee[]} [appFees] - App fees charged on top of the 1Click fee (integer bps, total at most 500 bps).
 * @property {string | number} [fromChain] - The source chain: a WDK blockchain name ('arbitrum'), a 1Click chain id ('arb') or an EVM chain id (42161). Detected from the account when omitted.
 * @property {number} [defaultSlippage] - The default slippage tolerance as a decimal (default: 0.01 for 1%).
 * @property {number} [deadlineMs] - How long a quote's deposit address stays valid, in ms (default: 30 minutes, 2 hours for BTC-family source chains).
 * @property {number} [quoteWaitingTimeMs] - How long 1Click waits for solver quotes, in ms (default: the API default).
 * @property {boolean} [confidential] - Request confidential (basic) handling of quotes (default: true).
 * @property {number} [timeoutMs] - The timeout of every 1Click request, in ms (default: 15000).
 * @property {number} [retries] - The max. number of retries of failed GET requests (default: 2). Quotes and deposit-submits are never retried.
 * @property {number} [retryDelayMs] - The base delay of the retry backoff, in ms (default: 300).
 * @property {number} [tokenCacheTtlMs] - The time to live of the cached 1Click token list, in ms (default: 10 minutes).
 * @property {number | bigint} [maxNetworkFeeBps] - Default max. network fee, in bps of the input amount (no default cap).
 * @property {number | bigint} [maxProtocolFeeBps] - Default max. protocol fee, in bps of the input amount (no default cap).
 */

/**
 * @typedef {Object} NearIntentsSwidgeExtraOptions
 * @property {string | number} [fromChain] - Overrides the configured or detected source chain.
 * @property {'FLEX_INPUT'} [swapType] - Request a FLEX_INPUT swap (exact-in amount, partial deposits accepted). Requires 'fromTokenAmount'.
 * @property {boolean} [confidential] - Overrides the 'confidential' configuration for this call.
 */

/**
 * @typedef {SwidgeOptions & NearIntentsSwidgeExtraOptions} NearIntentsSwidgeOptions
 */

/**
 * @typedef {Object} NearIntentsSwidgeQuoteExtras
 * @property {bigint} minAmountIn - The minimum input 1Click accepts (differs from fromTokenAmount for exact-out quotes).
 * @property {'EXACT_INPUT' | 'EXACT_OUTPUT' | 'FLEX_INPUT'} swapType - The 1Click swap type.
 * @property {string} [correlationId] - The 1Click correlation id, for support requests.
 */

/**
 * @typedef {SwidgeQuote & NearIntentsSwidgeQuoteExtras} NearIntentsSwidgeQuote
 */

/**
 * @typedef {Object} NearIntentsSwidgeResultExtras
 * @property {string} depositAddress - The 1Click deposit address the funds were sent to.
 * @property {string} [depositMemo] - The deposit memo, if any.
 * @property {boolean} depositSubmitted - True if the deposit hash was reported to 1Click (POST /v0/deposit/submit). False is not fatal: 1Click also detects deposits on its own.
 * @property {Error} [depositSubmitError] - The error of the deposit report, if it failed.
 * @property {string} [correlationId] - The 1Click correlation id, for support requests.
 * @property {string} [quoteSignature] - The 1Click quote signature; keep it with the quote for disputes.
 * @property {Object} quoteResponse - The full 1Click quote response.
 * @property {number} [expiry] - Unix timestamp (seconds) of the quote deadline; deposits after it are refunded.
 * @property {number} [estimatedDuration] - Estimated duration in seconds after the deposit confirms.
 */

/**
 * @typedef {SwidgeResult & NearIntentsSwidgeResultExtras} NearIntentsSwidgeResult
 */

/**
 * @typedef {Object} NearIntentsActionRequired
 * @property {'INCOMPLETE_DEPOSIT'} reason - Why action is required.
 * @property {bigint} requiredAmount - The amount the deposit address must receive.
 * @property {bigint} depositedAmount - The amount received so far.
 * @property {bigint} shortfall - The missing amount; send it to the deposit address before the deadline, or the deposit is refunded.
 * @property {number} [deadline] - Unix timestamp (seconds) of the deadline.
 * @property {string} depositAddress - The deposit address.
 * @property {string} [depositMemo] - The deposit memo, if any.
 */

/**
 * @typedef {Object} NearIntentsSwidgeStatusExtras
 * @property {string} rawStatus - The raw 1Click status.
 * @property {string} [updatedAt] - When 1Click last updated the status.
 * @property {string} [correlationId] - The 1Click correlation id.
 * @property {bigint} [refundedAmount] - The amount refunded to the refund address.
 * @property {string} [refundReason] - The 1Click refund reason.
 * @property {NearIntentsActionRequired} [actionRequired] - Set when the status is 'action-required'.
 */

/**
 * @typedef {SwidgeStatusResult & NearIntentsSwidgeStatusExtras} NearIntentsSwidgeStatusResult
 */

/**
 * @typedef {SwidgeSupportedChain & { sourceSupported: boolean }} NearIntentsSupportedChain
 */

/**
 * @typedef {SwidgeSupportedToken & { assetId: string, priceUsd?: number }} NearIntentsSupportedToken
 */

/**
 * @typedef {Object} QuoteContext
 * @property {string} sourceChain - The 1Click source chain id.
 * @property {string} destinationChain - The 1Click destination chain id.
 * @property {OneClickToken} originToken - The source token.
 * @property {OneClickToken} destinationToken - The destination token.
 * @property {bigint} amount - The requested amount.
 * @property {'EXACT_INPUT' | 'EXACT_OUTPUT' | 'FLEX_INPUT'} swapType - The swap type.
 * @property {string | undefined} address - The account address, if an account is bound.
 * @property {TokenSnapshot} snapshot - The token list snapshot.
 */

const DEFAULT_SLIPPAGE = 0.01

/** Separator between deposit address and memo in a swidge id. No supported address format contains it. */
const ID_MEMO_SEPARATOR = '#'

/** Cache scope for the global fetch (the token cache is keyed by fetch function). */
const GLOBAL_FETCH_SCOPE = {}

/**
 * @param {unknown} value - The value.
 * @returns {boolean} True if the value is an integer string.
 */
function isIntegerString (value) {
  return typeof value === 'string' && /^\d+$/.test(value)
}

/**
 * @param {string | undefined} iso - An ISO date.
 * @returns {number | undefined} The date as unix seconds.
 */
function toUnixSeconds (iso) {
  if (typeof iso !== 'string') return undefined
  const ms = Date.parse(iso)
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : undefined
}

/**
 * @param {unknown} value - An amount.
 * @param {string} name - The option name.
 * @returns {bigint} The amount.
 * @throws {ValueError} If the amount is not a positive integer.
 */
function toPositiveBigInt (value, name) {
  let amount
  if (typeof value === 'bigint') amount = value
  else if (typeof value === 'number' && Number.isSafeInteger(value)) amount = BigInt(value)
  else if (isIntegerString(value)) amount = BigInt(/** @type {string} */ (value))
  else throw new ValueError(`The '${name}' option must be an integer amount in base units (bigint or safe integer).`)

  if (amount <= 0n) throw new ValueError(`The '${name}' option must be greater than zero.`)
  return amount
}

/**
 * @param {unknown} value - A fee cap.
 * @param {string} name - The option name.
 * @returns {number | undefined} The cap in bps.
 * @throws {ValueError} If the cap is not a non-negative number.
 */
function toFeeCap (value, name) {
  if (value === undefined || value === null) return undefined
  const cap = typeof value === 'bigint' ? Number(value) : value
  if (typeof cap !== 'number' || !Number.isFinite(cap) || cap < 0) {
    throw new ValueError(`The '${name}' option must be a non-negative number of basis points.`)
  }
  return cap
}

/**
 * Encodes a deposit address and optional memo into a swidge id (A3).
 *
 * @param {string} depositAddress - The deposit address.
 * @param {string} [depositMemo] - The deposit memo.
 * @returns {string} The swidge id.
 */
export function encodeSwidgeId (depositAddress, depositMemo) {
  return depositMemo ? `${depositAddress}${ID_MEMO_SEPARATOR}${depositMemo}` : depositAddress
}

/**
 * Decodes a swidge id into deposit address and memo.
 *
 * @param {unknown} id - The swidge id.
 * @returns {{ depositAddress: string, depositMemo?: string }} The deposit address and memo.
 * @throws {ValueError} If the id is not valid.
 */
export function decodeSwidgeId (id) {
  if (typeof id !== 'string' || id.trim() === '') {
    throw new ValueError('The swidge id must be a non-empty string (the deposit address returned by swidge).')
  }

  const trimmed = id.trim()
  const index = trimmed.indexOf(ID_MEMO_SEPARATOR)
  if (index === -1) return { depositAddress: trimmed }

  const depositAddress = trimmed.slice(0, index)
  const depositMemo = trimmed.slice(index + 1)
  if (depositAddress === '' || depositMemo === '') {
    throw new ValueError(`The swidge id '${trimmed}' is not valid.`)
  }
  return { depositAddress, depositMemo }
}

/**
 * WDK swidge protocol for NEAR Intents (1Click API). Swaps and bridges between any pair of
 * assets 1Click supports: the module requests a quote, sends the quoted input to a one-time
 * deposit address with the bound account, and reports the deposit to 1Click. Settlement
 * happens off-device; follow it with {@link getSwidgeStatus}.
 *
 * Source chains: the EVM chains 1Click lists, Bitcoin, Solana, TON, Tron and Aptos.
 * Destination chains: every chain 1Click lists.
 */
export default class NearIntentsSwidgeProtocol extends SwidgeProtocol {
  /**
   * Creates a new NEAR Intents swidge protocol without binding it to a wallet account. Only
   * discovery and quotes with explicit 'fromChain', 'recipient' and 'refundAddress' work.
   *
   * @overload
   * @param {undefined} [account] - The wallet account to use to interact with the protocol.
   * @param {NearIntentsSwidgeProtocolConfig} [config] - The NEAR Intents protocol configuration.
   */

  /**
   * Creates a new read-only NEAR Intents swidge protocol (quotes, status, discovery).
   *
   * @overload
   * @param {IWalletAccountReadOnly} account - The wallet account to use to interact with the protocol.
   * @param {NearIntentsSwidgeProtocolConfig} [config] - The NEAR Intents protocol configuration.
   */

  /**
   * Creates a new NEAR Intents swidge protocol.
   *
   * @overload
   * @param {IWalletAccount} account - The wallet account to use to interact with the protocol.
   * @param {NearIntentsSwidgeProtocolConfig} [config] - The NEAR Intents protocol configuration.
   */
  constructor (account, config = {}) {
    if (config === null || typeof config !== 'object') {
      throw new ValueError('The configuration must be an object.')
    }

    // The API key never reaches this._config (K4): it lives only in the client's private field.
    const { apiKey, ...publicConfig } = config

    super(account, publicConfig)

    /**
     * The NEAR Intents protocol configuration, without the API key.
     *
     * @protected
     * @type {Omit<NearIntentsSwidgeProtocolConfig, 'apiKey'>}
     */
    this._config = publicConfig

    /**
     * The 1Click API client.
     *
     * @protected
     * @type {OneClickClient}
     */
    this._client = new OneClickClient({
      baseUrl: config.baseUrl,
      apiKey,
      fetch: config.fetch,
      timeoutMs: config.timeoutMs,
      retries: config.retries,
      retryDelayMs: config.retryDelayMs
    })

    if (config.quoteProvider !== undefined && typeof config.quoteProvider !== 'function') {
      throw new ValueError("The 'quoteProvider' option must be a function.")
    }

    /**
     * The 1Click referral tag (D4).
     *
     * @protected
     * @type {string}
     */
    this._referral = buildReferral(config.appName)

    /**
     * The validated app fees.
     *
     * @protected
     * @type {AppFee[] | undefined}
     */
    this._appFees = validateAppFees(config.appFees)

    if (config.defaultSlippage !== undefined) this._toSlippageBps(config.defaultSlippage, 'defaultSlippage')

    for (const name of ['deadlineMs', 'quoteWaitingTimeMs', 'tokenCacheTtlMs']) {
      const value = config[name]
      if (value !== undefined && (!Number.isSafeInteger(value) || value < 0 || (name === 'deadlineMs' && value === 0))) {
        throw new ValueError(`The '${name}' option must be a ${name === 'deadlineMs' ? 'positive' : 'non-negative'} integer (ms).`)
      }
    }

    if (config.confidential !== undefined && typeof config.confidential !== 'boolean') {
      throw new ValueError("The 'confidential' option must be a boolean.")
    }

    toFeeCap(config.maxNetworkFeeBps, 'maxNetworkFeeBps')
    toFeeCap(config.maxProtocolFeeBps, 'maxProtocolFeeBps')

    /**
     * The token cache scope (the fetch function in use).
     *
     * @private
     * @type {object}
     */
    this._cacheScope = config.fetch ?? GLOBAL_FETCH_SCOPE

    /**
     * The source chain detected from an EVM account's provider, cached per instance.
     *
     * @private
     * @type {string | undefined}
     */
    this._detectedChain = undefined
  }

  /**
   * Quotes the estimated costs and output of a swidge operation. Uses a dry 1Click quote: no
   * deposit address is created. The network fee is estimated with the account (if it can).
   *
   * @param {NearIntentsSwidgeOptions} options - The swidge options.
   * @returns {Promise<NearIntentsSwidgeQuote>} The quoted swidge details.
   * @throws {ReadOnlyAccountRequiredError} If no account is bound and the 'refundAddress' option is missing.
   * @throws {ValueError} If the swidge options are not valid, or 1Click rejects the request (unsupported pair, amount too low, invalid recipient).
   * @throws {InvalidTokenError} If the from or to token is not supported by 1Click on its chain.
   * @throws {ProviderError} If the 1Click API (or the quote provider) fails or returns an inconsistent quote.
   * @throws {SwidgeError} If the quoted minimum output is below the 'minAmountOut' option (reason COULD_NOT_MET_THRESHOLD).
   */
  async quoteSwidge (options) {
    const { request, context } = await this._buildQuoteRequest(options, true)
    const response = await this._requestQuote(request, context)

    const amountIn = BigInt(response.quote.amountIn)
    this._checkMinAmountOut(options, response)

    const networkFee = context.address === undefined
      ? undefined
      : await this._estimateNetworkFee(context, context.address, amountIn)

    return {
      fromTokenAmount: amountIn,
      toTokenAmount: BigInt(response.quote.amountOut),
      toTokenAmountMin: BigInt(response.quote.minAmountOut),
      fees: this._buildFees(context, response, networkFee),
      estimatedDuration: typeof response.quote.timeEstimate === 'number' ? response.quote.timeEstimate : undefined,
      expiry: toUnixSeconds(response.quote.deadline ?? request.deadline),
      minAmountIn: isIntegerString(response.quote.minAmountIn) ? BigInt(response.quote.minAmountIn) : amountIn,
      swapType: context.swapType,
      correlationId: response.correlationId
    }
  }

  /**
   * Executes a swidge operation: requests a live 1Click quote, sends exactly the quoted input
   * amount to the quote's deposit address, then reports the deposit to 1Click. Resolves when
   * the deposit is broadcast, not when the swap settles; follow it with {@link getSwidgeStatus}.
   *
   * @param {NearIntentsSwidgeOptions} options - The swidge options.
   * @param {SwidgeProtocolConfig} [config] - Optional fee caps for this call (maxNetworkFeeBps, maxProtocolFeeBps).
   * @returns {Promise<NearIntentsSwidgeResult>} The swidge execution result.
   * @throws {AccountRequiredError} If no account able to send transactions is bound.
   * @throws {DisposalError} If the account has been disposed (passed through unchanged).
   * @throws {PolicyViolationError} If a wallet policy denies the deposit (passed through unchanged).
   * @throws {ValueError} If the swidge options are not valid, the deposit needs a memo, or 1Click rejects the request.
   * @throws {InvalidTokenError} If the from or to token is not supported by 1Click on its chain.
   * @throws {ProviderError} If the 1Click API (or the quote provider) fails, or the quote is inconsistent or expired.
   * @throws {SwidgeError} If the quoted minimum output is below the 'minAmountOut' option (reason COULD_NOT_MET_THRESHOLD).
   * @throws {MaximumFeeExceededError} If the network or protocol fee exceeds the configured cap.
   */
  async swidge (options, config = {}) {
    if (!this._account || typeof this._account.sendTransaction !== 'function') {
      throw new AccountRequiredError('swidge() requires a wallet account that can send transactions (not read-only).')
    }

    const caps = {
      maxNetworkFeeBps: toFeeCap(config?.maxNetworkFeeBps, 'maxNetworkFeeBps') ?? toFeeCap(this._config.maxNetworkFeeBps, 'maxNetworkFeeBps'),
      maxProtocolFeeBps: toFeeCap(config?.maxProtocolFeeBps, 'maxProtocolFeeBps') ?? toFeeCap(this._config.maxProtocolFeeBps, 'maxProtocolFeeBps')
    }

    const { request, context } = await this._buildQuoteRequest(options, false)
    const response = await this._requestQuote(request, context)
    const quote = response.quote

    if (typeof quote.depositAddress !== 'string' || quote.depositAddress.trim() === '') {
      throw this._quoteError('the live quote has no deposit address', 'INVALID_RESPONSE', response)
    }

    const depositAddress = quote.depositAddress
    const depositMemo = typeof quote.depositMemo === 'string' && quote.depositMemo !== '' ? quote.depositMemo : undefined

    // D11 memo guard: WDK transfers cannot carry a memo, and a deposit without it can be lost.
    if (depositMemo !== undefined) {
      throw new ValueError(`1Click requires a memo for deposits on '${context.sourceChain}', which WDK transfers cannot attach. Nothing was sent.`)
    }

    const deadline = Date.parse(quote.deadline)
    if (!Number.isFinite(deadline)) {
      throw this._quoteError('the live quote has no valid deadline', 'INVALID_RESPONSE', response)
    }
    if (Date.now() >= deadline) {
      throw this._quoteError('the quote expired before the deposit could be sent', 'QUOTE_EXPIRED', response)
    }

    // M1: the deposit amount is always the quoted amountIn.
    const amountIn = BigInt(quote.amountIn)
    if (context.swapType === 'EXACT_INPUT' && amountIn !== context.amount) {
      throw this._quoteError(`the quoted input ${amountIn} differs from the requested ${context.amount}`, 'QUOTE_MISMATCH', response)
    }

    this._checkMinAmountOut(options, response)

    const networkFee = await this._estimateNetworkFee(context, depositAddress, amountIn)
    const fees = this._buildFees(context, response, networkFee)

    this._checkFeeCaps(caps, fees, context, amountIn)

    const deposit = await this._sendDeposit(context, depositAddress, amountIn)
    const hash = typeof deposit?.hash === 'string' && deposit.hash !== '' ? deposit.hash : undefined

    // S4: a failed deposit report never fails the swidge, and never loses the hash or address.
    let depositSubmitted = false
    let depositSubmitError
    if (hash === undefined) {
      depositSubmitError = new ProviderError('The wallet returned no transaction hash; the deposit could not be reported to 1Click.', { reason: 'MISSING_TX_HASH' })
    } else {
      try {
        await this._client.submitDepositTx({ txHash: hash, depositAddress })
        depositSubmitted = true
      } catch (error) {
        depositSubmitError = /** @type {Error} */ (error)
      }
    }

    if (typeof deposit?.fee === 'bigint') {
      const network = fees.find(fee => fee.type === 'network')
      if (network) {
        network.amount = deposit.fee
        network.description = 'Gas paid for the deposit transaction on the source chain.'
      }
    }

    return {
      id: encodeSwidgeId(depositAddress, depositMemo),
      hash,
      fees,
      transactions: hash === undefined ? [] : [{ hash, chain: context.sourceChain, type: 'source' }],
      fromTokenAmount: amountIn,
      toTokenAmount: BigInt(quote.amountOut),
      toTokenAmountMin: BigInt(quote.minAmountOut),
      depositAddress,
      depositMemo,
      depositSubmitted,
      depositSubmitError,
      correlationId: response.correlationId,
      quoteSignature: response.signature,
      quoteResponse: response,
      expiry: Math.floor(deadline / 1000),
      estimatedDuration: typeof quote.timeEstimate === 'number' ? quote.timeEstimate : undefined
    }
  }

  /**
   * Retrieves the current status of an in-flight swidge (A5): PENDING_DEPOSIT, KNOWN_DEPOSIT_TX
   * and PROCESSING map to 'pending' (PENDING_DEPOSIT past the deadline maps to 'expired');
   * INCOMPLETE_DEPOSIT maps to 'action-required' with the shortfall and deadline; SUCCESS to
   * 'completed'; REFUNDED to 'refunded'; FAILED to 'failed'; unknown statuses to 'pending'.
   *
   * @param {string} id - The swidge id returned by swidge (the deposit address).
   * @param {SwidgeStatusOptions} [options] - Optional source and destination chain hints, used to label transactions.
   * @returns {Promise<NearIntentsSwidgeStatusResult>} The current swidge status.
   * @throws {ValueError} If the id is not valid.
   * @throws {NoSuchElementError} If 1Click knows no swidge with the given id.
   * @throws {ProviderError} If the 1Click API fails to return the status.
   */
  async getSwidgeStatus (id, options = {}) {
    const { depositAddress, depositMemo } = decodeSwidgeId(id)

    let response
    try {
      response = await this._client.getExecutionStatus(depositAddress, depositMemo)
    } catch (error) {
      if (error instanceof OneClickApiError && error.status === 404) {
        throw copyApiDetails(new NoSuchElementError(`1Click has no swap for the deposit address '${depositAddress}'.`, { cause: error }), error)
      }
      throw error
    }

    if (typeof response?.status !== 'string') {
      throw new OneClickApiError('1Click API GET /v0/status returned a malformed response: missing status.', {
        reason: 'INVALID_RESPONSE', method: 'GET', path: '/v0/status', correlationId: response?.correlationId
      })
    }

    const rawStatus = response.status
    const quoteResponse = response.quoteResponse ?? {}
    const quote = quoteResponse.quote ?? {}
    const details = response.swapDetails ?? {}
    const deadlineMs = Date.parse(quote.deadline)
    const deadline = Number.isFinite(deadlineMs) ? Math.floor(deadlineMs / 1000) : undefined

    /** @type {SwidgeStatus} */
    let status
    switch (rawStatus) {
      case 'PENDING_DEPOSIT':
        status = Number.isFinite(deadlineMs) && Date.now() > deadlineMs ? 'expired' : 'pending'
        break
      case 'KNOWN_DEPOSIT_TX':
      case 'PROCESSING':
        status = 'pending'
        break
      case 'INCOMPLETE_DEPOSIT':
        status = 'action-required'
        break
      case 'SUCCESS':
        status = 'completed'
        break
      case 'REFUNDED':
        status = 'refunded'
        break
      case 'FAILED':
        status = 'failed'
        break
      default:
        status = 'pending'
    }

    const chains = await this._statusChains(options, quoteResponse.quoteRequest)

    /** @type {SwidgeTransaction[]} */
    const transactions = []
    for (const tx of Array.isArray(details.originChainTxHashes) ? details.originChainTxHashes : []) {
      if (typeof tx?.hash === 'string') transactions.push({ hash: tx.hash, chain: chains.from, type: 'source' })
    }
    for (const tx of Array.isArray(details.destinationChainTxHashes) ? details.destinationChainTxHashes : []) {
      if (typeof tx?.hash === 'string') transactions.push({ hash: tx.hash, chain: chains.to, type: 'destination' })
    }

    /** @type {NearIntentsSwidgeStatusResult} */
    const result = {
      status,
      transactions,
      rawStatus,
      updatedAt: response.updatedAt,
      correlationId: response.correlationId,
      refundedAmount: isIntegerString(details.refundedAmount) ? BigInt(details.refundedAmount) : undefined,
      refundReason: typeof details.refundReason === 'string' ? details.refundReason : undefined
    }

    if (status === 'action-required') {
      const swapType = quoteResponse.quoteRequest?.swapType
      const required = swapType === 'EXACT_INPUT' || !isIntegerString(quote.minAmountIn) ? quote.amountIn : quote.minAmountIn
      const requiredAmount = isIntegerString(required) ? BigInt(required) : 0n
      const depositedAmount = isIntegerString(details.depositedAmount) ? BigInt(details.depositedAmount) : 0n

      result.actionRequired = {
        reason: 'INCOMPLETE_DEPOSIT',
        requiredAmount,
        depositedAmount,
        shortfall: requiredAmount > depositedAmount ? requiredAmount - depositedAmount : 0n,
        deadline,
        depositAddress,
        depositMemo
      }
    }

    return result
  }

  /**
   * Retrieves the chains supported for swidge operations, read from the live 1Click token
   * list. Every listed chain is a valid destination; 'sourceSupported' marks the chains this
   * module can deposit from (EVM, Bitcoin, Solana, TON, Tron, Aptos).
   *
   * @returns {Promise<NearIntentsSupportedChain[]>} The supported chains.
   * @throws {ProviderError} If the 1Click API fails to return the token list.
   */
  async getSupportedChains () {
    const snapshot = await this._getSnapshot()

    return snapshot.chains.map(id => {
      const info = getChainInfo(id)
      const native = snapshot.getNative(id)

      return {
        id,
        name: info.name,
        type: info.type,
        nativeToken: info.nativeToken ?? native?.symbol ?? '',
        sourceSupported: isSourceChainFamily(id)
      }
    })
  }

  /**
   * Retrieves the tokens supported for swidge operations. With 'toChain', returns the tokens
   * that can be received on that chain; with only 'fromChain' (or 'fromToken'), the tokens
   * that can be sent from that chain; otherwise every token. 1Click routes any listed token
   * to any other, so route-scoped results are not narrowed further.
   *
   * @param {SwidgeSupportedTokensOptions} [options] - Optional filters.
   * @returns {Promise<NearIntentsSupportedToken[]>} The supported tokens. 'token' is the 1Click asset id, accepted by quoteSwidge and swidge.
   * @throws {ValueError} If a chain is unknown, or 'fromChain' is not a supported source chain.
   * @throws {InvalidTokenError} If 'fromToken' is not supported on the source chain.
   * @throws {ProviderError} If the 1Click API fails to return the token list.
   */
  async getSupportedTokens (options = {}) {
    const snapshot = await this._getSnapshot()

    let fromChain
    if (options.fromChain !== undefined) {
      fromChain = this._resolveListedChain(snapshot, options.fromChain, 'fromChain')
      if (!isSourceChainFamily(fromChain)) {
        throw new ValueError(`The chain '${fromChain}' is not supported as a source chain.`)
      }
    }

    if (options.fromToken !== undefined) {
      fromChain ??= await this._resolveSourceChain(snapshot, undefined)
      snapshot.resolve(fromChain, options.fromToken)
    }

    const chain = options.toChain !== undefined
      ? this._resolveListedChain(snapshot, options.toChain, 'toChain')
      : fromChain

    const tokens = chain === undefined ? snapshot.tokens : snapshot.tokens.filter(token => token.blockchain === chain)

    return tokens.map(token => ({
      token: token.assetId,
      chain: token.blockchain,
      symbol: token.symbol,
      decimals: token.decimals,
      address: isNativeToken(token) ? undefined : /** @type {string} */ (token.contractAddress),
      assetId: token.assetId,
      priceUsd: typeof token.price === 'number' ? token.price : undefined
    }))
  }

  /**
   * @private
   * @returns {Promise<TokenSnapshot>} The token list snapshot.
   */
  async _getSnapshot () {
    return getTokenSnapshot({
      client: this._client,
      cacheScope: this._cacheScope,
      ttlMs: this._config.tokenCacheTtlMs ?? DEFAULT_TOKEN_CACHE_TTL_MS
    })
  }

  /**
   * Maps a chain reference to a 1Click chain id listed in the token list.
   *
   * @private
   * @param {TokenSnapshot} snapshot - The token list snapshot.
   * @param {unknown} chain - The chain reference.
   * @param {string} name - The option name, for errors.
   * @returns {string} The 1Click chain id.
   * @throws {ValueError} If the chain is unknown or not listed by 1Click.
   */
  _resolveListedChain (snapshot, chain, name) {
    const id = toOneClickChainId(/** @type {any} */ (chain), snapshot.chains)
    if (id === undefined || !snapshot.hasChain(id)) {
      throw new ValueError(`The '${name}' option '${String(chain)}' is not a chain supported by 1Click.`)
    }
    return id
  }

  /**
   * Determines the source chain (A6): the 'fromChain' option, else the 'fromChain'
   * configuration, else the account's chain family (BTC, Solana, TON, Tron, Aptos accounts),
   * else the chain id of an EVM account's provider. Validated against the account family.
   *
   * @private
   * @param {TokenSnapshot} snapshot - The token list snapshot.
   * @param {unknown} fromChainOption - The per-call 'fromChain' option.
   * @returns {Promise<string>} The 1Click source chain id.
   * @throws {ValueError} If the source chain cannot be determined, is unknown, or is not a supported source chain.
   */
  async _resolveSourceChain (snapshot, fromChainOption) {
    const ref = fromChainOption ?? this._config.fromChain
    const family = this._account ? detectAccountFamily(this._account) : undefined

    let id
    if (ref !== undefined) {
      id = this._resolveListedChain(snapshot, ref, 'fromChain')
    } else if (family !== undefined && family !== 'evm') {
      id = family
    } else if (this._detectedChain !== undefined) {
      id = this._detectedChain
    } else {
      const provider = /** @type {any} */ (this._account)?._provider
      if (typeof provider?.getNetwork !== 'function') {
        throw new ValueError("Cannot determine the source chain: set the 'fromChain' option (e.g. 'arbitrum', 'bitcoin', 'solana').")
      }
      const { chainId } = await provider.getNetwork()
      id = toOneClickChainId(Number(chainId))
      if (id === undefined) {
        throw new ValueError(`The account's EVM chain id ${chainId} is not supported by 1Click; set the 'fromChain' option.`)
      }
      this._detectedChain = id
    }

    if (!snapshot.hasChain(id)) {
      throw new ValueError(`The source chain '${id}' is not currently listed by 1Click.`)
    }

    if (!isSourceChainFamily(id)) {
      throw new ValueError(`The chain '${id}' is not supported as a source chain (supported: EVM chains, Bitcoin, Solana, TON, Tron, Aptos).`)
    }

    if (family !== undefined) {
      const matches = family === 'evm' ? getChainInfo(id).type === 'evm' : family === id
      if (!matches) {
        throw new ValueError(`The source chain '${id}' does not match the account's chain family '${family}'.`)
      }
    }

    return id
  }

  /**
   * @private
   * @param {unknown} slippage - The slippage, as a decimal.
   * @param {string} name - The option name.
   * @returns {number} The slippage in basis points.
   * @throws {ValueError} If the slippage is not a number in [0, 1).
   */
  _toSlippageBps (slippage, name) {
    if (typeof slippage !== 'number' || !Number.isFinite(slippage) || slippage < 0 || slippage >= 1) {
      throw new ValueError(`The '${name}' option must be a decimal between 0 and 1 (e.g. 0.01 for 1%).`)
    }
    return Math.round(slippage * 10_000)
  }

  /**
   * Builds the POST /v0/quote request (A2).
   *
   * @private
   * @param {NearIntentsSwidgeOptions} options - The swidge options.
   * @param {boolean} dry - True for a dry quote (no deposit address).
   * @returns {Promise<{ request: Object, context: QuoteContext }>} The request and its context.
   */
  async _buildQuoteRequest (options, dry) {
    if (options === null || typeof options !== 'object') {
      throw new ValueError('The swidge options must be an object.')
    }

    const hasIn = options.fromTokenAmount !== undefined && options.fromTokenAmount !== null
    const hasOut = options.toTokenAmount !== undefined && options.toTokenAmount !== null

    if (hasIn && hasOut) {
      throw new ValueError("Set either 'fromTokenAmount' (exact-in) or 'toTokenAmount' (exact-out), not both.")
    }
    if (!hasIn && !hasOut) {
      throw new ValueError("Set 'fromTokenAmount' (exact-in) or 'toTokenAmount' (exact-out).")
    }

    /** @type {'EXACT_INPUT' | 'EXACT_OUTPUT' | 'FLEX_INPUT'} */
    let swapType = hasIn ? 'EXACT_INPUT' : 'EXACT_OUTPUT'
    if (options.swapType !== undefined) {
      if (options.swapType !== 'FLEX_INPUT') {
        throw new ValueError("The 'swapType' option only accepts 'FLEX_INPUT' (exact-in and exact-out follow from the amount option).")
      }
      if (!hasIn) throw new ValueError("A FLEX_INPUT swap needs 'fromTokenAmount'.")
      swapType = 'FLEX_INPUT'
    }

    const amount = hasIn
      ? toPositiveBigInt(options.fromTokenAmount, 'fromTokenAmount')
      : toPositiveBigInt(options.toTokenAmount, 'toTokenAmount')

    if (options.minAmountOut !== undefined && options.minAmountOut !== null) {
      toPositiveBigInt(options.minAmountOut, 'minAmountOut')
    }

    const slippageBps = this._toSlippageBps(options.slippage ?? this._config.defaultSlippage ?? DEFAULT_SLIPPAGE,
      options.slippage !== undefined ? 'slippage' : 'defaultSlippage')

    const confidential = options.confidential ?? this._config.confidential ?? true
    if (typeof confidential !== 'boolean') {
      throw new ValueError("The 'confidential' option must be a boolean.")
    }

    const snapshot = await this._getSnapshot()
    const sourceChain = await this._resolveSourceChain(snapshot, options.fromChain)
    const destinationChain = options.toChain === undefined || options.toChain === null
      ? sourceChain
      : this._resolveListedChain(snapshot, options.toChain, 'toChain')

    const originToken = snapshot.resolve(sourceChain, options.fromToken)
    const destinationToken = this._resolveDestinationToken(snapshot, options, originToken, sourceChain, destinationChain)

    if (originToken.assetId === destinationToken.assetId) {
      throw new ValueError('The source and destination token are the same asset.')
    }

    const address = this._account ? await this._account.getAddress() : undefined

    for (const name of ['recipient', 'refundAddress']) {
      const value = options[name]
      if (value !== undefined && value !== null && (typeof value !== 'string' || value.trim() === '')) {
        throw new ValueError(`The '${name}' option must be a non-empty string.`)
      }
    }

    const sameAddressFormat = getChainInfo(sourceChain).type === getChainInfo(destinationChain).type
    const recipient = options.recipient ?? (sameAddressFormat ? address : undefined)
    if (recipient === undefined) {
      throw new ValueError(address === undefined
        ? "The 'recipient' option is required when no account is bound."
        : `The 'recipient' option is required: the account's address cannot receive on '${destinationChain}'.`)
    }

    const refundTo = options.refundAddress ?? address
    if (refundTo === undefined) {
      throw new ReadOnlyAccountRequiredError("Quoting without an account requires the 'refundAddress' option.")
    }

    const deadlineMs = this._config.deadlineMs ?? getDefaultDeadlineMs(sourceChain)

    const request = {
      dry,
      swapType,
      slippageTolerance: slippageBps,
      originAsset: originToken.assetId,
      depositType: 'ORIGIN_CHAIN',
      destinationAsset: destinationToken.assetId,
      amount: amount.toString(),
      refundTo,
      refundType: 'ORIGIN_CHAIN',
      recipient,
      recipientType: 'DESTINATION_CHAIN',
      deadline: new Date(Date.now() + deadlineMs).toISOString(),
      referral: this._referral,
      confidentiality: confidential ? 'basic' : 'public'
    }

    if (this._appFees) request.appFees = this._appFees.map(fee => ({ ...fee }))
    if (this._config.quoteWaitingTimeMs !== undefined) request.quoteWaitingTimeMs = this._config.quoteWaitingTimeMs

    return {
      request,
      context: { sourceChain, destinationChain, originToken, destinationToken, amount, swapType, address, snapshot }
    }
  }

  /**
   * Resolves the destination token. When the caller names the same token for both sides on
   * different chains (as the base `bridge()` does) and that reference is not valid on the
   * destination chain, the same asset on the destination chain is used.
   *
   * @private
   * @param {TokenSnapshot} snapshot - The token list snapshot.
   * @param {NearIntentsSwidgeOptions} options - The swidge options.
   * @param {OneClickToken} originToken - The resolved source token.
   * @param {string} sourceChain - The 1Click source chain id.
   * @param {string} destinationChain - The 1Click destination chain id.
   * @returns {OneClickToken} The destination token.
   * @throws {InvalidTokenError} If the token is not supported on the destination chain.
   */
  _resolveDestinationToken (snapshot, options, originToken, sourceChain, destinationChain) {
    try {
      return snapshot.resolve(destinationChain, options.toToken)
    } catch (error) {
      const isBridge = options.toToken === options.fromToken && destinationChain !== sourceChain
      const equivalent = isBridge ? snapshot.findEquivalent(originToken, destinationChain) : undefined
      if (equivalent) return equivalent
      throw error
    }
  }

  /**
   * Requests a quote from the quote provider (if configured) or the 1Click API, and checks
   * the response shape and the echoed referral (D4).
   *
   * @private
   * @param {Object} request - The quote request.
   * @param {QuoteContext} context - The quote context.
   * @returns {Promise<any>} The quote response.
   */
  async _requestQuote (request, context) {
    let response

    if (typeof this._config.quoteProvider === 'function') {
      try {
        response = await this._config.quoteProvider(JSON.parse(JSON.stringify(request)))
      } catch (error) {
        if (error instanceof WdkError || isPassThroughError(error)) throw error
        throw new ProviderError(`The quoteProvider failed: ${/** @type {any} */ (error)?.message ?? String(error)}`, {
          reason: 'QUOTE_PROVIDER_ERROR', cause: error
        })
      }
    } else {
      try {
        response = await this._client.getQuote(request)
      } catch (error) {
        if (error instanceof OneClickRequestError) throw this._mapQuoteRejection(error, request, context)
        throw error
      }
    }

    const quote = response?.quote
    if (quote === null || typeof quote !== 'object' || response.quoteRequest === null || typeof response.quoteRequest !== 'object') {
      throw this._quoteError('the response has no quote or quoteRequest', 'INVALID_RESPONSE', response)
    }

    for (const field of ['amountIn', 'amountOut', 'minAmountOut']) {
      if (!isIntegerString(quote[field])) {
        throw this._quoteError(`quote.${field} is not an integer amount`, 'INVALID_RESPONSE', response)
      }
    }

    if (response.quoteRequest.referral !== request.referral) {
      throw this._quoteError(`the quote's referral '${response.quoteRequest.referral}' is not '${request.referral}'`, 'QUOTE_MISMATCH', response)
    }

    return response
  }

  /**
   * Builds a provider error about a quote response.
   *
   * @private
   * @param {string} problem - What is wrong.
   * @param {string} reason - The error reason.
   * @param {any} response - The quote response.
   * @returns {ProviderError} The error.
   */
  _quoteError (problem, reason, response) {
    const correlationId = typeof response?.correlationId === 'string' ? response.correlationId : undefined
    const error = new ProviderError(`Unusable 1Click quote: ${problem}.${correlationId ? ` (correlationId: ${correlationId})` : ''} Nothing was sent.`, { reason })
    error.correlationId = correlationId
    return error
  }

  /**
   * Maps a 1Click quote rejection (HTTP 400) to a clear message (E1).
   *
   * @private
   * @param {OneClickRequestError} error - The rejection.
   * @param {any} request - The quote request.
   * @param {QuoteContext} context - The quote context.
   * @returns {OneClickRequestError} The error with a clear message.
   */
  _mapQuoteRejection (error, request, context) {
    const message = error.apiMessage ?? ''
    const pair = `${context.originToken.symbol} on '${context.sourceChain}' -> ${context.destinationToken.symbol} on '${context.destinationChain}'`

    let text
    if (/refund/i.test(message)) {
      text = `1Click rejected the refund address '${request.refundTo}' for '${context.sourceChain}': ${message}`
    } else if (/recipient/i.test(message)) {
      text = `1Click rejected the recipient '${request.recipient}': it must be a valid address on '${context.destinationChain}' (${message})`
    } else if (/too low|too small|minimum|at least/i.test(message)) {
      text = `The amount is too low for ${pair}: ${message}`
    } else if (/not supported|unsupported|no route|no quote|failed to get quote|not found|not valid|invalid/i.test(message)) {
      text = `1Click cannot quote ${pair}: ${message}`
    } else {
      text = `1Click rejected the quote request for ${pair}: ${message || `HTTP ${error.status}`}`
    }

    if (error.correlationId) text += ` (correlationId: ${error.correlationId})`

    return copyApiDetails(new OneClickRequestError(text, { method: error.method, path: error.path, cause: error }), error)
  }

  /**
   * @private
   * @param {NearIntentsSwidgeOptions} options - The swidge options.
   * @param {any} response - The quote response.
   * @throws {SwidgeError} If the quoted minimum output is below 'minAmountOut'.
   */
  _checkMinAmountOut (options, response) {
    if (options.minAmountOut === undefined || options.minAmountOut === null) return

    const wanted = BigInt(options.minAmountOut)
    const quoted = BigInt(response.quote.minAmountOut)
    if (quoted < wanted) {
      throw new SwidgeError(`The quoted minimum output ${quoted} is below the 'minAmountOut' option ${wanted}.`, {
        reason: SwidgeErrorReason.COULD_NOT_MET_THRESHOLD
      })
    }
  }

  /**
   * Estimates the network fee of the deposit with the account, if it can quote transactions.
   * Errors from the account (including policy and disposal errors) pass through unchanged.
   *
   * @private
   * @param {QuoteContext} context - The quote context.
   * @param {string} to - The deposit (or placeholder) address.
   * @param {bigint} amount - The deposit amount.
   * @returns {Promise<bigint | undefined>} The fee, in the source chain's native base units.
   */
  async _estimateNetworkFee (context, to, amount) {
    const account = /** @type {any} */ (this._account)
    if (!account) return undefined

    let quote
    if (isNativeToken(context.originToken)) {
      if (typeof account.quoteSendTransaction !== 'function') return undefined
      quote = await account.quoteSendTransaction({ to, value: amount })
    } else {
      if (typeof account.quoteTransfer !== 'function') return undefined
      quote = await account.quoteTransfer({ token: context.originToken.contractAddress, recipient: to, amount })
    }

    const fee = quote?.fee
    if (typeof fee === 'bigint') return fee
    if (typeof fee === 'number' && Number.isSafeInteger(fee)) return BigInt(fee)
    return undefined
  }

  /**
   * Sends the deposit: a native send for native tokens, a token transfer otherwise. Errors
   * from the account (including policy and disposal errors) pass through unchanged.
   *
   * @private
   * @param {QuoteContext} context - The quote context.
   * @param {string} depositAddress - The deposit address.
   * @param {bigint} amount - The deposit amount (always the quoted amountIn).
   * @returns {Promise<{ hash?: string, fee?: bigint }>} The wallet's result.
   */
  async _sendDeposit (context, depositAddress, amount) {
    const account = /** @type {any} */ (this._account)

    if (isNativeToken(context.originToken)) {
      return account.sendTransaction({ to: depositAddress, value: amount })
    }

    if (typeof account.transfer !== 'function') {
      throw new AccountRequiredError('swidge() of a token requires an account that supports transfer().')
    }

    return account.transfer({ token: context.originToken.contractAddress, recipient: depositAddress, amount })
  }

  /**
   * Builds the itemised fees (A4).
   *
   * @private
   * @param {QuoteContext} context - The quote context.
   * @param {any} response - The quote response.
   * @param {bigint | undefined} networkFee - The network fee estimate.
   * @returns {SwidgeFee[]} The fees.
   */
  _buildFees (context, response, networkFee) {
    /** @type {SwidgeFee[]} */
    const fees = []

    if (networkFee !== undefined) {
      fees.push({
        type: 'network',
        amount: networkFee,
        token: context.snapshot.getNative(context.sourceChain)?.assetId ?? 'native',
        chain: context.sourceChain,
        included: false,
        description: 'Estimated gas of the deposit transaction on the source chain.'
      })
    }

    if (isIntegerString(response.quote.withdrawFee)) {
      fees.push({
        type: 'protocol',
        amount: BigInt(response.quote.withdrawFee),
        token: context.destinationToken.assetId,
        chain: context.destinationChain,
        included: true,
        description: '1Click withdrawal fee, already deducted from the output. The 1Click service fee is part of the quoted rate.'
      })
    }

    const amountIn = BigInt(response.quote.amountIn)
    for (const appFee of this._appFees ?? []) {
      fees.push({
        type: 'affiliate',
        amount: amountIn * BigInt(appFee.fee) / 10_000n,
        token: context.originToken.assetId,
        chain: context.sourceChain,
        included: true,
        description: `App fee of ${appFee.fee} bps to ${appFee.recipient}.`
      })
    }

    return fees
  }

  /**
   * Checks the optional fee caps (D15). Fees in another token than the input are converted
   * with the 1Click USD prices; if a price is missing, the cap fails closed.
   *
   * @private
   * @param {{ maxNetworkFeeBps?: number, maxProtocolFeeBps?: number }} caps - The caps.
   * @param {SwidgeFee[]} fees - The fees.
   * @param {QuoteContext} context - The quote context.
   * @param {bigint} amountIn - The input amount.
   * @throws {MaximumFeeExceededError} If a fee exceeds its cap, or cannot be checked.
   */
  _checkFeeCaps (caps, fees, context, amountIn) {
    const checks = [['network', caps.maxNetworkFeeBps, 'maxNetworkFeeBps'], ['protocol', caps.maxProtocolFeeBps, 'maxProtocolFeeBps']]

    for (const [type, cap, name] of checks) {
      if (cap === undefined) continue

      let bps = 0
      for (const fee of fees.filter(f => f.type === type)) {
        const value = this._feeBps(fee, context, amountIn)
        if (value === undefined) {
          throw new MaximumFeeExceededError(`The ${type} fee cannot be checked against '${name}': 1Click has no USD price for ${fee.token}. Nothing was sent.`, {})
        }
        bps += value
      }

      if (bps > /** @type {number} */ (cap)) {
        throw new MaximumFeeExceededError(`The ${type} fee (${bps.toFixed(2)} bps of the input) exceeds '${name}' (${cap} bps). Nothing was sent.`, {})
      }
    }
  }

  /**
   * @private
   * @param {SwidgeFee} fee - The fee.
   * @param {QuoteContext} context - The quote context.
   * @param {bigint} amountIn - The input amount.
   * @returns {number | undefined} The fee in bps of the input, or undefined if it cannot be priced.
   */
  _feeBps (fee, context, amountIn) {
    if (fee.token === context.originToken.assetId) {
      return Number(fee.amount * 100_000_000n / amountIn) / 10_000
    }

    const feeToken = context.snapshot.getByAssetId(fee.token)
    const inPrice = context.originToken.price
    const feePrice = feeToken?.price

    if (!feeToken || typeof inPrice !== 'number' || inPrice <= 0 || typeof feePrice !== 'number' || feePrice <= 0) {
      return undefined
    }

    const feeUsd = Number(fee.amount) / 10 ** feeToken.decimals * feePrice
    const inUsd = Number(amountIn) / 10 ** context.originToken.decimals * inPrice
    return feeUsd / inUsd * 10_000
  }

  /**
   * Resolves the chains to label status transactions with: the hints, else the chains of the
   * quoted assets (best effort, from the cached token list).
   *
   * @private
   * @param {SwidgeStatusOptions} options - The status options.
   * @param {any} quoteRequest - The echoed quote request.
   * @returns {Promise<{ from?: string | number, to?: string | number }>} The chains.
   */
  async _statusChains (options, quoteRequest) {
    let from = options?.fromChain
    let to = options?.toChain

    if ((from === undefined || to === undefined) && quoteRequest) {
      try {
        const snapshot = await this._getSnapshot()
        from ??= snapshot.getByAssetId(quoteRequest.originAsset)?.blockchain
        to ??= snapshot.getByAssetId(quoteRequest.destinationAsset)?.blockchain
      } catch (error) {
        // Labels are optional; a token list failure must not hide the status.
      }
    }

    return { from, to }
  }
}
