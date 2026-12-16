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
  AccountRequiredError,
  InvalidTokenError,
  MaximumFeeExceededError,
  NoSuchElementError,
  ProviderError,
  ReadOnlyAccountRequiredError,
  SwidgeError,
  SwidgeErrorReason,
  SwidgeProtocol,
  ValueError
} from '@tetherto/wdk-wallet/protocols'

import { DisposalError, ProviderErrorReason, TimeoutError } from '@tetherto/wdk-wallet'

import OneClickClient from './one-click-client.js'
import {
  ConfidentialSwapError,
  ConfidentialSwapErrorReason,
  OneClickApiError,
  OneClickRequestError,
  QuoteAlreadyUsedError,
  QuoteExpiredError,
  QuoteVerificationError,
  QuoteVerificationErrorReason,
  WaitAbortedError,
  balanceErrorReason,
  copyApiDetails,
  errorClassNames
} from './errors.js'
import {
  MAX_KEYLESS_APP_FEE_BPS,
  MAX_TOTAL_FEE_BPS,
  buildReferral,
  validateAppFees
} from './referral.js'
import { DEFAULT_QUOTE_SIGNING_PUBLIC_KEY, isValidPublicKey, verifyQuoteSignature } from './quote-signature.js'
import { isValidAddress, sameAddress } from './addresses.js'
import { isDepositUsed, markDepositUsed } from './deposit-registry.js'
import { getAccountFeeProfile, sameToken } from './account-types.js'
import { DEFAULT_TOKEN_CACHE_TTL_MS, getTokenSnapshot, isNativeToken } from './token-registry.js'
import {
  detectAccountFamily,
  getChainInfo,
  getDefaultDeadlineMs,
  isSourceChainFamily,
  toOneClickChainId
} from './chains.js'

/** The 1Click asset id of native Bitcoin (quotes with Bitcoin on either side do not verify). */
const BTC_ASSET_ID = 'nep141:btc.omft.near'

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
/** @typedef {import('./account-types.js').AccountFeeProfile} AccountFeeProfile */

/**
 * A function that fetches a 1Click quote on the integrator's backend. It receives the
 * complete POST /v0/quote request body built by the module (with the referral already set) and
 * must return the 1Click quote response unchanged.
 *
 * @callback QuoteProvider
 * @param {Object} request - The 1Click quote request body.
 * @returns {Promise<Object>} The 1Click quote response.
 */

/**
 * The configuration of the NEAR Intents swidge protocol.
 *
 * @typedef {Object} NearIntentsSwidgeProtocolConfig
 * @property {string} [apiKey] - 1Click partner key (JWT), sent as X-API-Key. Expected for production; without it quotes are keyless and public only. A key used in a client app can be extracted from it: prefer 'baseUrl' or 'quoteProvider' there.
 * @property {string} [baseUrl] - The 1Click API base url, e.g. the integrator's own proxy that adds the key (default: 'https://1click.chaindefuser.com').
 * @property {typeof fetch} [fetch] - A custom fetch implementation, used for every 1Click request.
 * @property {QuoteProvider} [quoteProvider] - Fetches quotes on the integrator's backend. Takes precedence over baseUrl and apiKey for quotes; status, tokens and deposit-submit requests still go to the 1Click API.
 * @property {string} [appName] - The integrator's app name; sets the 1Click referral to '<appname>-tether-wdk' (default referral: 'tether-wdk').
 * @property {AppFee[]} [appFees] - App fees (integer bps). Total at most 475 bps keyless (a custom 'fetch' alone is keyless) and 500 bps with an authenticated path ('apiKey', 'baseUrl', 'quoteProvider').
 * @property {string | number} [fromChain] - The source chain: a WDK blockchain name ('arbitrum'), a 1Click chain id ('arb') or an EVM chain id (42161). Detected from the account when omitted.
 * @property {number} [defaultSlippage] - The default slippage tolerance as a decimal (default: 0.01 for 1%).
 * @property {number} [deadlineMs] - How long a quote's deposit address stays valid, in ms (default: 30 minutes, 2 hours for BTC-family source chains).
 * @property {number} [quoteWaitingTimeMs] - How long 1Click waits for solver quotes, in ms (default: the API default).
 * @property {boolean} [confidential] - Request confidential ('basic') handling of swaps. Default: true when an authenticated path is configured ('apiKey', 'baseUrl' or 'quoteProvider'; a custom 'fetch' alone does not count), false in keyless mode (1Click requires authentication for confidential quotes). Confidentiality covers the swap settlement, not the origin deposit or the destination payout, which stay public.
 * @property {'EXACT_INPUT' | 'FLEX_INPUT'} [swapType] - The swap type of exact-in swaps (default: 'EXACT_INPUT'). 'FLEX_INPUT' accepts any deposit from 'minAmountIn' (the amount minus slippage) up. Exact-out swaps ('toTokenAmount') are always 'EXACT_OUTPUT'.
 * @property {number} [timeoutMs] - The timeout of every 1Click request, in ms (default: 15000).
 * @property {number} [retries] - The max. number of retries of failed GET requests (default: 2). Quotes and deposit-submits are never retried.
 * @property {number} [retryDelayMs] - The base delay of the retry backoff, in ms (default: 300).
 * @property {number} [tokenCacheTtlMs] - The time to live of the cached 1Click token list, in ms (default: 10 minutes).
 * @property {number | bigint} [maxNetworkFeeBps] - Default max. network fee, in bps of the input amount (no default cap).
 * @property {number | bigint} [maxProtocolFeeBps] - Default max. protocol fee, in bps of the input amount (no default cap).
 * @property {string} [quoteSigningPublicKey] - The 1Click quote signing public key ('ed25519:<base58>'), to follow a key rotation without a release (default: the key built into the 1Click SDK).
 * @property {number} [maxQuoteAgeMs] - The max. age of a quote when its deposit is sent, in ms (default: 120000). Older quotes are refused with QuoteExpiredError.
 * @property {number} [maxAmountFeeMultiplier] - Native max sends keep this multiple of the network fee estimate for gas (default: 1.5, min. 1, max. 100).
 * @see https://docs.near-intents.org/integration/distribution-channels/1click-api/authentication
 */

/**
 * The 1Click swap type: 'EXACT_INPUT' (exact input amount), 'EXACT_OUTPUT' (exact output
 * amount) or 'FLEX_INPUT' (any deposit from 'minAmountIn' up is swapped).
 *
 * @typedef {'EXACT_INPUT' | 'EXACT_OUTPUT' | 'FLEX_INPUT'} NearIntentsSwapType
 */

/**
 * The NEAR Intents specific swidge options, added to the base swidge options.
 *
 * @typedef {Object} NearIntentsSwidgeExtraOptions
 * @property {string | number} [fromChain] - Overrides the configured or detected source chain.
 * @property {NearIntentsSwapType} [swapType] - 'FLEX_INPUT' requests a flexible-input swap (needs 'fromTokenAmount'; deposits from 'minAmountIn' up are swapped, smaller ones refunded). 'EXACT_INPUT' / 'EXACT_OUTPUT' may be passed if they match the amount option (they override a 'FLEX_INPUT' configuration). 'ANY_INPUT' is not supported.
 * @property {boolean} [confidential] - Overrides the 'confidential' configuration (and its default) for this call.
 * @property {boolean} [useMaxAmount] - Spend the max. amount of 'fromToken' (see getMaxSwidgeAmount) instead of 'fromTokenAmount'. On swidge, if the balance or gas no longer covers the quote, the module requotes once with the new max. and reports it ('requoted').
 */

/**
 * The options of {@link NearIntentsSwidgeProtocol#getMaxSwidgeAmount}.
 *
 * @typedef {Object} MaxSwidgeAmountOptions
 * @property {string} fromToken - The source token ('native', a contract address or a 1Click asset id).
 * @property {string | number} [fromChain] - The source chain (default: the configured 'fromChain', else the chain detected from the account).
 * @property {number} [feeMultiplier] - Overrides the 'maxAmountFeeMultiplier' configuration for this call (a number between 1 and 100).
 */

/**
 * The options of {@link NearIntentsSwidgeProtocol#waitForCompletion}.
 *
 * @typedef {Object} WaitForCompletionOptions
 * @property {number} [intervalMs] - The polling interval, in ms (default: 5000).
 * @property {number} [timeoutMs] - Give up after this time, in ms (default: 3600000). Throws TimeoutError.
 * @property {AbortSignal} [signal] - Aborts the wait; the signal's reason is thrown.
 * @property {number} [notFoundGraceMs] - How long a 404 (deposit not yet seen by 1Click) counts as pending, in ms (default: 120000).
 * @property {boolean} [returnOnActionRequired] - Return on 'action-required' instead of waiting for the deadline (default: true).
 * @property {(status: NearIntentsSwidgeStatusResult) => void} [onStatus] - Called with every polled status.
 * @property {SwidgeStatusOptions} [statusOptions] - Source and destination chain hints passed to every getSwidgeStatus call, used to label the status transactions.
 */

/**
 * The options of a NEAR Intents swidge: the base swidge options plus the NEAR Intents specific ones.
 *
 * @typedef {SwidgeOptions & NearIntentsSwidgeExtraOptions} NearIntentsSwidgeOptions
 */

/**
 * The NEAR Intents specific fields of a swidge quote.
 *
 * @typedef {Object} NearIntentsSwidgeQuoteExtras
 * @property {bigint} minAmountIn - The minimum input 1Click accepts (differs from fromTokenAmount for exact-out quotes).
 * @property {NearIntentsSwapType} swapType - The 1Click swap type the quote was made with.
 * @property {boolean} confidential - True if the swap is confidential ('basic'); false if public.
 * @property {'basic' | 'public'} confidentiality - The 1Click confidentiality mode of the quote.
 * @property {NetworkFeeMode} networkFeeMode - How the account pays the deposit's network fee.
 * @property {AppFee[]} appFeesEchoed - The app fees as 1Click returned them in the quote (empty if none).
 * @property {NetworkFeeEstimate} networkFeeEstimate - Whether 'fees' includes the network fee of the deposit. A quote never needs a balance: when the account cannot estimate the deposit (e.g. an unfunded wallet whose transfer simulation fails), the quote is still returned without the network fee.
 * @property {string} [correlationId] - The 1Click correlation id, for support requests.
 * @see https://docs.near-intents.org/integration/distribution-channels/1click-api/fee-config
 */

/**
 * The outcome of the network fee estimate of a quote.
 * - available true: 'fees' has a 'network' entry.
 * - available false: no 'network' entry. 'reason' says why: 'INSUFFICIENT_BALANCE' (the wallet
 *   could not simulate the deposit for lack of balance), 'ESTIMATE_FAILED' (any other estimate
 *   error, e.g. a revert without data or an RPC failure; see 'cause'), 'UNSUPPORTED' (no account
 *   is bound, or the account cannot quote transfers or returned no fee).
 *
 * @typedef {Object} NetworkFeeEstimate
 * @property {boolean} available - True if the network fee was estimated.
 * @property {'INSUFFICIENT_BALANCE' | 'ESTIMATE_FAILED' | 'UNSUPPORTED'} [reason] - Why no estimate is available.
 * @property {Error} [cause] - The wallet error of a failed estimate.
 */

/**
 * How the account pays the deposit's network fee: 'native' (the chain's gas token),
 * 'token' (gasless accounts that pay in a token, e.g. an ERC-4337 paymaster token, a Tron
 * gas-free or TON gasless relay fee), or 'sponsored' (a sponsor pays, nothing is deducted).
 *
 * @typedef {'native' | 'token' | 'sponsored'} NetworkFeeMode
 */

/**
 * A NEAR Intents swidge quote: the base swidge quote plus the NEAR Intents specific fields.
 *
 * @typedef {SwidgeQuote & NearIntentsSwidgeQuoteExtras} NearIntentsSwidgeQuote
 */

/**
 * The NEAR Intents specific fields of a swidge result.
 *
 * @typedef {Object} NearIntentsSwidgeResultExtras
 * @property {string} depositAddress - The 1Click deposit address the funds were sent to.
 * @property {string} [depositMemo] - The deposit memo, if any.
 * @property {NearIntentsSwapType} swapType - The 1Click swap type the quote was made with.
 * @property {bigint} minAmountIn - The minimum input 1Click accepts; a smaller deposit is refunded.
 * @property {boolean} confidential - True if the swap is confidential ('basic'); false if public.
 * @property {'basic' | 'public'} confidentiality - The 1Click confidentiality mode of the quote.
 * @property {NetworkFeeMode} networkFeeMode - How the account paid the deposit's network fee.
 * @property {AppFee[]} appFeesEchoed - The app fees as 1Click returned them in the quote (empty if none).
 * @property {'transaction' | 'user-operation' | 'gasfree-transfer'} hashType - What 'hash' identifies: an on-chain transaction, an ERC-4337 UserOperation, or a Tron gas-free relay transfer. Only on-chain hashes are reported to 1Click and listed in 'transactions'.
 * @property {boolean} depositSubmitted - True if the deposit hash was reported to 1Click (POST /v0/deposit/submit). False is not fatal: 1Click also detects deposits on its own.
 * @property {Error} [depositSubmitError] - The error of the deposit report, if it failed.
 * @property {string} [correlationId] - The 1Click correlation id, for support requests.
 * @property {string} [quoteSignature] - The 1Click quote signature; keep it with the quote for disputes.
 * @property {Object} quoteResponse - The full 1Click quote response.
 * @property {number} [expiry] - Unix timestamp (seconds) of the quote deadline; deposits after it are refunded.
 * @property {number} [estimatedDuration] - Estimated duration in seconds after the deposit confirms.
 * @property {boolean} requoted - True if a max send was requoted because the balance or gas no longer covered the first quote. 'fromTokenAmount' and 'quoteResponse' are those of the new quote.
 * @property {bigint} [initialFromTokenAmount] - The input amount of the first quote, when requoted.
 */

/**
 * A NEAR Intents swidge result: the base swidge result plus the NEAR Intents specific fields.
 *
 * @typedef {SwidgeResult & NearIntentsSwidgeResultExtras} NearIntentsSwidgeResult
 */

/**
 * The action a swidge in the 'action-required' status needs: the deposit is incomplete.
 *
 * @typedef {Object} NearIntentsActionRequired
 * @property {'INCOMPLETE_DEPOSIT'} reason - Why action is required: the deposit address received less than the quoted input.
 * @property {bigint} requiredAmount - The amount the deposit address must receive.
 * @property {bigint} depositedAmount - The amount received so far.
 * @property {bigint} shortfall - The missing amount; send it to the deposit address before the deadline, or the deposit is refunded.
 * @property {number} [deadline] - Unix timestamp (seconds) of the deadline.
 * @property {string} depositAddress - The 1Click deposit address the shortfall must be sent to.
 * @property {string} [depositMemo] - The deposit memo to attach to the shortfall transfer, if any.
 */

/**
 * The NEAR Intents specific fields of a swidge status.
 *
 * @typedef {Object} NearIntentsSwidgeStatusExtras
 * @property {string} rawStatus - The status as 1Click reported it (e.g. 'PENDING_DEPOSIT', 'SUCCESS'), before mapping to the WDK status.
 * @property {boolean} [derived] - True when 'status' was derived by this module rather than reported by 1Click. Only 'expired' is derived: 1Click has no expired status; the module reports 'expired' when 1Click still says PENDING_DEPOSIT ('rawStatus') after the quote deadline.
 * @property {string} [updatedAt] - When 1Click last updated the status.
 * @property {string} [correlationId] - The 1Click correlation id.
 * @property {NearIntentsSwapType} [swapType] - The 1Click swap type, if 1Click returned the quote.
 * @property {bigint} [minAmountIn] - The minimum input of the quote; for FLEX_INPUT, smaller deposits are refunded.
 * @property {bigint} [depositedAmount] - The amount 1Click received at the deposit address, if reported.
 * @property {bigint} [refundedAmount] - The amount refunded to the refund address.
 * @property {string} [refundReason] - The 1Click refund reason. For a FLEX_INPUT refund of a deposit below 'minAmountIn' without a 1Click reason: 'DEPOSIT_BELOW_MIN_AMOUNT_IN'.
 * @property {NearIntentsActionRequired} [actionRequired] - Set when the status is 'action-required'.
 */

/**
 * A NEAR Intents swidge status: the base swidge status plus the NEAR Intents specific fields.
 *
 * @typedef {SwidgeStatusResult & NearIntentsSwidgeStatusExtras} NearIntentsSwidgeStatusResult
 */

/**
 * A chain listed by 1Click. 'sourceSupported' is true if this module can deposit from it.
 *
 * @typedef {SwidgeSupportedChain & { sourceSupported: boolean }} NearIntentsSupportedChain
 */

/**
 * A token listed by 1Click, with its 1Click asset id ('assetId') and, when 1Click has one, its
 * USD price ('priceUsd').
 *
 * @typedef {SwidgeSupportedToken & { assetId: string, priceUsd?: number }} NearIntentsSupportedToken
 */

/**
 * The resolved chains, tokens and settings of a quote request.
 *
 * @typedef {Object} QuoteContext
 * @property {string} sourceChain - The 1Click source chain id.
 * @property {string} destinationChain - The 1Click destination chain id.
 * @property {OneClickToken} originToken - The 1Click token sent from the source chain.
 * @property {OneClickToken} destinationToken - The 1Click token received on the destination chain.
 * @property {bigint} amount - The requested amount, in base units: the input for exact-in and flex-input swaps, the output for exact-out swaps.
 * @property {NearIntentsSwapType} swapType - The 1Click swap type of the request.
 * @property {boolean} confidential - True if the quote requests confidentiality 'basic'.
 * @property {string | undefined} address - The account address, if an account is bound.
 * @property {TokenSnapshot} snapshot - The 1Click token list snapshot the tokens were resolved from.
 */

const DEFAULT_SLIPPAGE = 0.01

/**
 * Default max. age of a quote when its deposit is sent: 2 minutes.
 *
 * @internal
 */
export const DEFAULT_MAX_QUOTE_AGE_MS = 120_000

/**
 * Default gas reserve of native max sends, as a multiple of the fee estimate.
 *
 * @internal
 */
export const DEFAULT_MAX_AMOUNT_FEE_MULTIPLIER = 1.5

const DEFAULT_WAIT_INTERVAL_MS = 5_000
const DEFAULT_WAIT_TIMEOUT_MS = 60 * 60 * 1000
const DEFAULT_NOT_FOUND_GRACE_MS = 120_000

/** Statuses after which a swidge cannot change any more. */
// getSwidgeStatus never returns the base type's 'cancelled', 'refund-pending' or 'partial'.
const FINAL_STATUSES = new Set(['completed', 'refunded', 'failed', 'expired'])

/** Transient 1Click failures that waitForCompletion polls through. */
const TRANSIENT_REASONS = new Set([
  ProviderErrorReason.NETWORK_ERROR,
  ProviderErrorReason.REQUEST_TIMEOUT,
  ProviderErrorReason.INTERNAL_SERVER_ERROR,
  'RATE_LIMITED'
])

/** Max. length of a deposit memo sent as a TON text comment. */
const MAX_TON_COMMENT_LENGTH = 120

/** Base64 prefixes of serialized TON cells (BoC magics); a memo starting so would be sent as a cell. */
const TON_BOC_PREFIXES = ['te6c', 'aP9l', 'rMOn']

/** The errors the base `SwidgeProtocol.quoteSwidge` declares: the contract of quoteSwidge and getMaxSwidgeAmount. */
const QUOTE_CONTRACT = ['ReadOnlyAccountRequiredError', 'ValueError', 'InvalidTokenError', 'ProviderRequiredError', 'ProviderError', 'SwidgeError']

/** The errors the base `SwidgeProtocol.swidge` declares. */
const SWIDGE_CONTRACT = ['AccountRequiredError', 'DisposalError', 'ValueError', 'InvalidTokenError', 'ProviderRequiredError', 'ProviderError', 'SwidgeError', 'MaximumFeeExceededError']

/** The errors both quoteSwidge and swidge declare: the contract of a quote request. */
const QUOTE_REQUEST_CONTRACT = QUOTE_CONTRACT.filter(name => SWIDGE_CONTRACT.includes(name))

/** Separator between deposit address and memo in a swidge id. No supported address format contains it. */
const ID_MEMO_SEPARATOR = '#'

/** Cache scope for the global fetch (the token cache is keyed by fetch function). */
const GLOBAL_FETCH_SCOPE = {}

/**
 * Tells whether a value is a string of decimal digits.
 *
 * @param {unknown} value - The value to check.
 * @returns {boolean} True if the value is an integer string.
 */
function isIntegerString (value) {
  return typeof value === 'string' && /^\d+$/.test(value)
}

/**
 * Converts an ISO date to a unix timestamp in seconds.
 *
 * @param {string | undefined} iso - An ISO date.
 * @returns {number | undefined} The date as unix seconds, or undefined if it is missing or not a valid date.
 */
function toUnixSeconds (iso) {
  if (typeof iso !== 'string') return undefined
  const ms = Date.parse(iso)
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : undefined
}

/**
 * Validates an amount option and converts it to a bigint.
 *
 * @param {unknown} value - An amount in base units (bigint, safe integer or integer string).
 * @param {string} name - The option name, for errors.
 * @returns {bigint} The amount, as a bigint.
 * @throws {ValueError} If the amount is not an integer.
 * @throws {ValueError} If the amount is not greater than zero.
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
 * Validates a fee cap option and converts it to a number.
 *
 * @param {unknown} value - A fee cap in bps (number or bigint), or undefined or null for no cap.
 * @param {string} name - The option name, for errors.
 * @returns {number | undefined} The cap in bps, or undefined if no cap is set.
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
 * Validates a fee multiplier option.
 *
 * @param {unknown} value - A fee multiplier.
 * @param {string} name - The option name, for errors.
 * @returns {number} The multiplier, unchanged.
 * @throws {ValueError} If the multiplier is not a number between 1 and 100.
 */
function toFeeMultiplier (value, name) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 1 || value > 100) {
    throw new ValueError(`The '${name}' option must be a number between 1 and 100.`)
  }
  return value
}

/**
 * Multiplies a fee by a decimal factor, rounding up.
 *
 * @param {bigint} fee - The fee, in base units.
 * @param {number} multiplier - The decimal factor (six decimal places are kept).
 * @returns {bigint} The product, rounded up.
 */
function scaleFee (fee, multiplier) {
  const scale = 1_000_000n
  return (fee * BigInt(Math.round(multiplier * 1_000_000)) + scale - 1n) / scale
}

/**
 * Sleeps, waking up early when the signal aborts.
 *
 * @param {number} ms - The delay, in ms.
 * @param {AbortSignal} [signal] - The abort signal.
 * @returns {Promise<boolean>} True if the signal aborted the sleep, false after the full delay.
 */
function sleep (ms, signal) {
  return new Promise(resolve => {
    if (signal?.aborted) return resolve(true)
    const onAbort = () => {
      clearTimeout(timer)
      resolve(true)
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve(false)
    }, ms)
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

/**
 * Encodes a deposit address and optional memo into a swidge id.
 *
 * @internal
 * @param {string} depositAddress - The 1Click deposit address.
 * @param {string} [depositMemo] - The deposit memo, if the quote has one.
 * @returns {string} The swidge id: the deposit address, or '<address>#<memo>' with a memo.
 */
export function encodeSwidgeId (depositAddress, depositMemo) {
  return depositMemo ? `${depositAddress}${ID_MEMO_SEPARATOR}${depositMemo}` : depositAddress
}

/**
 * Decodes a swidge id into deposit address and memo.
 *
 * @internal
 * @param {unknown} id - The swidge id: the deposit address, or '<address>#<memo>'.
 * @returns {{ depositAddress: string, depositMemo?: string }} The deposit address and, if the id has one, the memo.
 * @throws {ValueError} If the id is not a non-empty string.
 * @throws {ValueError} If the id has a memo separator with an empty address or memo.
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
     * The 1Click referral tag sent with every quote ('tether-wdk' or '<appname>-tether-wdk').
     *
     * @protected
     * @type {string}
     */
    this._referral = buildReferral(config.appName)

    /**
     * True if the integrator configured an authenticated path to 1Click (an API key, a proxy
     * base url or a quote provider). A custom fetch alone is not one. Sets the confidentiality
     * default, the app fee limit and the app fee echo rule.
     *
     * @private
     * @type {boolean}
     */
    this._authenticated = (typeof apiKey === 'string' && apiKey !== '') ||
      config.baseUrl !== undefined || config.quoteProvider !== undefined

    /**
     * The validated app fees: at most 475 bps in total in pure keyless mode (1Click adds 25 bps,
     * 500 bps total cap), at most 500 bps on an authenticated path. Undefined if none are configured.
     *
     * @protected
     * @type {AppFee[] | undefined}
     */
    this._appFees = validateAppFees(config.appFees, { authenticated: this._authenticated })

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

    if (config.swapType !== undefined && config.swapType !== 'EXACT_INPUT' && config.swapType !== 'FLEX_INPUT') {
      throw new ValueError(config.swapType === 'ANY_INPUT'
        ? "The 'ANY_INPUT' swap type is not supported."
        : "The 'swapType' configuration only accepts 'EXACT_INPUT' or 'FLEX_INPUT'.")
    }

    toFeeCap(config.maxNetworkFeeBps, 'maxNetworkFeeBps')
    toFeeCap(config.maxProtocolFeeBps, 'maxProtocolFeeBps')

    if (config.quoteSigningPublicKey !== undefined && !isValidPublicKey(config.quoteSigningPublicKey)) {
      throw new ValueError("The 'quoteSigningPublicKey' option must be an ed25519 public key ('ed25519:<base58>').")
    }

    if (config.maxQuoteAgeMs !== undefined && (!Number.isSafeInteger(config.maxQuoteAgeMs) || config.maxQuoteAgeMs <= 0)) {
      throw new ValueError("The 'maxQuoteAgeMs' option must be a positive integer (ms).")
    }

    if (config.maxAmountFeeMultiplier !== undefined) toFeeMultiplier(config.maxAmountFeeMultiplier, 'maxAmountFeeMultiplier')

    /**
     * The 1Click quote signing public key ('ed25519:<base58>') quotes are verified against.
     *
     * @protected
     * @type {string}
     */
    this._quoteSigningPublicKey = config.quoteSigningPublicKey ?? DEFAULT_QUOTE_SIGNING_PUBLIC_KEY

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
   * Quotes the estimated costs and output of a swidge operation. Returns a non-binding quote; the
   * actual execution is performed by {@link swidge}.
   *
   * Uses a dry 1Click quote: no deposit address is created. The quote's signature and echoed
   * request are verified. The network fee is estimated with the account (if it can). A quote
   * does not need a balance: if the estimate fails (e.g. the wallet cannot simulate a transfer it
   * cannot pay), the quote is returned without the network fee and 'networkFeeEstimate' says why.
   *
   * @param {NearIntentsSwidgeOptions} options - The swidge options.
   * @returns {Promise<NearIntentsSwidgeQuote>} The quoted swidge details.
   * @throws {ReadOnlyAccountRequiredError} If no account is bound and the 'refundAddress' option is missing.
   * @throws {ReadOnlyAccountRequiredError} If 'useMaxAmount' is set and no account is bound.
   * @throws {ReadOnlyAccountRequiredError} If 'useMaxAmount' is set and the account cannot read balances or estimate fees.
   * @throws {ValueError} If the swidge options are not valid (including recipient and refund address formats).
   * @throws {OneClickRequestError} If 1Click rejects the request (unsupported pair, amount too low, invalid recipient).
   * @throws {InvalidTokenError} If the from or to token is not supported by 1Click on its chain.
   * @throws {QuoteVerificationError} If the quote's signature is invalid or the quote does not match the request.
   * @throws {ProviderError} If the 1Click API (or the quote provider) fails.
   * @throws {ProviderError} If 'useMaxAmount' is set and the wallet fails to read the balance (reason BALANCE_READ_FAILED) or to estimate the gas reserve (NETWORK_FEE_ESTIMATE_FAILED); the wallet's error is the 'cause'.
   * @throws {SwidgeError} If the swidge fails with an error: the quoted minimum output is below 'minAmountOut' (reason COULD_NOT_MET_THRESHOLD), the max. amount is zero or the balance does not cover the gas reserve (INSUFFICIENT_BALANCE, INSUFFICIENT_TOKEN_BALANCE), a wallet policy denies the fee estimate (POLICY_VIOLATION), the account has been disposed (ACCOUNT_DISPOSED), or the wallet fails to estimate the gas reserve with a transaction or transfer error (NETWORK_FEE_ESTIMATE_FAILED). The wallet's error is the 'cause'.
   */
  async quoteSwidge (options) {
    const resolved = await this._resolveAmountOptions(options)
    const { request, context } = await this._buildQuoteRequest(resolved, true)
    const response = await this._requestQuote(request, context)

    const amountIn = BigInt(response.quote.amountIn)
    this._checkMinAmountOut(resolved, response)

    /** @type {bigint | undefined} */
    let networkFee
    /** @type {NetworkFeeEstimate} */
    let networkFeeEstimate = { available: false, reason: 'UNSUPPORTED' }
    if (context.address !== undefined) {
      try {
        networkFee = await this._estimateNetworkFee(context, context.address, amountIn)
        if (networkFee !== undefined) networkFeeEstimate = { available: true }
      } catch (error) {
        const names = errorClassNames(error)
        if (names.has('PolicyViolationError') || names.has('DisposalError')) {
          throw this._walletError(error, {
            contract: QUOTE_CONTRACT,
            reason: 'NETWORK_FEE_ESTIMATE_FAILED',
            native: isNativeToken(context.originToken),
            action: `estimate the network fee of the ${context.originToken.symbol} deposit`
          })
        }
        networkFeeEstimate = {
          available: false,
          reason: balanceErrorReason(error, isNativeToken(context.originToken)) ? 'INSUFFICIENT_BALANCE' : 'ESTIMATE_FAILED',
          cause: /** @type {Error} */ (error)
        }
      }
    }

    return {
      fromTokenAmount: amountIn,
      toTokenAmount: BigInt(response.quote.amountOut),
      toTokenAmountMin: BigInt(response.quote.minAmountOut),
      fees: this._buildFees(context, response, networkFee),
      estimatedDuration: typeof response.quote.timeEstimate === 'number' ? response.quote.timeEstimate : undefined,
      expiry: toUnixSeconds(response.quote.deadline ?? request.deadline),
      minAmountIn: isIntegerString(response.quote.minAmountIn) ? BigInt(response.quote.minAmountIn) : amountIn,
      swapType: context.swapType,
      confidential: context.confidential,
      confidentiality: request.confidentiality,
      networkFeeMode: getAccountFeeProfile(this._account).feeMode,
      appFeesEchoed: this._echoedAppFees(response),
      networkFeeEstimate,
      correlationId: response.correlationId
    }
  }

  /**
   * Executes a swidge operation.
   *
   * Requests a live 1Click quote, verifies it (signature, echoed request, amounts, deposit
   * address, age), checks the balance covers the quoted input and the gas, sends exactly the
   * quoted input amount to the quote's deposit address, then reports the deposit to 1Click.
   * Resolves when the deposit is broadcast, not when the swap settles; follow it with
   * {@link getSwidgeStatus} or {@link waitForCompletion}.
   *
   * @param {NearIntentsSwidgeOptions} options - The swidge options.
   * @param {SwidgeProtocolConfig} [config] - Optional fee caps for this call (maxNetworkFeeBps, maxProtocolFeeBps).
   * @returns {Promise<NearIntentsSwidgeResult>} The swidge execution result.
   * @throws {AccountRequiredError} If no account able to send transactions is bound.
   * @throws {DisposalError} If the account has been disposed: checked before any quote when the account exposes 'disposed', otherwise the wallet's error is passed through unchanged.
   * @throws {ValueError} If the swidge options are not valid.
   * @throws {ValueError} If the deposit needs a memo the account cannot attach.
   * @throws {OneClickRequestError} If 1Click rejects the request (unsupported pair, amount too low, invalid recipient).
   * @throws {InvalidTokenError} If the from or to token is not supported by 1Click on its chain.
   * @throws {QuoteVerificationError} If the quote's signature is invalid, the quote does not match the request, or the deposit address is not valid.
   * @throws {QuoteExpiredError} If the quote is past its deadline or older than 'maxQuoteAgeMs'; request a new quote.
   * @throws {QuoteAlreadyUsedError} If this instance already sent a deposit to the quote's deposit address.
   * @throws {ProviderError} If the 1Click API (or the quote provider) fails.
   * @throws {SwidgeError} If the swidge fails with an error: the quoted minimum output is below 'minAmountOut' (COULD_NOT_MET_THRESHOLD), the token balance does not cover the input (INSUFFICIENT_TOKEN_BALANCE), the native balance does not cover the input and gas (INSUFFICIENT_BALANCE), a wallet policy denies a wallet call (POLICY_VIOLATION), or the wallet fails a fee estimate or the deposit send with a transaction or transfer error (NETWORK_FEE_ESTIMATE_FAILED, DEPOSIT_SEND_FAILED). The balance is checked before the live quote, so an account that cannot pay gets no deposit address; the check is skipped if the account cannot read balances. The wallet's error is the 'cause'; after the deposit send, 'id' and 'depositAddress' are set.
   * @throws {ProviderError} If the wallet fails to read a balance (reason BALANCE_READ_FAILED), to estimate the deposit's network fee (NETWORK_FEE_ESTIMATE_FAILED) or to send the deposit (DEPOSIT_SEND_FAILED) with an error that is not a WDK error; the original error is the 'cause'. WDK errors of the wallet that the base swidge contract declares pass through unchanged.
   * @throws {MaximumFeeExceededError} Only when a fee cap is set ('maxNetworkFeeBps' or 'maxProtocolFeeBps', per call or in the configuration): if the capped fee exceeds it.
   * @throws {MaximumFeeExceededError} Only when a fee cap is set: if a capped fee in another token than the input cannot be priced (1Click has no USD price for it).
   */
  async swidge (options, config = {}) {
    if (!this._account || typeof this._account.sendTransaction !== 'function') {
      throw new AccountRequiredError('swidge() requires a wallet account that can send transactions (not read-only).')
    }

    // A disposed account can still read its address and balances, but cannot sign: refuse
    // before a live quote creates a deposit address.
    if (/** @type {any} */ (this._account).disposed === true) {
      throw new DisposalError('The account has been disposed. Nothing was sent.')
    }

    const caps = {
      maxNetworkFeeBps: toFeeCap(config?.maxNetworkFeeBps, 'maxNetworkFeeBps') ?? toFeeCap(this._config.maxNetworkFeeBps, 'maxNetworkFeeBps'),
      maxProtocolFeeBps: toFeeCap(config?.maxProtocolFeeBps, 'maxProtocolFeeBps') ?? toFeeCap(this._config.maxProtocolFeeBps, 'maxProtocolFeeBps')
    }

    const resolved = await this._resolveAmountOptions(options)
    const useMax = options.useMaxAmount === true

    let prepared = await this._prepareDeposit(resolved, caps)
    let initialFromTokenAmount

    if (prepared.shortfall !== undefined) {
      if (!useMax) throw prepared.shortfall

      // M4: a max send whose balance or gas moved since the max was computed is requoted once,
      // with the max recomputed from the fresh balance and the fee estimate of the real deposit.
      initialFromTokenAmount = prepared.amountIn
      const max = await this._computeMaxAmount(prepared.context, prepared.networkFee)
      if (max <= 0n || max >= prepared.amountIn) throw prepared.shortfall

      prepared = await this._prepareDeposit({ ...resolved, fromTokenAmount: max }, caps)
      if (prepared.shortfall !== undefined) throw prepared.shortfall
    }

    const { context, response, depositAddress, depositMemo, amountIn, fees, receivedAt } = prepared
    const quote = response.quote

    // M5: checked again right before sending; balance and fee checks take time.
    this._checkQuoteFreshness(response, receivedAt)

    // M6: one quote, one send, across every protocol instance of the process. Checked and
    // recorded synchronously, right before the send.
    const depositId = encodeSwidgeId(depositAddress, depositMemo)
    if (!markDepositUsed(depositId, Date.parse(quote.deadline))) throw this._alreadyUsedError(depositAddress, response)

    const profile = getAccountFeeProfile(this._account)
    let deposit
    try {
      deposit = await this._sendDeposit(context, response, depositAddress, depositMemo, amountIn)
    } catch (error) {
      throw this._wrapSendError(error, context, depositId, depositAddress)
    }
    const hash = typeof deposit?.hash === 'string' && deposit.hash !== '' ? deposit.hash : undefined
    const chainHash = profile.hashType === 'transaction' ? hash : undefined

    // S4: a failed deposit report never fails the swidge, and never loses the hash or address.
    let depositSubmitted = false
    let depositSubmitError
    if (hash === undefined) {
      depositSubmitError = new ProviderError('The wallet returned no transaction hash; the deposit could not be reported to 1Click.', { reason: 'MISSING_TX_HASH' })
    } else if (chainHash === undefined) {
      // ERC-4337 accounts return a UserOperation hash, Tron gas-free accounts a relay transfer
      // id: neither is the on-chain hash 1Click expects. 1Click still detects the deposit at
      // the deposit address; the integrator can report the real hash with reportDepositTransaction.
      depositSubmitError = new ProviderError(`The wallet returned a ${profile.hashType === 'user-operation' ? 'UserOperation hash' : 'gas-free transfer id'}, not an on-chain transaction hash, so the deposit was not reported to 1Click. 1Click detects it at the deposit address on its own; to speed this up, report the on-chain hash with reportDepositTransaction().`, { reason: 'NOT_A_CHAIN_TX_HASH' })
    } else {
      try {
        const submit = { txHash: hash, depositAddress }
        if (depositMemo !== undefined) submit.memo = depositMemo
        await this._client.submitDepositTx(submit)
        depositSubmitted = true
      } catch (error) {
        depositSubmitError = /** @type {Error} */ (error)
      }
    }

    if (typeof deposit?.fee === 'bigint') {
      const network = fees.find(fee => fee.type === 'network')
      if (network) {
        network.amount = deposit.fee
        network.description = network.description.replace(/^Estimated n/, 'N')
      }
    }

    return {
      id: depositId,
      hash,
      hashType: profile.hashType,
      fees,
      transactions: chainHash === undefined ? [] : [{ hash: chainHash, chain: context.sourceChain, type: 'source' }],
      fromTokenAmount: amountIn,
      toTokenAmount: BigInt(quote.amountOut),
      toTokenAmountMin: BigInt(quote.minAmountOut),
      depositAddress,
      depositMemo,
      swapType: context.swapType,
      minAmountIn: isIntegerString(quote.minAmountIn) ? BigInt(quote.minAmountIn) : amountIn,
      confidential: context.confidential,
      confidentiality: response.quoteRequest.confidentiality ?? 'public',
      networkFeeMode: profile.feeMode,
      appFeesEchoed: this._echoedAppFees(response),
      depositSubmitted,
      depositSubmitError,
      correlationId: response.correlationId,
      quoteSignature: response.signature,
      quoteResponse: response,
      expiry: Math.floor(Date.parse(quote.deadline) / 1000),
      estimatedDuration: typeof quote.timeEstimate === 'number' ? quote.timeEstimate : undefined,
      requoted: initialFromTokenAmount !== undefined,
      initialFromTokenAmount
    }
  }

  /**
   * Computes the max. amount of a token the bound account can swidge: the balance minus the
   * network fee estimate times 'maxAmountFeeMultiplier' (default 1.5), never negative, when the
   * fee is paid from that token (native gas on a native send, or a gasless account paying its
   * fee in the same token); otherwise the full balance (token deposits with native gas,
   * sponsored accounts, gasless fees paid in another token). Works with read-only accounts. Pass
   * the result as 'fromTokenAmount', or use the 'useMaxAmount' swidge option to also requote when
   * the balance or gas changes before the deposit.
   *
   * @param {MaxSwidgeAmountOptions} options - The source token, and optionally the source chain and fee multiplier.
   * @returns {Promise<bigint>} The max. amount, in base units.
   * @throws {ReadOnlyAccountRequiredError} If no account is bound.
   * @throws {ReadOnlyAccountRequiredError} If the account cannot read balances or estimate fees.
   * @throws {ValueError} If the options are not valid.
   * @throws {ValueError} If the source chain cannot be determined.
   * @throws {InvalidTokenError} If the token is not supported by 1Click on the source chain.
   * @throws {ProviderError} If the 1Click token list cannot be fetched, or the wallet fails to read the balance (BALANCE_READ_FAILED) or to estimate the gas reserve (NETWORK_FEE_ESTIMATE_FAILED) with an error that is not a WDK error ('cause' holds it).
   * @throws {SwidgeError} If the balance does not cover the gas reserve (INSUFFICIENT_BALANCE), a wallet policy denies a wallet call (POLICY_VIOLATION), the account has been disposed (ACCOUNT_DISPOSED), or the wallet fails the estimate with a transaction or transfer error (NETWORK_FEE_ESTIMATE_FAILED). The wallet's error is the 'cause'.
   */
  async getMaxSwidgeAmount (options) {
    if (options === null || typeof options !== 'object') {
      throw new ValueError('The options must be an object.')
    }

    const multiplier = options.feeMultiplier === undefined ? undefined : toFeeMultiplier(options.feeMultiplier, 'feeMultiplier')

    if (!this._account) {
      throw new ReadOnlyAccountRequiredError('getMaxSwidgeAmount() requires a wallet account.')
    }

    const snapshot = await this._getSnapshot()
    const sourceChain = await this._resolveSourceChain(snapshot, options.fromChain)
    const originToken = snapshot.resolve(sourceChain, options.fromToken)
    this._checkAccountCanDeposit(originToken)

    return this._computeMaxAmount({ sourceChain, originToken, snapshot }, undefined, multiplier, QUOTE_CONTRACT)
  }

  /**
   * Reports a deposit's on-chain transaction hash to 1Click (POST /v0/deposit/submit). swidge
   * does this itself; use it when swidge could not, e.g. for ERC-4337 or Tron gas-free accounts
   * whose wallet returns an operation id instead of the on-chain hash ('hashType'). Optional:
   * 1Click also detects deposits on its own.
   *
   * @param {string} id - The swidge id returned by swidge: the deposit address, or '<address>#<memo>' when the quote had a memo.
   * @param {string} txHash - The on-chain hash of the deposit transaction.
   * @returns {Promise<void>} Resolves once 1Click accepted the report.
   * @throws {ValueError} If the id is not valid.
   * @throws {ValueError} If the transaction hash is not a non-empty string.
   * @throws {OneClickRequestError} If 1Click rejects the report.
   * @throws {ProviderError} If the 1Click API fails.
   */
  async reportDepositTransaction (id, txHash) {
    const { depositAddress, depositMemo } = decodeSwidgeId(id)
    if (typeof txHash !== 'string' || txHash.trim() === '') {
      throw new ValueError('The transaction hash must be a non-empty string.')
    }

    const submit = { txHash: txHash.trim(), depositAddress }
    if (depositMemo !== undefined) submit.memo = depositMemo
    await this._client.submitDepositTx(submit)
  }

  /**
   * Polls the status of a swidge until it is final ('completed', 'refunded', 'failed',
   * 'expired') or, by default, 'action-required'. A 404 counts as pending during
   * 'notFoundGraceMs' (1Click may not have seen the deposit yet). Transient API failures
   * (network errors, timeouts, HTTP 429 and 5xx) are polled through until 'timeoutMs'.
   *
   * @param {string} id - The swidge id returned by swidge: the deposit address, or '<address>#<memo>' when the quote had a memo.
   * @param {WaitForCompletionOptions} [options] - The polling options.
   * @returns {Promise<NearIntentsSwidgeStatusResult>} The last polled status: a final one, or 'action-required' when 'returnOnActionRequired' is true.
   * @throws {ValueError} If the id is not valid.
   * @throws {ValueError} If an option is not valid.
   * @throws {TimeoutError} If the swidge is not final after 'timeoutMs'.
   * @throws {NoSuchElementError} If 1Click still does not know the id after 'notFoundGraceMs'.
   * @throws {ProviderError} If the 1Click API fails with a non-transient error.
   * @throws {WaitAbortedError} If the 'signal' option aborts the wait; the signal's reason is the 'cause'.
   */
  async waitForCompletion (id, options = {}) {
    const {
      intervalMs = DEFAULT_WAIT_INTERVAL_MS,
      timeoutMs = DEFAULT_WAIT_TIMEOUT_MS,
      notFoundGraceMs = DEFAULT_NOT_FOUND_GRACE_MS,
      returnOnActionRequired = true,
      signal,
      onStatus,
      statusOptions
    } = options ?? {}

    for (const [name, value] of [['intervalMs', intervalMs], ['timeoutMs', timeoutMs], ['notFoundGraceMs', notFoundGraceMs]]) {
      if (!Number.isSafeInteger(value) || /** @type {number} */ (value) < 0) {
        throw new ValueError(`The '${name}' option must be a non-negative integer (ms).`)
      }
    }
    if (onStatus !== undefined && typeof onStatus !== 'function') {
      throw new ValueError("The 'onStatus' option must be a function.")
    }

    decodeSwidgeId(id)

    const start = Date.now()

    const aborted = () => new WaitAbortedError(`Waiting for the swidge '${id}' was aborted.`, { cause: signal?.reason })

    for (;;) {
      if (signal?.aborted) throw aborted()

      let status
      try {
        status = await this.getSwidgeStatus(id, statusOptions)
      } catch (error) {
        const elapsed = Date.now() - start
        const notYetSeen = error instanceof NoSuchElementError && elapsed < notFoundGraceMs
        const transient = error instanceof OneClickApiError && TRANSIENT_REASONS.has(/** @type {string} */ (error.reason))
        if (!notYetSeen && !transient) throw error
      }

      if (status !== undefined) {
        onStatus?.(status)
        if (FINAL_STATUSES.has(status.status)) return status
        if (status.status === 'action-required' && returnOnActionRequired) return status
      }

      const remaining = timeoutMs - (Date.now() - start)
      if (remaining <= 0) {
        throw new TimeoutError(`The swidge '${id}' did not complete within ${timeoutMs} ms${status ? ` (last status: ${status.status})` : ''}.`)
      }

      if (await sleep(Math.min(intervalMs, remaining), signal)) throw aborted()
    }
  }

  /**
   * Retrieves the current status of an in-flight swidge.
   *
   * PENDING_DEPOSIT, KNOWN_DEPOSIT_TX and PROCESSING map to 'pending'. PENDING_DEPOSIT past the
   * quote deadline maps to 'expired', with 'derived: true': 'expired' is not a 1Click status, the
   * module derives it from the deadline ('rawStatus' stays PENDING_DEPOSIT). INCOMPLETE_DEPOSIT
   * maps to 'action-required' with the shortfall and deadline; SUCCESS to 'completed'; REFUNDED
   * to 'refunded'; FAILED to 'failed'; unknown statuses to 'pending'.
   *
   * @param {string} id - The swidge id returned by swidge: the deposit address, or '<address>#<memo>' when the quote had a memo.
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

    const swapType = ['EXACT_INPUT', 'EXACT_OUTPUT', 'FLEX_INPUT'].includes(quoteResponse.quoteRequest?.swapType)
      ? quoteResponse.quoteRequest.swapType
      : undefined
    const minAmountIn = isIntegerString(quote.minAmountIn) ? BigInt(quote.minAmountIn) : undefined
    const deposited = isIntegerString(details.depositedAmount) ? BigInt(details.depositedAmount) : undefined

    /** @type {NearIntentsSwidgeStatusResult} */
    const result = {
      status,
      transactions,
      rawStatus,
      updatedAt: response.updatedAt,
      correlationId: response.correlationId,
      swapType,
      minAmountIn,
      depositedAmount: deposited,
      refundedAmount: isIntegerString(details.refundedAmount) ? BigInt(details.refundedAmount) : undefined,
      refundReason: typeof details.refundReason === 'string' ? details.refundReason : undefined
    }

    // FLEX_INPUT: deposits from minAmountIn up are swapped; a total below it is refunded.
    if (status === 'refunded' && swapType === 'FLEX_INPUT' && result.refundReason === undefined &&
      minAmountIn !== undefined && deposited !== undefined && deposited < minAmountIn) {
      result.refundReason = 'DEPOSIT_BELOW_MIN_AMOUNT_IN'
    }

    // Not a 1Click status: derived here from PENDING_DEPOSIT and the quote deadline.
    if (status === 'expired') result.derived = true

    if (status === 'action-required') {
      // EXACT_INPUT needs the full amountIn; EXACT_OUTPUT and FLEX_INPUT need minAmountIn.
      const required = swapType === 'EXACT_INPUT' || !isIntegerString(quote.minAmountIn) ? quote.amountIn : quote.minAmountIn
      const requiredAmount = isIntegerString(required) ? BigInt(required) : 0n
      const depositedAmount = deposited ?? 0n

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
   * Retrieves the chains supported by the provider for swidge operations.
   *
   * The chains are read from the live 1Click token list. Every listed chain is a valid
   * destination; 'sourceSupported' marks the chains this module can deposit from (EVM, Bitcoin,
   * Solana, TON, Tron, Aptos).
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
   * @throws {ProviderError} If the 1Click API fails to return the token list.
   * @throws {ProviderError} If a chain filter is unknown, 'fromChain' is not a supported source chain, or the source chain cannot be determined (reason UNSUPPORTED_CHAIN; the ValueError is the 'cause').
   * @throws {ProviderError} If 'fromToken' is not supported on the source chain (reason UNSUPPORTED_TOKEN; the InvalidTokenError or ValueError is the 'cause').
   */
  async getSupportedTokens (options = {}) {
    const snapshot = await this._getSnapshot()

    // The base contract of getSupportedTokens declares only provider errors: an unsupported
    // filter is a ProviderError, with the ValueError or InvalidTokenError as 'cause'.
    let fromChain
    let chain
    try {
      if (options.fromChain !== undefined) {
        fromChain = this._resolveListedChain(snapshot, options.fromChain, 'fromChain')
        if (!isSourceChainFamily(fromChain)) {
          throw new ValueError(`The chain '${fromChain}' is not supported as a source chain.`)
        }
      }

      if (options.fromToken !== undefined) fromChain ??= await this._resolveSourceChain(snapshot, undefined)

      chain = options.toChain !== undefined
        ? this._resolveListedChain(snapshot, options.toChain, 'toChain')
        : fromChain
    } catch (error) {
      if (error instanceof ValueError) throw new ProviderError(error.message, { reason: 'UNSUPPORTED_CHAIN', cause: error })
      throw error
    }

    if (options.fromToken !== undefined) {
      try {
        snapshot.resolve(/** @type {string} */ (fromChain), options.fromToken)
      } catch (error) {
        if (error instanceof ValueError || error instanceof InvalidTokenError) {
          throw new ProviderError(error.message, { reason: 'UNSUPPORTED_TOKEN', cause: error })
        }
        throw error
      }
    }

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
   * @throws {ProviderError} If an EVM account's provider fails to return its chain id (reason CHAIN_ID_READ_FAILED).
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
      let chainId
      try {
        ({ chainId } = await provider.getNetwork())
      } catch (error) {
        throw new ProviderError(`The account's provider failed to return its chain id (${/** @type {any} */ (error)?.message ?? error}); set the 'fromChain' option or retry.`, {
          reason: 'CHAIN_ID_READ_FAILED',
          cause: error
        })
      }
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

    const swapType = this._resolveSwapType(options.swapType, hasIn)

    const amount = hasIn
      ? toPositiveBigInt(options.fromTokenAmount, 'fromTokenAmount')
      : toPositiveBigInt(options.toTokenAmount, 'toTokenAmount')

    if (options.minAmountOut !== undefined && options.minAmountOut !== null) {
      toPositiveBigInt(options.minAmountOut, 'minAmountOut')
    }

    const slippageBps = this._toSlippageBps(options.slippage ?? this._config.defaultSlippage ?? DEFAULT_SLIPPAGE,
      options.slippage !== undefined ? 'slippage' : 'defaultSlippage')

    // D8: an explicit choice (call, then config) wins; otherwise confidential whenever an
    // authenticated path is configured, public in pure keyless mode (1Click answers keyless
    // confidential quotes with 401).
    const confidentialOption = options.confidential ?? this._config.confidential
    if (confidentialOption !== undefined && typeof confidentialOption !== 'boolean') {
      throw new ValueError("The 'confidential' option must be a boolean.")
    }
    const confidential = confidentialOption ?? this._authenticated

    const snapshot = await this._getSnapshot()
    const sourceChain = await this._resolveSourceChain(snapshot, options.fromChain)
    const destinationChain = options.toChain === undefined || options.toChain === null
      ? sourceChain
      : this._resolveListedChain(snapshot, options.toChain, 'toChain')

    const originToken = snapshot.resolve(sourceChain, options.fromToken)
    this._checkAccountCanDeposit(originToken)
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

    // S8: catch typos and wrong-chain addresses before 1Click sees them.
    if (!isValidAddress(destinationChain, recipient)) {
      throw new ValueError(`The recipient '${recipient}' is not a valid address on '${destinationChain}'.`)
    }
    if (!isValidAddress(sourceChain, refundTo)) {
      throw new ValueError(`The refund address '${refundTo}' is not a valid address on '${sourceChain}'.`)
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
      context: { sourceChain, destinationChain, originToken, destinationToken, amount, swapType, confidential, address, snapshot }
    }
  }

  /**
   * Resolves the 1Click swap type (D8): EXACT_INPUT / EXACT_OUTPUT follow from the amount
   * option; FLEX_INPUT is opt-in, per call or by configuration (exact-in amounts only).
   *
   * @private
   * @param {unknown} requested - The 'swapType' option.
   * @param {boolean} hasIn - True if 'fromTokenAmount' is set.
   * @returns {'EXACT_INPUT' | 'EXACT_OUTPUT' | 'FLEX_INPUT'} The swap type.
   * @throws {ValueError} If the swap type is not supported or does not match the amount option.
   */
  _resolveSwapType (requested, hasIn) {
    const implied = hasIn ? 'EXACT_INPUT' : 'EXACT_OUTPUT'

    if (requested === undefined || requested === null) {
      return hasIn && this._config.swapType === 'FLEX_INPUT' ? 'FLEX_INPUT' : implied
    }

    if (requested === 'ANY_INPUT') {
      throw new ValueError("The 'ANY_INPUT' swap type is not supported.")
    }

    if (requested === 'FLEX_INPUT') {
      if (!hasIn) throw new ValueError("A FLEX_INPUT swap needs 'fromTokenAmount'.")
      return 'FLEX_INPUT'
    }

    if (requested === 'EXACT_INPUT' || requested === 'EXACT_OUTPUT') {
      if (requested !== implied) {
        throw new ValueError(`The swap type '${requested}' does not match the amount option: use '${requested === 'EXACT_INPUT' ? 'fromTokenAmount' : 'toTokenAmount'}'.`)
      }
      return implied
    }

    throw new ValueError("The 'swapType' option must be 'EXACT_INPUT', 'EXACT_OUTPUT' or 'FLEX_INPUT'.")
  }

  /**
   * Refuses native deposits from accounts that can only send tokens (TON gasless, Tron
   * gas-free), before any quote is requested.
   *
   * @private
   * @param {OneClickToken} originToken - The source token.
   * @throws {ValueError} If the account cannot send the native token.
   */
  _checkAccountCanDeposit (originToken) {
    if (!this._account || !isNativeToken(originToken)) return

    const profile = getAccountFeeProfile(this._account)
    if (!profile.nativeSends) {
      throw new ValueError(`This ${profile.kind} account can only send tokens, not the native ${originToken.symbol}; swidge a token instead.`)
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
        const confidentialError = this._mapConfidentialRejection(error, request)
        if (confidentialError) throw confidentialError
        const names = errorClassNames(error)
        if (names.has('WdkError') && QUOTE_REQUEST_CONTRACT.some(name => names.has(name))) throw error
        throw new ProviderError(`The quoteProvider failed: ${/** @type {any} */ (error)?.message ?? String(error)}`, {
          reason: 'QUOTE_PROVIDER_ERROR', cause: error
        })
      }
    } else {
      try {
        response = await this._client.getQuote(request)
      } catch (error) {
        const confidentialError = this._mapConfidentialRejection(error, request)
        if (confidentialError) throw confidentialError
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

    this._verifyQuote(request, response, context)

    return response
  }

  /**
   * Explains a known cause of a failed quote signature, if there is one: Bitcoin on either
   * side (W2) or a '(DEPRECATED)' 1Click asset (phase 9 sweep, 2026-12-08).
   *
   * @private
   * @param {any} request - The quote request.
   * @param {Partial<QuoteContext>} [context] - The quote context.
   * @returns {string} The hint, starting with a space, or ''.
   */
  _signatureFailureHint (request, context) {
    const assets = [request?.originAsset, request?.destinationAsset]
    const snapshot = context?.snapshot

    if (assets.includes(BTC_ASSET_ID) || assets.some(id => snapshot?.byAssetId.get(id)?.blockchain === 'btc')) {
      return ' This is likely the known 1Click issue: quotes with Bitcoin as the source or the destination currently fail signature verification, so Bitcoin is blocked until 1Click fixes it.'
    }

    for (const id of assets) {
      const token = snapshot?.byAssetId.get(id)
      if (!snapshot || !token || !token.symbol.toUpperCase().includes('DEPRECATED')) continue
      const replacement = isNativeToken(token) ? snapshot.getNative(token.blockchain) : snapshot.findEquivalent(token, token.blockchain)
      const suggestion = replacement && replacement.assetId !== id ? ` Use the current asset '${replacement.assetId}' instead.` : ''
      return ` The asset '${id}' is marked deprecated by 1Click, and quotes for deprecated assets fail signature verification.${suggestion}`
    }

    return ''
  }

  /**
   * Builds a verification error about a quote response.
   *
   * @private
   * @param {string} problem - What is wrong.
   * @param {string} reason - The error reason.
   * @param {any} response - The quote response.
   * @param {string} [hint] - An optional explanation, starting with a space, put at the end.
   * @returns {QuoteVerificationError} The error.
   */
  _quoteError (problem, reason, response, hint = '') {
    const correlationId = typeof response?.correlationId === 'string' ? response.correlationId : undefined
    return new QuoteVerificationError(`Unusable 1Click quote: ${problem}.${correlationId ? ` (correlationId: ${correlationId})` : ''} Nothing was sent.${hint}`, { reason, correlationId })
  }

  /**
   * Verifies a quote against the request that produced it (S1, S2): the 1Click signature, the
   * echoed request fields, and the quoted amounts.
   *
   * @private
   * @param {any} request - The quote request.
   * @param {any} response - The quote response.
   * @param {Partial<QuoteContext>} [context] - The quote context (for a hint on signature failures).
   * @throws {QuoteVerificationError} If the signature is invalid or anything does not match.
   */
  _verifyQuote (request, response, context) {
    const { INVALID_SIGNATURE, QUOTE_MISMATCH } = QuoteVerificationErrorReason

    if (!verifyQuoteSignature(response, this._quoteSigningPublicKey)) {
      // W2: live quotes with Bitcoin on either side, and quotes for '(DEPRECATED)' assets,
      // currently fail here (cause on 1Click's side). Fail closed: an unverified quote is never used.
      if (typeof response?.signature !== 'string') {
        throw this._quoteError('it is not signed', INVALID_SIGNATURE, response)
      }
      throw this._quoteError('its 1Click signature did not verify', INVALID_SIGNATURE, response, this._signatureFailureHint(request, context))
    }

    const echoed = response.quoteRequest

    for (const field of ['dry', 'swapType', 'originAsset', 'destinationAsset', 'depositType', 'recipientType', 'refundType', 'referral', 'amount', 'slippageTolerance']) {
      if (echoed[field] !== request[field]) {
        throw this._quoteError(`the quote's ${field} '${echoed[field]}' is not the requested '${request[field]}'`, QUOTE_MISMATCH, response)
      }
    }

    for (const field of ['recipient', 'refundTo']) {
      if (!sameAddress(echoed[field], request[field])) {
        throw this._quoteError(`the quote's ${field} '${echoed[field]}' is not the requested '${request[field]}'`, QUOTE_MISMATCH, response)
      }
    }

    const confidentiality = echoed.confidentiality ?? 'public'
    if (confidentiality !== request.confidentiality) {
      throw this._quoteError(`the quote's confidentiality '${confidentiality}' is not the requested '${request.confidentiality}'`, QUOTE_MISMATCH, response)
    }

    if (!this._appFeesEchoMatches(request.appFees, echoed.appFees)) {
      throw this._quoteError("the quote's app fees are not the requested ones", QUOTE_MISMATCH, response)
    }

    const quote = response.quote
    const amount = BigInt(request.amount)
    const amountIn = BigInt(quote.amountIn)
    const amountOut = BigInt(quote.amountOut)
    const minAmountOut = BigInt(quote.minAmountOut)

    if (amountIn <= 0n) {
      throw this._quoteError('the quoted input is zero', QUOTE_MISMATCH, response)
    }

    if (request.swapType === 'EXACT_OUTPUT') {
      if (amountOut < amount) {
        throw this._quoteError(`the quoted output ${amountOut} is below the requested ${amount}`, QUOTE_MISMATCH, response)
      }
      if (isIntegerString(quote.minAmountIn) && BigInt(quote.minAmountIn) > amountIn) {
        throw this._quoteError(`the quoted min. input ${quote.minAmountIn} exceeds the max. input ${amountIn}`, QUOTE_MISMATCH, response)
      }
    } else if (amountIn !== amount) {
      throw this._quoteError(`the quoted input ${amountIn} differs from the requested ${amount}`, QUOTE_MISMATCH, response)
    } else if (request.swapType === 'FLEX_INPUT' && isIntegerString(quote.minAmountIn) && BigInt(quote.minAmountIn) > amountIn) {
      throw this._quoteError(`the quoted min. input ${quote.minAmountIn} exceeds the input ${amountIn}`, QUOTE_MISMATCH, response)
    }

    if (minAmountOut > amountOut) {
      throw this._quoteError(`the quoted min. output ${minAmountOut} exceeds the output ${amountOut}`, QUOTE_MISMATCH, response)
    }
  }

  /**
   * Checks the app fees 1Click returned in the quote against the requested ones. The
   * recipients must match exactly and in the same order. Each returned fee must equal the
   * requested fee or, keyless only, half of it (rounded down or up).
   *
   * @private
   * @param {AppFee[] | undefined} requested - The requested app fees.
   * @param {unknown} echoed - The app fees in the quote's echoed request.
   * @returns {boolean} True if the echo is acceptable.
   */
  _appFeesEchoMatches (requested, echoed) {
    const want = Array.isArray(requested) ? requested : []
    const got = Array.isArray(echoed) ? echoed : []
    if (want.length !== got.length) return false

    return want.every((appFee, index) => {
      const echo = got[index]
      if (echo === null || typeof echo !== 'object' || echo.recipient !== appFee.recipient) return false
      if (echo.fee === appFee.fee) return true
      return !this._authenticated && Number.isSafeInteger(appFee.fee) &&
        (echo.fee === Math.floor(appFee.fee / 2) || echo.fee === Math.ceil(appFee.fee / 2))
    })
  }

  /**
   * Returns the app fees 1Click echoed in a quote, as plain { recipient, fee } objects.
   *
   * @private
   * @param {any} response - The verified quote response.
   * @returns {AppFee[]} The echoed app fees (empty if none).
   */
  _echoedAppFees (response) {
    const list = response?.quoteRequest?.appFees
    return Array.isArray(list) ? list.map(({ recipient, fee }) => ({ recipient, fee })) : []
  }

  /**
   * Resolves the amount options: with 'useMaxAmount', replaces it by 'fromTokenAmount' set to
   * the max. amount (M3).
   *
   * @private
   * @param {NearIntentsSwidgeOptions} options - The swidge options.
   * @returns {Promise<NearIntentsSwidgeOptions>} The options with an explicit amount.
   * @throws {ValueError} If 'useMaxAmount' is combined with an amount.
   * @throws {SwidgeError} If the max. amount is zero.
   */
  async _resolveAmountOptions (options) {
    if (options === null || typeof options !== 'object') {
      throw new ValueError('The swidge options must be an object.')
    }

    const { useMaxAmount, ...rest } = options
    if (useMaxAmount === undefined || useMaxAmount === false) return rest
    if (useMaxAmount !== true) throw new ValueError("The 'useMaxAmount' option must be a boolean.")

    for (const name of ['fromTokenAmount', 'toTokenAmount']) {
      if (rest[name] !== undefined && rest[name] !== null) {
        throw new ValueError(`The 'useMaxAmount' option cannot be combined with '${name}'.`)
      }
    }

    const max = await this.getMaxSwidgeAmount({ fromToken: rest.fromToken, fromChain: rest.fromChain })
    if (max <= 0n) {
      throw new SwidgeError(`The account has no spendable balance of '${rest.fromToken}' after reserving gas. Nothing was sent.`, {
        reason: SwidgeErrorReason.INSUFFICIENT_BALANCE
      })
    }

    return { ...rest, fromTokenAmount: max }
  }

  /**
   * Requests and verifies a live quote, then runs every check that does not need the network
   * besides the account: deposit address, memo support, deadline and age, reuse, min. output,
   * fee estimate, fee caps and balances. Nothing is sent.
   *
   * @private
   * @param {NearIntentsSwidgeOptions} options - The swidge options, with an explicit amount.
   * @param {{ maxNetworkFeeBps?: number, maxProtocolFeeBps?: number }} caps - The fee caps.
   * @returns {Promise<{ context: QuoteContext, response: any, depositAddress: string, depositMemo?: string, amountIn: bigint, networkFee?: bigint, fees: SwidgeFee[], receivedAt: number, shortfall?: SwidgeError }>}
   *   The deposit, and the balance error if the balances do not cover it.
   */
  async _prepareDeposit (options, caps) {
    const { request, context } = await this._buildQuoteRequest(options, false)

    // A live quote creates a deposit address: stop first if the balance cannot cover the input
    // (a max send then requotes with the fresh max, M4).
    const precheck = await this._precheckBalance(context)
    if (precheck !== undefined) {
      return /** @type {any} */ ({ context, amountIn: context.amount, shortfall: precheck })
    }

    const response = await this._requestQuote(request, context)
    const receivedAt = Date.now()
    const quote = response.quote

    if (typeof quote.depositAddress !== 'string' || quote.depositAddress.trim() === '') {
      throw this._quoteError('the live quote has no deposit address', QuoteVerificationErrorReason.INVALID_RESPONSE, response)
    }

    const depositAddress = quote.depositAddress
    if (!isValidAddress(context.sourceChain, depositAddress)) {
      throw this._quoteError(`the deposit address '${depositAddress}' is not a valid '${context.sourceChain}' address`, QuoteVerificationErrorReason.INVALID_DEPOSIT_ADDRESS, response)
    }

    const depositMemo = typeof quote.depositMemo === 'string' && quote.depositMemo !== '' ? quote.depositMemo : undefined

    // D11 memo guard: attach the memo where the account can, else refuse before sending.
    if (depositMemo !== undefined) this._checkMemoSupport(context, depositMemo)

    if (!Number.isFinite(Date.parse(quote.deadline))) {
      throw this._quoteError('the live quote has no valid deadline', QuoteVerificationErrorReason.INVALID_RESPONSE, response)
    }
    this._checkQuoteFreshness(response, receivedAt)

    if (isDepositUsed(encodeSwidgeId(depositAddress, depositMemo))) {
      throw this._alreadyUsedError(depositAddress, response)
    }

    // M1: the deposit amount is always the quoted amountIn.
    const amountIn = BigInt(quote.amountIn)

    this._checkMinAmountOut(options, response)

    let networkFee
    try {
      networkFee = await this._estimateNetworkFee(context, depositAddress, amountIn, depositMemo)
    } catch (error) {
      throw this._walletError(error, {
        contract: SWIDGE_CONTRACT,
        reason: 'NETWORK_FEE_ESTIMATE_FAILED',
        native: isNativeToken(context.originToken),
        action: `estimate the network fee of the ${context.originToken.symbol} deposit`
      })
    }
    const fees = this._buildFees(context, response, networkFee)

    this._checkFeeCaps(caps, fees, context, amountIn)

    const shortfall = await this._checkBalances(context, amountIn, networkFee)

    return { context, response, depositAddress, depositMemo, amountIn, networkFee, fees, receivedAt, shortfall }
  }

  /**
   * Refuses quotes past their deadline or older than 'maxQuoteAgeMs' (M5). The age counts from
   * when the module received the quote, and from the quote's signed timestamp (a quote
   * provider could hand out an old quote).
   *
   * @private
   * @param {any} response - The quote response.
   * @param {number} receivedAt - When the module received the quote (ms since epoch).
   * @throws {QuoteExpiredError} If the quote is expired or stale.
   */
  _checkQuoteFreshness (response, receivedAt) {
    const now = Date.now()
    const correlationId = typeof response.correlationId === 'string' ? response.correlationId : undefined
    const suffix = `${correlationId ? ` (correlationId: ${correlationId})` : ''} Nothing was sent; request a new quote.`

    if (now >= Date.parse(response.quote.deadline)) {
      throw new QuoteExpiredError(`The 1Click quote expired at ${response.quote.deadline}.${suffix}`, { reason: 'QUOTE_EXPIRED', correlationId })
    }

    const maxAge = this._config.maxQuoteAgeMs ?? DEFAULT_MAX_QUOTE_AGE_MS
    const issuedAt = Date.parse(response.timestamp)
    const age = Math.max(now - receivedAt, Number.isFinite(issuedAt) ? now - issuedAt : 0)

    if (age > maxAge) {
      throw new QuoteExpiredError(`The 1Click quote is ${Math.round(age / 1000)} s old, more than 'maxQuoteAgeMs' (${maxAge} ms).${suffix}`, { reason: 'QUOTE_STALE', correlationId })
    }
  }

  /**
   * @private
   * @param {string} depositAddress - The deposit address.
   * @param {any} response - The quote response.
   * @returns {QuoteAlreadyUsedError} The error.
   */
  _alreadyUsedError (depositAddress, response) {
    const correlationId = typeof response?.correlationId === 'string' ? response.correlationId : undefined
    return new QuoteAlreadyUsedError(`A deposit was already sent to the 1Click deposit address '${depositAddress}': one quote, one send. Nothing was sent; request a new quote.`, { correlationId })
  }

  /**
   * Tells whether the account pays the deposit's network fee in the source chain's native
   * token. Gasless and smart accounts (D18) pay it in a token or through a sponsor.
   *
   * @protected
   * @param {QuoteContext | { sourceChain: string, originToken: OneClickToken }} context - The quote context.
   * @returns {boolean} True if the fee is paid in the native token.
   */
  _paysNetworkFeeInNative (context) { // eslint-disable-line no-unused-vars
    return getAccountFeeProfile(this._account).feeMode === 'native'
  }

  /**
   * Works out where the deposit's network fee is paid from (D18).
   *
   * @private
   * @param {{ originToken: OneClickToken }} context - The quote context.
   * @returns {{ profile: import('./account-types.js').AccountFeeProfile, inSource: boolean, feeToken?: string }}
   *   The account's fee profile; 'inSource' if the fee comes out of the source token's balance;
   *   'feeToken' the contract address of a separate fee token ('token' mode), if known.
   */
  _feeSource (context) {
    const profile = getAccountFeeProfile(this._account)
    const native = isNativeToken(context.originToken)

    if (profile.feeMode === 'native') return { profile, inSource: native }
    if (profile.feeMode === 'sponsored') return { profile, inSource: false }

    const feeToken = profile.feeToken === 'source-token'
      ? (native ? undefined : context.originToken.contractAddress)
      : profile.feeToken

    if (!native && sameToken(feeToken, context.originToken.contractAddress)) return { profile, inSource: true }
    return { profile, inSource: false, feeToken }
  }

  /**
   * Checks that the balances cover the deposit (M2, D18):
   * - native gas: a native deposit needs balance >= amount + fee; a token deposit needs token
   *   balance >= amount and native balance >= fee;
   * - fee paid in a token (gasless): if it is the source token, token balance >= amount + fee;
   *   otherwise source balance >= amount and fee token balance >= fee;
   * - sponsored: source balance >= amount; no gas needed.
   * Checks the account cannot run (no balance methods, unknown fee token) are skipped. Account
   * errors pass through.
   *
   * @private
   * @param {QuoteContext} context - The quote context.
   * @param {bigint} amountIn - The deposit amount.
   * @param {bigint | undefined} networkFee - The fee estimate, if known.
   * @returns {Promise<SwidgeError | undefined>} The balance error, if the balances do not cover the deposit.
   */
  async _checkBalances (context, amountIn, networkFee) {
    const account = /** @type {any} */ (this._account)
    const fee = networkFee ?? 0n
    const native = isNativeToken(context.originToken)
    const symbol = context.originToken.symbol
    const nativeSymbol = getChainInfo(context.sourceChain).nativeToken ?? 'native token'
    const { profile, inSource, feeToken } = this._feeSource(context)

    const required = inSource ? amountIn + fee : amountIn
    const balance = await this._readBalance(account, native ? undefined : context.originToken.contractAddress)

    if (balance !== undefined && balance < required) {
      const feeText = !inSource
        ? ''
        : profile.feeMode === 'native'
          ? ` + ${fee} (estimated gas)`
          : ` + ${fee} (network fee paid in ${symbol})`
      return new SwidgeError(`Insufficient ${symbol} balance: ${balance} < ${amountIn}${feeText ? ' (input)' : ''}${feeText}. Nothing was sent.`, {
        reason: native ? SwidgeErrorReason.INSUFFICIENT_BALANCE : SwidgeErrorReason.INSUFFICIENT_TOKEN_BALANCE
      })
    }

    if (inSource || fee <= 0n || profile.feeMode === 'sponsored') return undefined

    if (profile.feeMode === 'native') {
      const nativeBalance = await this._readBalance(account, undefined)
      if (nativeBalance !== undefined && nativeBalance < fee) {
        return new SwidgeError(`Insufficient ${nativeSymbol} for gas: ${nativeBalance} < ${fee} (estimated gas of the ${symbol} deposit). Nothing was sent.`, {
          reason: SwidgeErrorReason.INSUFFICIENT_BALANCE
        })
      }
      return undefined
    }

    if (feeToken === undefined) return undefined

    const feeBalance = profile.feeToken === feeToken && typeof account.getPaymasterTokenBalance === 'function'
      ? await this._readPaymasterBalance(account)
      : await this._readBalance(account, feeToken)

    if (feeBalance !== undefined && feeBalance < fee) {
      const feeSymbol = this._tokenSymbol(context, feeToken)
      return new SwidgeError(`Insufficient ${feeSymbol} for the gasless network fee: ${feeBalance} < ${fee} (fee of the ${symbol} deposit, paid in ${feeSymbol}). Nothing was sent.`, {
        reason: SwidgeErrorReason.INSUFFICIENT_TOKEN_BALANCE
      })
    }

    return undefined
  }

  /**
   * @private
   * @param {any} account - The account.
   * @param {string | undefined} token - A token contract address, or undefined for the native token.
   * @param {string[]} [contract] - The errors the calling public method declares (default: those of swidge).
   * @returns {Promise<bigint | undefined>} The balance, or undefined if the account cannot read it.
   */
  async _readBalance (account, token, contract = SWIDGE_CONTRACT) {
    const method = token === undefined ? 'getBalance' : 'getTokenBalance'
    if (typeof account?.[method] !== 'function') return undefined
    try {
      return BigInt(await (token === undefined ? account.getBalance() : account.getTokenBalance(token)))
    } catch (error) {
      throw this._walletError(error, {
        contract,
        reason: 'BALANCE_READ_FAILED',
        native: token === undefined,
        action: `read the ${token === undefined ? 'native' : `'${token}'`} balance`
      })
    }
  }

  /**
   * Reads the paymaster token balance of a gasless account.
   *
   * @private
   * @param {any} account - A gasless account with getPaymasterTokenBalance().
   * @returns {Promise<bigint>} The paymaster token balance.
   */
  async _readPaymasterBalance (account) {
    try {
      return BigInt(await account.getPaymasterTokenBalance())
    } catch (error) {
      throw this._walletError(error, { contract: SWIDGE_CONTRACT, reason: 'BALANCE_READ_FAILED', native: false, action: 'read the paymaster token balance' })
    }
  }

  /**
   * Maps an error of the wallet account to the contract of the calling public method
   * (`wdk-review-errors` E1, E2):
   * - a policy violation (`@tetherto/wdk-policies`) becomes a SwidgeError 'POLICY_VIOLATION';
   * - a WDK error the contract declares is returned unchanged;
   * - an error that says the balance is short becomes a SwidgeError 'INSUFFICIENT_BALANCE' or
   *   'INSUFFICIENT_TOKEN_BALANCE';
   * - an undeclared DisposalError becomes a SwidgeError 'ACCOUNT_DISPOSED';
   * - an undeclared TransactionError or TransferError becomes a SwidgeError with the given reason;
   * - any other error becomes a ProviderError with the given reason.
   * The original error is the 'cause' of every new error.
   *
   * @private
   * @param {unknown} error - The wallet's error.
   * @param {Object} options - The mapping options.
   * @param {string[]} options.contract - The error class names the calling public method declares.
   * @param {string} options.reason - The reason of a failed operation ('BALANCE_READ_FAILED', 'NETWORK_FEE_ESTIMATE_FAILED', 'DEPOSIT_SEND_FAILED').
   * @param {boolean} options.native - True if the source token is the native token.
   * @param {string} options.action - What the wallet was asked to do, for the message (e.g. 'read the native balance').
   * @param {string} [options.suffix] - The end of the message (default: ' Nothing was sent.').
   * @returns {unknown} The error to throw.
   */
  _walletError (error, { contract, reason, native, action, suffix = ' Nothing was sent.' }) {
    const names = errorClassNames(error)
    const message = /** @type {any} */ (error)?.message ?? String(error)

    if (names.has('PolicyViolationError')) {
      return new SwidgeError(`A wallet policy denied the request to ${action} (${message}).${suffix}`, { reason: 'POLICY_VIOLATION', cause: error })
    }

    if (names.has('WdkError') && contract.some(name => names.has(name))) return error

    const balanceReason = balanceErrorReason(error, native)
    if (balanceReason) {
      return new SwidgeError(`The wallet cannot ${action} for lack of balance (${message}).${suffix}`, { reason: balanceReason, cause: error })
    }

    if (names.has('DisposalError')) {
      return new SwidgeError(`The account has been disposed: it cannot ${action}.${suffix}`, { reason: 'ACCOUNT_DISPOSED', cause: error })
    }

    if (names.has('TransactionError') || names.has('TransferError')) {
      return new SwidgeError(`The wallet failed to ${action} (${message}).${suffix}`, { reason, cause: error })
    }

    return new ProviderError(`The wallet failed to ${action} (${message}).${suffix}`, { reason, cause: error })
  }

  /**
   * Checks, before a live quote creates a deposit address, that the source balance can cover
   * the input: balance >= amount for exact-in and flex-input swaps, balance > 0 for exact-out
   * swaps (the input is known only from the quote). The gas is checked after the quote, with the
   * fee estimate of the real deposit. Skipped if the account cannot read the balance.
   *
   * @private
   * @param {QuoteContext} context - The quote context.
   * @returns {Promise<SwidgeError | undefined>} The balance error (INSUFFICIENT_TOKEN_BALANCE, or INSUFFICIENT_BALANCE for native), if the balance cannot cover the input.
   */
  async _precheckBalance (context) {
    const native = isNativeToken(context.originToken)
    const balance = await this._readBalance(this._account, native ? undefined : context.originToken.contractAddress)
    if (balance === undefined) return undefined

    const exactOut = context.swapType === 'EXACT_OUTPUT'
    if (exactOut ? balance > 0n : balance >= context.amount) return undefined

    const symbol = context.originToken.symbol
    const needed = exactOut ? `an exact-out swap needs a ${symbol} balance` : `${balance} < ${context.amount} (input)`
    return new SwidgeError(`Insufficient ${symbol} balance: ${exactOut ? `${balance}; ${needed}` : needed}. Nothing was sent and no deposit address was requested.`, {
      reason: native ? SwidgeErrorReason.INSUFFICIENT_BALANCE : SwidgeErrorReason.INSUFFICIENT_TOKEN_BALANCE
    })
  }

  /**
   * Types a failed deposit send with {@link _walletError}, then adds the swidge 'id' and
   * 'depositAddress' to the error (a declared WDK error of the wallet keeps its instance). A
   * send may have been broadcast before it failed (e.g. a timeout), so the message says to
   * check the status before requesting a new quote; the deposit address stays marked used.
   *
   * @private
   * @param {unknown} error - The error of the send.
   * @param {QuoteContext} context - The quote context.
   * @param {string} id - The swidge id.
   * @param {string} depositAddress - The deposit address.
   * @returns {unknown} The error to throw.
   */
  _wrapSendError (error, context, id, depositAddress) {
    const mapped = this._walletError(error, {
      contract: SWIDGE_CONTRACT,
      reason: 'DEPOSIT_SEND_FAILED',
      native: isNativeToken(context.originToken),
      action: `send the deposit to '${depositAddress}'`,
      suffix: ` It may have been broadcast: check getSwidgeStatus('${id}') before retrying. The quote is marked used.`
    })

    return Object.assign(/** @type {object} */ (mapped), { id, depositAddress })
  }

  /**
   * @private
   * @param {{ sourceChain: string, snapshot?: TokenSnapshot }} context - The quote context.
   * @param {string} address - A token contract address on the source chain.
   * @returns {OneClickToken | undefined} The 1Click token, if listed.
   */
  _findSourceToken (context, address) {
    try {
      return context.snapshot?.resolve(context.sourceChain, address)
    } catch {
      return undefined
    }
  }

  /**
   * @private
   * @param {{ sourceChain: string, snapshot?: TokenSnapshot }} context - The quote context.
   * @param {string} address - A token contract address on the source chain.
   * @returns {string} The token's symbol, or its address.
   */
  _tokenSymbol (context, address) {
    return this._findSourceToken(context, address)?.symbol ?? address
  }

  /**
   * Computes the max. input amount (M3).
   *
   * @private
   * @param {{ sourceChain: string, originToken: OneClickToken, snapshot: TokenSnapshot }} context - The source chain and token.
   * @param {bigint} [knownFee] - A fee estimate of the real deposit; the reserve covers the larger of it and a fresh estimate.
   * @param {number} [multiplier] - The fee multiplier (default: the configuration, else 1.5).
   * @param {string[]} [contract] - The errors the calling public method declares (default: those of swidge).
   * @returns {Promise<bigint>} The max. amount.
   * @throws {ReadOnlyAccountRequiredError} If the account cannot read balances or estimate fees.
   */
  async _computeMaxAmount (context, knownFee, multiplier, contract = SWIDGE_CONTRACT) {
    const account = /** @type {any} */ (this._account)
    const native = isNativeToken(context.originToken)
    const walletError = (/** @type {unknown} */ error) => this._walletError(error, {
      contract,
      reason: 'NETWORK_FEE_ESTIMATE_FAILED',
      native,
      action: `estimate the gas reserve of a ${context.originToken.symbol} send`
    })

    const balance = await this._readBalance(account, native ? undefined : context.originToken.contractAddress, contract)
    if (balance === undefined) {
      throw new ReadOnlyAccountRequiredError(native
        ? 'The max. amount requires an account that supports getBalance().'
        : 'The max. amount of a token requires an account that supports getTokenBalance().')
    }

    // The fee is reserved only when it comes out of the source token: native gas on a native
    // send, or a gasless fee paid in the source token itself (D18).
    if (balance <= 0n || !this._feeSource(context).inSource) return balance > 0n ? balance : 0n

    const estimator = native ? 'quoteSendTransaction' : 'quoteTransfer'
    if (typeof account[estimator] !== 'function') {
      throw new ReadOnlyAccountRequiredError(`The max. amount requires an account that supports ${estimator}() to reserve the network fee.`)
    }

    const self = await account.getAddress()

    // Fees can depend on the amount (UTXO input selection); some wallets refuse to estimate a
    // send of the full balance (it leaves nothing for gas), so fall back to half of it.
    let estimate
    let lastError
    for (const value of [balance, balance / 2n > 0n ? balance / 2n : 1n]) {
      try {
        estimate = await this._estimateNetworkFee(context, self, value)
        break
      } catch (error) {
        const names = errorClassNames(error)
        if (names.has('PolicyViolationError') || names.has('DisposalError')) throw walletError(error)
        lastError = error
      }
    }

    if (estimate === undefined && lastError !== undefined) throw walletError(lastError)
    if (estimate === undefined) {
      throw new ReadOnlyAccountRequiredError('The account returned no fee estimate; the max. native amount cannot be computed.')
    }

    const fee = knownFee !== undefined && knownFee > estimate ? knownFee : estimate
    const reserve = scaleFee(fee, multiplier ?? this._config.maxAmountFeeMultiplier ?? DEFAULT_MAX_AMOUNT_FEE_MULTIPLIER)

    return balance > reserve ? balance - reserve : 0n
  }

  /**
   * Checks that the account can attach a deposit memo (D11, S6). Only native TON sends can carry
   * one (as a text comment, the 'body' of wdk-wallet-ton's sendTransaction).
   *
   * @private
   * @param {QuoteContext} context - The quote context.
   * @param {string} memo - The deposit memo.
   * @throws {ValueError} If the memo cannot be attached.
   */
  _checkMemoSupport (context, memo) {
    const tonNative = context.sourceChain === 'ton' && isNativeToken(context.originToken)

    if (!tonNative) {
      throw new ValueError(`1Click requires a memo for this deposit on '${context.sourceChain}', which this account cannot attach to a ${isNativeToken(context.originToken) ? 'native send' : 'token transfer'}. Nothing was sent.`)
    }

    if (!/^[\x20-\x7e]+$/.test(memo) || memo.length > MAX_TON_COMMENT_LENGTH || TON_BOC_PREFIXES.some(prefix => memo.startsWith(prefix))) {
      throw new ValueError(`The 1Click deposit memo '${memo.slice(0, 40)}' cannot be sent safely as a TON text comment. Nothing was sent.`)
    }
  }

  /**
   * Maps a 1Click rejection of a confidential quote to a {@link ConfidentialSwapError} (D8):
   * HTTP 401/403 (or an authentication message) about confidential quotes means a partner key
   * is needed. 1Click accepted FLEX_INPUT + confidential 'basic' in keyed dry quotes on
   * 2026-12-08, so FLEX_INPUT stays confidential by default on authenticated paths; the
   * FLEX_INPUT branch below is only a defensive fallback in case 1Click later rejects that
   * combination (a 4xx naming confidentiality or flex). The request is never retried as public.
   *
   * @private
   * @param {unknown} error - The error of the API or the quote provider.
   * @param {any} request - The quote request.
   * @returns {ConfidentialSwapError | undefined} The mapped error, or undefined if unrelated.
   */
  _mapConfidentialRejection (error, request) {
    if (request.confidentiality !== 'basic' || error === null || typeof error !== 'object') return undefined

    const source = /** @type {any} */ (error)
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

    for (const key of ['method', 'path', 'status', 'correlationId', 'body', 'apiMessage']) {
      if (source[key] !== undefined) mapped[key] = source[key]
    }
    return mapped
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
    if (Array.isArray(request.appFees) && request.appFees.length > 0 && /fee/i.test(message) &&
      !/too low|too small|minimum/i.test(message)) {
      const total = request.appFees.reduce((sum, appFee) => sum + appFee.fee, 0)
      text = `1Click rejected the 'appFees' (total ${total} bps; the module allows at most ${MAX_KEYLESS_APP_FEE_BPS} bps keyless and ${MAX_TOTAL_FEE_BPS} bps with a key): ${message}`
    } else if (/deposit\s*mode/i.test(message)) {
      // The module sends deposits without a memo ('SIMPLE', the API default); origins that
      // accept only MEMO deposits are rejected with "Incorrect depositMode".
      text = `1Click needs a memo deposit (depositMode MEMO) for ${pair}; memo deposit chains are not supported as a source by this module: ${message}`
    } else if (/refund/i.test(message)) {
      text = `1Click rejected the refund address '${request.refundTo}' for '${context.sourceChain}': ${message}`
    } else if (/recipient/i.test(message)) {
      text = `1Click rejected the recipient '${request.recipient}': it must be a valid address on '${context.destinationChain}' (${message})`
    } else if (/too low|too small|minimum|at least/i.test(message)) {
      text = `The amount is too low for ${pair}: ${message}`
    } else if (/^\s*failed to get quote\.?\s*$/i.test(message)) {
      // 1Click's generic answer, seen live for amounts below the route minimum (1 unit of USDC).
      text = `1Click returned no quote for ${pair}. The amount may be below the route minimum, or the pair may not be supported; try a larger amount: ${message}`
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
   * @param {{ originToken: OneClickToken }} context - The quote context.
   * @param {string} to - The deposit (or placeholder) address.
   * @param {bigint} amount - The deposit amount.
   * @param {string} [memo] - The deposit memo (native TON only, sent as a text comment).
   * @returns {Promise<bigint | undefined>} The fee, in the source chain's native base units.
   */
  async _estimateNetworkFee (context, to, amount, memo) {
    const account = /** @type {any} */ (this._account)
    if (!account) return undefined

    let quote
    if (isNativeToken(context.originToken)) {
      if (typeof account.quoteSendTransaction !== 'function') return undefined
      quote = await account.quoteSendTransaction(memo === undefined ? { to, value: amount } : { to, value: amount, body: memo })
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
   * A deposit memo is attached as the TON text comment ('body'); any other memo was refused
   * before (D11).
   *
   * @private
   * @param {QuoteContext} context - The quote context.
   * @param {any} response - The verified quote response.
   * @param {string} depositAddress - The deposit address.
   * @param {string | undefined} depositMemo - The deposit memo.
   * @param {bigint} amount - The deposit amount (always the quoted amountIn).
   * @returns {Promise<{ hash?: string, fee?: bigint }>} The wallet's result.
   */
  async _sendDeposit (context, response, depositAddress, depositMemo, amount) {
    const account = /** @type {any} */ (this._account)

    if (isNativeToken(context.originToken)) {
      if (depositMemo !== undefined) {
        this._checkMemoSupport(context, depositMemo)
        return account.sendTransaction({ to: depositAddress, value: amount, body: depositMemo })
      }
      return account.sendTransaction({ to: depositAddress, value: amount })
    }

    if (depositMemo !== undefined) this._checkMemoSupport(context, depositMemo)

    if (typeof account.transfer !== 'function') {
      throw new AccountRequiredError('swidge() of a token requires an account that supports transfer().')
    }

    return account.transfer({ token: context.originToken.contractAddress, recipient: depositAddress, amount })
  }

  /**
   * Builds the itemised fees: the deposit's network fee estimate, the 1Click withdrawal fee
   * and each app fee as requested.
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
      const { profile, inSource, feeToken } = this._feeSource(context)
      const nativeAsset = context.snapshot.getNative(context.sourceChain)?.assetId ?? 'native'

      let token = nativeAsset
      let description = 'Estimated network fee of the deposit.'

      if (profile.feeMode === 'sponsored') {
        description = 'Estimated network fee of the deposit, paid by a sponsor.'
      } else if (profile.feeMode === 'token') {
        const address = inSource ? context.originToken.contractAddress : feeToken
        const listed = address === undefined ? undefined : this._findSourceToken(context, address)
        token = listed?.assetId ?? address ?? 'unknown'
        description = `Estimated network fee of the deposit, paid in ${listed?.symbol ?? address ?? 'a fee token'}.`
      }

      fees.push({ type: 'network', amount: networkFee, token, chain: context.sourceChain, included: false, description })
    }

    if (isIntegerString(response.quote.withdrawFee)) {
      fees.push({
        type: 'protocol',
        amount: BigInt(response.quote.withdrawFee),
        token: context.destinationToken.assetId,
        chain: context.destinationChain,
        included: true,
        description: '1Click withdrawal fee.'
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
        description: `App fee of ${appFee.fee} bps for ${appFee.recipient}.`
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
    if (fee.amount === 0n) return 0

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
