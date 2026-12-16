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
  OneClickApiError,
  OneClickRequestError,
  QuoteAlreadyUsedError,
  QuoteExpiredError,
  QuoteVerificationErrorReason,
  WaitAbortedError,
  balanceErrorReason,
  copyApiDetails,
  errorClassNames
} from './errors.js'
import { buildReferral, validateAppFees } from './referral.js'
import { DEFAULT_QUOTE_SIGNING_PUBLIC_KEY, isValidPublicKey } from './quote-signature.js'
import {
  echoedAppFees,
  isIntegerString,
  mapConfidentialRejection,
  mapQuoteRejection,
  quoteError,
  verifyQuoteResponse
} from './quote-verification.js'
import { buildFees, checkFeeCaps, feeSource, tokenSymbol } from './fees.js'
import { toStatusResult } from './status.js'
import { isValidAddress } from './addresses.js'
import { isDepositUsed, markDepositUsed } from './deposit-registry.js'
import { getAccountFeeProfile } from './account-types.js'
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
/** @typedef {import('@tetherto/wdk-wallet').Transaction} Transaction */

/** @typedef {import('@tetherto/wdk-wallet/protocols').SwidgeCommonOptions} SwidgeCommonOptions */
/** @typedef {import('@tetherto/wdk-wallet/protocols').SwidgeExactInOptions} SwidgeExactInOptions */
/** @typedef {import('@tetherto/wdk-wallet/protocols').SwidgeExactOutOptions} SwidgeExactOutOptions */
/** @typedef {import('@tetherto/wdk-wallet/protocols').SwidgeFee} SwidgeFee */
/** @typedef {import('@tetherto/wdk-wallet/protocols').SwidgeQuote} SwidgeQuote */
/** @typedef {import('@tetherto/wdk-wallet/protocols').SwidgeResult} SwidgeResult */
/** @typedef {import('@tetherto/wdk-wallet/protocols').SwidgeProtocolConfig} SwidgeProtocolConfig */
/** @typedef {import('@tetherto/wdk-wallet/protocols').SwidgeStatusOptions} SwidgeStatusOptions */
/** @typedef {import('@tetherto/wdk-wallet/protocols').SwidgeStatusResult} SwidgeStatusResult */
/** @typedef {import('@tetherto/wdk-wallet/protocols').SwidgeSupportedChain} SwidgeSupportedChain */
/** @typedef {import('@tetherto/wdk-wallet/protocols').SwidgeSupportedToken} SwidgeSupportedToken */
/** @typedef {import('@tetherto/wdk-wallet/protocols').SwidgeSupportedTokensOptions} SwidgeSupportedTokensOptions */

/** @typedef {import('./one-click-client.js').OneClickToken} OneClickToken */
/** @typedef {import('./token-registry.js').TokenSnapshot} TokenSnapshot */
/** @typedef {import('./token-registry.js').CacheScope} CacheScope */
/** @typedef {import('./fees.js').FeeCaps} FeeCaps */

/**
 * An app fee charged on a swidge, as sent to and returned by 1Click.
 *
 * @typedef {Object} AppFee
 * @property {string} recipient - The NEAR Intents account that receives the fee.
 * @property {number} fee - The fee, in basis points of the input amount (an integer from 0).
 */

/**
 * An app fee to charge on every swidge, as configured.
 *
 * @typedef {Object} AppFeeOption
 * @property {string} recipient - The NEAR Intents account that receives the fee (not blank).
 * @property {number | bigint} fee - The fee, in basis points of the input amount (an integer from 0).
 */

/**
 * The body of a 1Click quote request (POST /v0/quote).
 *
 * @typedef {Object} OneClickQuoteRequest
 * @property {boolean} dry - True for a dry quote, which creates no deposit address.
 * @property {NearIntentsSwapType} swapType - The 1Click swap type.
 * @property {number} slippageTolerance - The slippage tolerance, in basis points.
 * @property {string} originAsset - The 1Click asset id of the input token.
 * @property {'ORIGIN_CHAIN'} depositType - Where the deposit is made: always the source chain.
 * @property {string} destinationAsset - The 1Click asset id of the output token.
 * @property {string} amount - The amount, in base units, as a decimal string: the input for exact-in and flex-input swaps, the output for exact-out swaps.
 * @property {string} refundTo - The address on the source chain that receives refunds.
 * @property {'ORIGIN_CHAIN'} refundType - Where refunds are paid: always the source chain.
 * @property {string} recipient - The address on the destination chain that receives the output.
 * @property {'DESTINATION_CHAIN'} recipientType - Where the output is paid: always the destination chain.
 * @property {string} deadline - When the deposit address stops accepting deposits (ISO 8601).
 * @property {string} referral - The referral tag: 'tether-wdk' or '<appname>-tether-wdk'.
 * @property {NearIntentsConfidentiality} confidentiality - The confidentiality mode of the swap.
 * @property {AppFee[]} [appFees] - The app fees, if any are configured.
 * @property {number} [quoteWaitingTimeMs] - How long 1Click waits for solver quotes, in ms, if configured.
 * @property {'SIMPLE' | 'MEMO'} [depositMode] - The deposit mode, as 1Click echoes it ('SIMPLE' when the request has none).
 * @see https://docs.near-intents.org/integration/distribution-channels/1click-api/swap-types
 */

/**
 * The quote part of a 1Click quote response. Amounts are decimal strings in base units.
 *
 * @typedef {Object} OneClickQuote
 * @property {string} amountIn - The input amount (for exact-out swaps, the max. input).
 * @property {string} amountInFormatted - The input amount in whole tokens.
 * @property {string} amountInUsd - The input amount in USD.
 * @property {string} minAmountIn - The smallest deposit 1Click swaps.
 * @property {string} amountOut - The quoted output amount.
 * @property {string} amountOutFormatted - The quoted output amount in whole tokens.
 * @property {string} amountOutUsd - The quoted output amount in USD.
 * @property {string} minAmountOut - The output guaranteed after slippage.
 * @property {number} timeEstimate - The estimated duration of the swap, in seconds.
 * @property {string} [depositAddress] - The one-time deposit address (live quotes only).
 * @property {string} [depositMemo] - The memo the deposit must carry, on chains that need one.
 * @property {string} [deadline] - When the deposit address stops accepting deposits (ISO 8601, live quotes only).
 * @property {string} [timeWhenInactive] - When the deposit address becomes inactive (ISO 8601, live quotes only).
 * @property {string} [refundFee] - The fee 1Click charges on a refund.
 * @property {string} [withdrawFee] - The fee 1Click charges to pay out the output.
 */

/**
 * A 1Click quote response (POST /v0/quote), signed by 1Click.
 *
 * @typedef {Object} OneClickQuoteResponse
 * @property {string} correlationId - The 1Click correlation id, for support requests.
 * @property {string} timestamp - When 1Click issued the quote (ISO 8601); part of the signed message.
 * @property {string} signature - The 1Click signature of the quote ('ed25519:<base58>').
 * @property {OneClickQuoteRequest} quoteRequest - The request, as 1Click echoes it.
 * @property {OneClickQuote} quote - The quoted amounts, deposit address, deadline and fees.
 * @see https://docs.near-intents.org/integration/distribution-channels/1click-api/verify-quote-signature
 */

/**
 * A function that fetches a 1Click quote on the integrator's backend: it receives the complete
 * quote request body built by the module and resolves with the 1Click quote response, unchanged.
 *
 * @callback QuoteProvider
 * @param {OneClickQuoteRequest} request - The quote request body, with the referral set.
 * @returns {Promise<OneClickQuoteResponse>} The 1Click quote response, as 1Click returned it.
 */

/**
 * A function called with every status that waitForCompletion polls.
 *
 * @callback SwidgeStatusListener
 * @param {NearIntentsSwidgeStatusResult} status - The status returned by the latest poll.
 * @returns {void} Nothing; a thrown error stops the wait with that error.
 */

/**
 * The configuration of the NEAR Intents swidge protocol.
 *
 * @typedef {Object} NearIntentsSwidgeProtocolConfig
 * @property {string} [apiKey] - The 1Click partner key (JWT), sent as 'X-API-Key'.
 * @property {string} [baseUrl] - The 1Click API base url, e.g. the integrator's proxy that adds the key (default: 'https://1click.chaindefuser.com').
 * @property {typeof fetch} [fetch] - The fetch function used for every 1Click request (default: the global fetch).
 * @property {QuoteProvider} [quoteProvider] - Fetches quotes on the integrator's backend instead of the 1Click API; status, token and deposit-submit requests still go to the 1Click API.
 * @property {string} [appName] - The integrator's app name: the 1Click referral becomes '<appname>-tether-wdk' (default referral: 'tether-wdk').
 * @property {AppFeeOption[]} [appFees] - The app fees charged on every swidge; in total at most 475 bps keyless and 500 bps with 'apiKey', 'baseUrl' or 'quoteProvider'.
 * @property {string | number} [fromChain] - The source chain: a WDK blockchain name ('arbitrum'), a 1Click chain id ('arb') or an EVM chain id (42161) (default: detected from the account).
 * @property {number} [defaultSlippage] - The slippage tolerance, as a decimal from 0 to below 1 (default: 0.01, i.e. 1%).
 * @property {number} [deadlineMs] - How long the deposit address of a live quote accepts deposits, in ms, a positive integer (default: 30 minutes; 2 hours for Bitcoin-family source chains).
 * @property {number} [quoteWaitingTimeMs] - How long 1Click waits for solver quotes, in ms, a non-negative integer (default: the 1Click default).
 * @property {boolean} [confidential] - True for confidential ('basic') swaps, false for public ones (default: true with 'apiKey', 'baseUrl' or 'quoteProvider', false otherwise).
 * @property {'EXACT_INPUT' | 'FLEX_INPUT'} [swapType] - The swap type of swidges with 'fromTokenAmount' (default: 'EXACT_INPUT').
 * @property {number} [timeoutMs] - The timeout of every 1Click request, in ms, a non-negative integer (default: 15000).
 * @property {number} [retries] - The max. number of retries of a failed GET request, a non-negative integer (default: 2).
 * @property {number} [retryDelayMs] - The base delay of the exponential retry backoff, in ms, a non-negative integer (default: 300).
 * @property {number} [tokenCacheTtlMs] - How long the 1Click token list is cached, in ms, a non-negative integer (default: 600000).
 * @property {number | bigint} [maxNetworkFeeBps] - The max. network fee of a swidge, in bps of the input amount (default: no cap).
 * @property {number | bigint} [maxProtocolFeeBps] - The max. protocol fee of a swidge, in bps of the input amount (default: no cap).
 * @property {string} [quoteSigningPublicKey] - The 1Click quote signing public key, 'ed25519:<base58>' (default: the key of the 1Click SDK).
 * @property {number} [maxQuoteAgeMs] - The max. age of a live quote when its deposit is sent, in ms, a positive integer (default: 120000).
 * @property {number} [maxAmountFeeMultiplier] - The multiple of the network fee estimate a max. send keeps for gas, from 1 to 100 (default: 1.5).
 * @see https://docs.near-intents.org/integration/distribution-channels/1click-api/authentication
 */

/**
 * The 1Click swap type: 'EXACT_INPUT' (exact input amount), 'EXACT_OUTPUT' (exact output
 * amount) or 'FLEX_INPUT' (any deposit from 'minAmountIn' up is swapped).
 *
 * @typedef {'EXACT_INPUT' | 'EXACT_OUTPUT' | 'FLEX_INPUT'} NearIntentsSwapType
 */

/**
 * The 1Click confidentiality mode of a swap: 'basic' (confidential settlement) or 'public'.
 *
 * @typedef {'basic' | 'public'} NearIntentsConfidentiality
 */

/**
 * What the 'hash' of a deposit identifies: an on-chain transaction, an ERC-4337 UserOperation,
 * or a Tron gas-free relay transfer.
 *
 * @typedef {'transaction' | 'user-operation' | 'gasfree-transfer'} DepositHashType
 */

/**
 * The NEAR Intents specific swidge options.
 *
 * @typedef {Object} NearIntentsSwidgeExtraOptions
 * @property {string | number} [fromChain] - The source chain, a WDK blockchain name, 1Click chain id or EVM chain id (default: the 'fromChain' configuration, else the chain detected from the account).
 * @property {NearIntentsSwapType} [swapType] - The 1Click swap type: 'FLEX_INPUT' needs 'fromTokenAmount'; 'EXACT_INPUT' and 'EXACT_OUTPUT' must match the amount option (default: 'EXACT_INPUT' or the 'swapType' configuration with 'fromTokenAmount', 'EXACT_OUTPUT' with 'toTokenAmount').
 * @property {boolean} [confidential] - True for a confidential ('basic') swap, false for a public one (default: the 'confidential' configuration).
 */

/**
 * The amount options of a max. send: the module computes the input amount with
 * {@link NearIntentsSwidgeProtocol#getMaxSwidgeAmount}.
 *
 * @typedef {Object} NearIntentsSwidgeMaxAmountOptions
 * @property {true} useMaxAmount - Spends the max. amount of 'fromToken'.
 * @property {never} [fromTokenAmount] - Not applicable: the max. amount is the input.
 * @property {never} [toTokenAmount] - Not applicable: a max. send is exact-in.
 */

/**
 * The options of a NEAR Intents swidge: the common base options, one amount option (exact-in,
 * exact-out or max. send) and the NEAR Intents specific options.
 *
 * @typedef {SwidgeCommonOptions & (SwidgeExactInOptions | SwidgeExactOutOptions | NearIntentsSwidgeMaxAmountOptions) & NearIntentsSwidgeExtraOptions} NearIntentsSwidgeOptions
 */

/**
 * The options of {@link NearIntentsSwidgeProtocol#getMaxSwidgeAmount}.
 *
 * @typedef {Object} MaxSwidgeAmountOptions
 * @property {string} fromToken - The source token: 'native', a contract address or a 1Click asset id.
 * @property {string | number} [fromChain] - The source chain (default: the 'fromChain' configuration, else the chain detected from the account).
 * @property {number} [feeMultiplier] - The multiple of the network fee estimate kept for gas, from 1 to 100 (default: the 'maxAmountFeeMultiplier' configuration, else 1.5).
 */

/**
 * The options of {@link NearIntentsSwidgeProtocol#waitForCompletion}.
 *
 * @typedef {Object} WaitForCompletionOptions
 * @property {number} [intervalMs] - The polling interval, in ms, a non-negative integer (default: 5000).
 * @property {number} [timeoutMs] - How long to wait for a final status, in ms, a non-negative integer (default: 3600000).
 * @property {AbortSignal} [signal] - A signal that stops the wait.
 * @property {number} [notFoundGraceMs] - How long an unknown swidge id counts as pending, in ms, a non-negative integer (default: 120000).
 * @property {boolean} [returnOnActionRequired] - True to return on 'action-required', false to keep polling until a final status (default: true).
 * @property {SwidgeStatusListener} [onStatus] - Called with every polled status.
 * @property {SwidgeStatusOptions} [statusOptions] - The chain hints passed to every getSwidgeStatus call.
 */

/**
 * A network fee estimate that is included in the quote's 'fees'.
 *
 * @typedef {Object} NetworkFeeEstimateAvailable
 * @property {true} available - The 'fees' have a 'network' entry.
 */

/**
 * A network fee estimate that is missing from the quote's 'fees'.
 *
 * @typedef {Object} NetworkFeeEstimateUnavailable
 * @property {false} available - The 'fees' have no 'network' entry.
 * @property {'INSUFFICIENT_BALANCE' | 'ESTIMATE_FAILED' | 'UNSUPPORTED'} reason - Why: the balance does not cover the simulated deposit ('INSUFFICIENT_BALANCE'), the wallet failed the estimate for another reason ('ESTIMATE_FAILED'), or no account is bound or the wallet returned no fee ('UNSUPPORTED').
 * @property {unknown} [cause] - The wallet's error, for 'INSUFFICIENT_BALANCE' and 'ESTIMATE_FAILED'.
 */

/**
 * The outcome of the network fee estimate of a quote.
 *
 * @typedef {NetworkFeeEstimateAvailable | NetworkFeeEstimateUnavailable} NetworkFeeEstimate
 */

/**
 * How the account pays the deposit's network fee: 'native' (the chain's gas token), 'token' (a
 * gasless account pays in a token) or 'sponsored' (a sponsor pays).
 *
 * @typedef {'native' | 'token' | 'sponsored'} NetworkFeeMode
 */

/**
 * The NEAR Intents specific fields of a swidge quote.
 *
 * @typedef {Object} NearIntentsSwidgeQuoteExtras
 * @property {bigint} minAmountIn - The smallest deposit 1Click swaps, in base units.
 * @property {NearIntentsSwapType} swapType - The 1Click swap type of the quote.
 * @property {boolean} confidential - True if the swap is confidential ('basic').
 * @property {NearIntentsConfidentiality} confidentiality - The 1Click confidentiality mode of the quote.
 * @property {NetworkFeeMode} networkFeeMode - How the account pays the deposit's network fee.
 * @property {AppFee[]} appFeesEchoed - The app fees as 1Click returned them in the quote (empty if none).
 * @property {NetworkFeeEstimate} networkFeeEstimate - Whether 'fees' includes the network fee of the deposit, and why not.
 * @property {string} [correlationId] - The 1Click correlation id, for support requests.
 * @see https://docs.near-intents.org/resources/fees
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
 * @property {string} depositAddress - The 1Click deposit address the input was sent to.
 * @property {string} [depositMemo] - The memo the deposit carried, if the quote had one.
 * @property {NearIntentsSwapType} swapType - The 1Click swap type of the quote.
 * @property {bigint} minAmountIn - The smallest deposit 1Click swaps, in base units; a smaller deposit is refunded.
 * @property {boolean} confidential - True if the swap is confidential ('basic').
 * @property {NearIntentsConfidentiality} confidentiality - The 1Click confidentiality mode of the quote.
 * @property {NetworkFeeMode} networkFeeMode - How the account paid the deposit's network fee.
 * @property {AppFee[]} appFeesEchoed - The app fees as 1Click returned them in the quote (empty if none).
 * @property {DepositHashType} hashType - What 'hash' identifies: an on-chain transaction, an ERC-4337 UserOperation or a Tron gas-free transfer.
 * @property {boolean} depositSubmitted - True if the deposit hash was reported to 1Click (POST /v0/deposit/submit).
 * @property {ProviderError | ValueError} [depositSubmitError] - Why the deposit hash was not reported, if it was not.
 * @property {string} [correlationId] - The 1Click correlation id, for support requests.
 * @property {string} quoteSignature - The 1Click signature of the quote.
 * @property {OneClickQuoteResponse} quoteResponse - The verified 1Click quote response.
 * @property {number} expiry - Unix timestamp (seconds) of the quote deadline; later deposits are refunded.
 * @property {number} [estimatedDuration] - The estimated duration of the swap after the deposit confirms, in seconds.
 * @property {boolean} requoted - True if a max. send was quoted again because the balance or gas no longer covered the first quote.
 * @property {bigint} [initialFromTokenAmount] - The input amount of the first quote, if the max. send was quoted again.
 */

/**
 * A NEAR Intents swidge result: the base swidge result plus the NEAR Intents specific fields.
 *
 * @typedef {SwidgeResult & NearIntentsSwidgeResultExtras} NearIntentsSwidgeResult
 */

/**
 * The action a swidge in the 'action-required' status needs: the deposit address received less
 * than the quote requires.
 *
 * @typedef {Object} NearIntentsActionRequired
 * @property {'INCOMPLETE_DEPOSIT'} reason - The deposit is incomplete.
 * @property {bigint} requiredAmount - The amount the deposit address must receive, in base units.
 * @property {bigint} depositedAmount - The amount the deposit address received so far, in base units.
 * @property {bigint} shortfall - The missing amount, in base units.
 * @property {number} [deadline] - Unix timestamp (seconds) by which the shortfall must arrive, if known.
 * @property {string} depositAddress - The 1Click deposit address the shortfall must be sent to.
 * @property {string} [depositMemo] - The memo the shortfall transfer must carry, if the quote had one.
 */

/**
 * The NEAR Intents specific fields of a swidge status.
 *
 * @typedef {Object} NearIntentsSwidgeStatusExtras
 * @property {string} rawStatus - The status as 1Click reported it, e.g. 'PENDING_DEPOSIT' or 'SUCCESS'.
 * @property {boolean} [derived] - True if 'status' is 'expired': a status the module derives from 'PENDING_DEPOSIT' and the quote deadline.
 * @property {string} [updatedAt] - When 1Click last updated the status (ISO 8601).
 * @property {string} [correlationId] - The 1Click correlation id, for support requests.
 * @property {NearIntentsSwapType} [swapType] - The 1Click swap type, if 1Click returned the quote.
 * @property {bigint} [minAmountIn] - The smallest deposit 1Click swaps, in base units, if 1Click returned the quote.
 * @property {bigint} [depositedAmount] - The amount the deposit address received, in base units, if 1Click reported it.
 * @property {bigint} [refundedAmount] - The amount refunded to the refund address, in base units, if 1Click reported it.
 * @property {string} [refundReason] - The 1Click refund reason, or 'DEPOSIT_BELOW_MIN_AMOUNT_IN' for a FLEX_INPUT deposit below 'minAmountIn' refunded without a reason.
 * @property {NearIntentsActionRequired} [actionRequired] - The action the swidge needs, if the status is 'action-required'.
 */

/**
 * A NEAR Intents swidge status: the base swidge status plus the NEAR Intents specific fields.
 *
 * @typedef {SwidgeStatusResult & NearIntentsSwidgeStatusExtras} NearIntentsSwidgeStatusResult
 */

/**
 * The NEAR Intents specific fields of a supported chain.
 *
 * @typedef {Object} NearIntentsSupportedChainExtras
 * @property {boolean} sourceSupported - True if the module can deposit from the chain (EVM chains, Bitcoin, Solana, TON, Tron, Aptos).
 */

/**
 * A chain listed by 1Click: the base supported chain plus the NEAR Intents specific fields.
 *
 * @typedef {SwidgeSupportedChain & NearIntentsSupportedChainExtras} NearIntentsSupportedChain
 */

/**
 * The NEAR Intents specific fields of a supported token.
 *
 * @typedef {Object} NearIntentsSupportedTokenExtras
 * @property {string} assetId - The 1Click asset id of the token.
 * @property {number} [priceUsd] - The USD price of one whole token, if 1Click has one.
 */

/**
 * A token listed by 1Click: the base supported token plus the NEAR Intents specific fields.
 *
 * @typedef {SwidgeSupportedToken & NearIntentsSupportedTokenExtras} NearIntentsSupportedToken
 */

/**
 * The options of a swidge with an explicit amount: the swidge options once a max. send has its
 * amount.
 *
 * @internal
 * @typedef {SwidgeCommonOptions & (SwidgeExactInOptions | SwidgeExactOutOptions) & NearIntentsSwidgeExtraOptions} ResolvedSwidgeOptions
 */

/**
 * A quote request body and its resolved chains, tokens and settings.
 *
 * @internal
 * @typedef {Object} QuoteRequestPlan
 * @property {OneClickQuoteRequest} request - The body to send to POST /v0/quote.
 * @property {QuoteContext} context - The resolved chains, tokens and settings of the request.
 */

/**
 * A live quote that passed every check before the deposit, or the balance shortfall that stopped
 * it before the live quote.
 *
 * @internal
 * @typedef {Object} PreparedDeposit
 * @property {QuoteContext} context - The resolved chains, tokens and settings of the request.
 * @property {bigint} amountIn - The input amount: the quoted amountIn, or the requested amount if the balance check stopped the quote.
 * @property {OneClickQuoteResponse} [response] - The verified live quote, unless the balance check stopped it.
 * @property {string} [depositAddress] - The quote's deposit address, unless the balance check stopped the quote.
 * @property {string} [depositMemo] - The quote's deposit memo, if it has one.
 * @property {bigint} [networkFee] - The network fee estimate of the deposit, if the wallet returned one.
 * @property {SwidgeFee[]} [fees] - The itemised fees, unless the balance check stopped the quote.
 * @property {number} [receivedAt] - When the live quote was received (ms since epoch), unless the balance check stopped the quote.
 * @property {SwidgeError} [shortfall] - The balance error, if the balances do not cover the deposit.
 */

/**
 * The resolved chains, tokens and settings of a quote request.
 *
 * @internal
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
const DEFAULT_MAX_QUOTE_AGE_MS = 120_000

/**
 * Default gas reserve of native max sends, as a multiple of the fee estimate.
 *
 * @internal
 */
const DEFAULT_MAX_AMOUNT_FEE_MULTIPLIER = 1.5

/** The smallest gas reserve multiplier of native max sends. */
const MIN_FEE_MULTIPLIER = 1

/** The largest gas reserve multiplier of native max sends. */
const MAX_FEE_MULTIPLIER = 100

/** Fee multipliers keep this many fractions of a unit (six decimal places). */
const FEE_MULTIPLIER_SCALE = 1_000_000

/** Basis points in one whole (100%). */
const BPS_PER_UNIT = 10_000

/** The default polling interval of waitForCompletion: 5 seconds. */
const DEFAULT_WAIT_INTERVAL_MS = 5_000

/** The default timeout of waitForCompletion: 1 hour. */
const DEFAULT_WAIT_TIMEOUT_MS = 60 * 60 * 1000

/** How long waitForCompletion counts a 404 as pending by default: 2 minutes. */
const DEFAULT_NOT_FOUND_GRACE_MS = 120_000

/** The statuses after which a swidge cannot change any more. */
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

/** The base64 prefixes of serialized TON cells, which a memo sent as a text comment must not start with. */
const TON_BOC_PREFIXES = ['te6c', 'aP9l', 'rMOn']

/** The errors the base `SwidgeProtocol.quoteSwidge` declares: the contract of quoteSwidge and getMaxSwidgeAmount. */
const QUOTE_CONTRACT = ['ReadOnlyAccountRequiredError', 'ValueError', 'InvalidTokenError', 'ProviderRequiredError', 'ProviderError', 'SwidgeError']

/** The errors the base `SwidgeProtocol.swidge` declares. */
const SWIDGE_CONTRACT = ['AccountRequiredError', 'DisposalError', 'ValueError', 'InvalidTokenError', 'ProviderRequiredError', 'ProviderError', 'SwidgeError', 'MaximumFeeExceededError']

/** The errors both quoteSwidge and swidge declare: the contract of a quote request. */
const QUOTE_REQUEST_CONTRACT = QUOTE_CONTRACT.filter(name => SWIDGE_CONTRACT.includes(name))

/** The separator between the deposit address and the memo in a swidge id. */
const ID_MEMO_SEPARATOR = '#'

/**
 * The token cache scope of the global fetch function.
 *
 * @type {Record<string, never>}
 */
const GLOBAL_FETCH_SCOPE = {}

/** Milliseconds per second. */
const MS_PER_SECOND = 1000

/**
 * An EVM wallet account, as far as source chain detection reads it: its ethers provider.
 *
 * @internal
 * @typedef {Object} EvmProviderAccount
 * @property {EvmNetworkProvider} [_provider] - The account's provider, if it has one.
 */

/**
 * The source and destination chains of a swidge status, where known.
 *
 * @internal
 * @typedef {Object} StatusChains
 * @property {string | number} [from] - The chain of the source transactions.
 * @property {string | number} [to] - The chain of the destination transactions.
 */

/**
 * The source chain and token of a max. amount.
 *
 * @internal
 * @typedef {Object} MaxAmountContext
 * @property {string} sourceChain - The 1Click source chain id.
 * @property {OneClickToken} originToken - The 1Click token to send.
 * @property {TokenSnapshot} snapshot - The 1Click token list snapshot the token was resolved from.
 */

/**
 * The wallet's result of a deposit send.
 *
 * @internal
 * @typedef {Object} DepositSendResult
 * @property {string} [hash] - The hash the wallet returned: a transaction hash, a UserOperation hash or a gas-free transfer id.
 * @property {bigint} [fee] - The fee the wallet charged, if it returned one.
 */

/**
 * A gasless wallet account that can read the balance of its paymaster token.
 *
 * @internal
 * @typedef {Object} PaymasterAccount
 * @property {() => Promise<bigint>} [getPaymasterTokenBalance] - Returns the paymaster token balance, in base units, if the account has a paymaster.
 */

/**
 * The network of an ethers provider, as far as source chain detection reads it.
 *
 * @internal
 * @typedef {Object} EvmNetwork
 * @property {bigint | number} chainId - The EVM chain id of the network.
 */

/**
 * The part of an ethers provider that source chain detection uses.
 *
 * @internal
 * @typedef {Object} EvmNetworkProvider
 * @property {() => Promise<EvmNetwork>} getNetwork - Returns the network of the provider, with its EVM chain id.
 */

/**
 * Returns the message of a thrown value, for error messages.
 *
 * @param {unknown} error - The thrown value whose message is put into a new error message.
 * @returns {string} Its 'message' if it has a string one, else the value as a string.
 */
function errorMessage (error) {
  const message = /** @type {{ message?: unknown } | null | undefined} */ (error)?.message
  return typeof message === 'string' ? message : String(error)
}

/**
 * The parts of a swidge id.
 *
 * @internal
 * @typedef {Object} SwidgeIdParts
 * @property {string} depositAddress - The 1Click deposit address.
 * @property {string} [depositMemo] - The deposit memo, if the id has one.
 */

/**
 * Converts an ISO date to a unix timestamp in seconds.
 *
 * @param {string} [iso] - An ISO date.
 * @returns {number | undefined} The date as unix seconds, or undefined if it is missing or not a valid date.
 */
function toUnixSeconds (iso) {
  if (typeof iso !== 'string') return undefined
  const ms = Date.parse(iso)
  return Number.isFinite(ms) ? Math.floor(ms / MS_PER_SECOND) : undefined
}

/**
 * Validates an amount option and converts it to a bigint.
 *
 * @param {number | bigint} value - An amount in base units.
 * @param {string} name - The option name, for errors.
 * @returns {bigint} The amount, as a bigint.
 * @throws {ValueError} If the amount is a number that is not a safe integer.
 * @throws {ValueError} If the amount is not greater than zero.
 */
function toPositiveBigInt (value, name) {
  if (typeof value === 'number' && !Number.isSafeInteger(value)) {
    throw new ValueError(`The '${name}' option must be an integer amount in base units (bigint or safe integer).`)
  }

  const amount = BigInt(value)
  if (amount <= 0n) throw new ValueError(`The '${name}' option must be greater than zero.`)
  return amount
}

/**
 * Validates a fee cap option and converts it to a number.
 *
 * @param {number | bigint | undefined} value - A fee cap in bps, or undefined for no cap.
 * @param {string} name - The option name, for errors.
 * @returns {number | undefined} The cap in bps, or undefined if no cap is set.
 * @throws {ValueError} If the cap is not a finite, non-negative number.
 */
function toFeeCap (value, name) {
  if (value === undefined) return undefined
  const cap = Number(value)
  if (!Number.isFinite(cap) || cap < 0) {
    throw new ValueError(`The '${name}' option must be a non-negative number of basis points.`)
  }
  return cap
}

/**
 * Validates a fee multiplier option.
 *
 * @param {number} value - A fee multiplier.
 * @param {string} name - The option name, for errors.
 * @returns {number} The multiplier, unchanged.
 * @throws {ValueError} If the multiplier is not between 1 and 100.
 */
function toFeeMultiplier (value, name) {
  if (!(value >= MIN_FEE_MULTIPLIER && value <= MAX_FEE_MULTIPLIER)) {
    throw new ValueError(`The '${name}' option must be a number between ${MIN_FEE_MULTIPLIER} and ${MAX_FEE_MULTIPLIER}.`)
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
  const scale = BigInt(FEE_MULTIPLIER_SCALE)
  return (fee * BigInt(Math.round(multiplier * FEE_MULTIPLIER_SCALE)) + scale - 1n) / scale
}

/**
 * Sleeps, waking up early when the signal aborts.
 *
 * @param {number} ms - The delay, in ms.
 * @param {AbortSignal} [signal] - A signal that ends the sleep early when it aborts.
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
function encodeSwidgeId (depositAddress, depositMemo) {
  return depositMemo ? `${depositAddress}${ID_MEMO_SEPARATOR}${depositMemo}` : depositAddress
}

/**
 * Decodes a swidge id into deposit address and memo.
 *
 * @internal
 * @param {string} id - The swidge id: the deposit address, or '<address>#<memo>'.
 * @returns {SwidgeIdParts} The deposit address and, if the id has one, the memo.
 * @throws {ValueError} If the id is empty or blank.
 * @throws {ValueError} If the id has a memo separator with an empty address or memo.
 */
function decodeSwidgeId (id) {
  if (id.trim() === '') {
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
 * The WDK swidge protocol for NEAR Intents (1Click API): swaps and bridges between any pair of
 * assets 1Click supports. A swidge requests a live quote, sends the quoted input to the quote's
 * one-time deposit address with the bound account, and reports the deposit to 1Click; 1Click
 * settles the swap and pays out on the destination chain.
 *
 * Source chains: the EVM chains 1Click lists, Bitcoin, Solana, TON, Tron and Aptos.
 * Destination chains: every chain 1Click lists.
 */
export default class NearIntentsSwidgeProtocol extends SwidgeProtocol {
  /**
   * Creates a new swidge protocol without binding it to a wallet account. Discovery, status and
   * quotes with explicit 'fromChain', 'recipient' and 'refundAddress' options work without one.
   *
   * @overload
   * @param {undefined} [account] - The wallet account to use to interact with the protocol.
   * @param {NearIntentsSwidgeProtocolConfig} [config] - The NEAR Intents protocol configuration.
   * @throws {ValueError} If a configuration value is out of range or malformed.
   */

  /**
   * Creates a new read-only swidge protocol. Quotes, status and discovery work with it.
   *
   * @overload
   * @param {IWalletAccountReadOnly} account - The wallet account to use to interact with the protocol.
   * @param {NearIntentsSwidgeProtocolConfig} [config] - The NEAR Intents protocol configuration.
   * @throws {ValueError} If a configuration value is out of range or malformed.
   */

  /**
   * Creates a new swidge protocol.
   *
   * @overload
   * @param {IWalletAccount} account - The wallet account to use to interact with the protocol.
   * @param {NearIntentsSwidgeProtocolConfig} [config] - The NEAR Intents protocol configuration.
   * @throws {ValueError} If a configuration value is out of range or malformed.
   */
  constructor (account, config = {}) {
    // The API key never reaches this._config: it lives only in the client's private field.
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
     * @private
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

    /**
     * The 1Click referral tag sent with every quote ('tether-wdk' or '<appname>-tether-wdk').
     *
     * @private
     * @type {string}
     */
    this._referral = buildReferral(config.appName)

    /**
     * True if an authenticated path to 1Click is configured: an API key, a proxy base url or a
     * quote provider (a custom fetch alone is not one).
     *
     * @private
     * @type {boolean}
     */
    this._authenticated = (typeof apiKey === 'string' && apiKey !== '') ||
      config.baseUrl !== undefined || config.quoteProvider !== undefined

    /**
     * The validated app fees, or undefined if none are configured.
     *
     * @private
     * @type {AppFee[] | undefined}
     */
    this._appFees = validateAppFees(config.appFees, this._authenticated)

    if (config.defaultSlippage !== undefined) this._toSlippageBps(config.defaultSlippage, 'defaultSlippage')

    for (const name of /** @type {const} */ (['deadlineMs', 'quoteWaitingTimeMs', 'tokenCacheTtlMs'])) {
      const value = config[name]
      if (value !== undefined && (!Number.isSafeInteger(value) || value < 0 || (name === 'deadlineMs' && value === 0))) {
        throw new ValueError(`The '${name}' option must be a ${name === 'deadlineMs' ? 'positive' : 'non-negative'} integer (ms).`)
      }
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
     * @private
     * @type {string}
     */
    this._quoteSigningPublicKey = config.quoteSigningPublicKey ?? DEFAULT_QUOTE_SIGNING_PUBLIC_KEY

    /**
     * The token cache scope: the configured fetch function, or a shared scope for the global fetch.
     *
     * @private
     * @type {CacheScope}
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
   * The quote is a dry 1Click quote: no deposit address is created. The quote's signature and
   * echoed request are verified. The network fee of the deposit is estimated with the bound
   * account; a quote needs no balance: if the estimate fails (e.g. an unfunded wallet cannot
   * simulate the transfer), the quote has no network fee and 'networkFeeEstimate' says why.
   * Without 'apiKey', 'baseUrl' or 'quoteProvider', quotes are keyless and public only. The
   * quote request is never retried.
   *
   * @example
   * const quote = await protocol.quoteSwidge({
   *   fromToken: '0xdAC17F958D2ee523a2206206994597C13D831ec7', // USDT on Ethereum
   *   toToken: '0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9', // USDT0 on Arbitrum
   *   toChain: 'arbitrum',
   *   fromTokenAmount: 10_000_000n
   * })
   * @param {NearIntentsSwidgeOptions} options - The tokens, chains and amount (exact-in, exact-out or max. send) to quote, and the optional recipient, refund address, slippage, min. output, swap type and confidentiality.
   * @returns {Promise<NearIntentsSwidgeQuote>} The quoted swidge details.
   * @throws {ReadOnlyAccountRequiredError} If no account is bound and the 'refundAddress' option is missing.
   * @throws {ReadOnlyAccountRequiredError} If 'useMaxAmount' is set and no account is bound.
   * @throws {ValueError} If the swidge options are not valid (including recipient and refund address formats).
   * @throws {OneClickRequestError} If 1Click rejects the request (unsupported pair, amount too low, invalid recipient).
   * @throws {InvalidTokenError} If the from or to token is not supported by 1Click on its chain.
   * @throws {QuoteVerificationError} If the quote is malformed (reason INVALID_RESPONSE), its signature is invalid (INVALID_SIGNATURE) or it does not match the request (QUOTE_MISMATCH).
   * @throws {ConfidentialSwapError} If 1Click refuses a confidential quote.
   * @throws {ProviderError} If the 1Click API (or the quote provider) fails.
   * @throws {ProviderError} If an EVM account's provider fails to return its chain id (reason CHAIN_ID_READ_FAILED).
   * @throws {ProviderError} If the wallet fails the fee estimate with a provider error, which is passed through unchanged.
   * @throws {ProviderError} If 'useMaxAmount' is set and the wallet fails to read the balance (reason BALANCE_READ_FAILED) or to estimate the gas reserve (NETWORK_FEE_ESTIMATE_FAILED); the wallet's error is the 'cause'.
   * @throws {ProviderRequiredError} If the wallet account is not connected to a provider (the wallet's error, passed through unchanged).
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
        // A failure the quote contract declares (e.g. a provider outage) is not a missing
        // balance: it is thrown. Unfunded-wallet failures (reverts, transaction or transfer
        // errors) leave the quote without the network fee.
        if (names.has('WdkError') && QUOTE_CONTRACT.some(name => names.has(name))) throw error
        networkFeeEstimate = {
          available: false,
          reason: balanceErrorReason(error, isNativeToken(context.originToken)) ? 'INSUFFICIENT_BALANCE' : 'ESTIMATE_FAILED',
          cause: error
        }
      }
    }

    return {
      fromTokenAmount: amountIn,
      toTokenAmount: BigInt(response.quote.amountOut),
      toTokenAmountMin: BigInt(response.quote.minAmountOut),
      fees: buildFees(this._account, context, response, networkFee, this._appFees),
      estimatedDuration: typeof response.quote.timeEstimate === 'number' ? response.quote.timeEstimate : undefined,
      expiry: toUnixSeconds(response.quote.deadline ?? request.deadline),
      minAmountIn: isIntegerString(response.quote.minAmountIn) ? BigInt(response.quote.minAmountIn) : amountIn,
      swapType: context.swapType,
      confidential: context.confidential,
      confidentiality: request.confidentiality,
      networkFeeMode: getAccountFeeProfile(this._account).feeMode,
      appFeesEchoed: echoedAppFees(response),
      networkFeeEstimate,
      correlationId: typeof response.correlationId === 'string' ? response.correlationId : undefined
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
   * The balance is checked before the live quote, so an account that cannot pay gets no deposit
   * address. Only an on-chain transaction hash ('hashType' 'transaction') is reported to 1Click
   * and listed in 'transactions'. Without 'apiKey', 'baseUrl' or 'quoteProvider', quotes are
   * keyless and public only. The quote and deposit-submit requests are never retried.
   *
   * @param {NearIntentsSwidgeOptions} options - The tokens, chains and amount (exact-in, exact-out or max. send) to swidge, and the optional recipient, refund address, slippage, min. output, swap type and confidentiality.
   * @param {SwidgeProtocolConfig} [config] - Optional fee caps for this call (maxNetworkFeeBps, maxProtocolFeeBps).
   * @returns {Promise<NearIntentsSwidgeResult>} The swidge execution result.
   * @throws {AccountRequiredError} If no account able to send transactions is bound.
   * @throws {DisposalError} If the account has been disposed: checked before any quote when the account exposes 'disposed', otherwise the wallet's error is passed through unchanged.
   * @throws {ValueError} If the swidge options are not valid.
   * @throws {ValueError} If the deposit needs a memo the account cannot attach.
   * @throws {OneClickRequestError} If 1Click rejects the request (unsupported pair, amount too low, invalid recipient).
   * @throws {InvalidTokenError} If the from or to token is not supported by 1Click on its chain.
   * @throws {QuoteVerificationError} If the quote is malformed (reason INVALID_RESPONSE), its signature is invalid (INVALID_SIGNATURE), it does not match the request (QUOTE_MISMATCH) or its deposit address is not valid (INVALID_DEPOSIT_ADDRESS).
   * @throws {ConfidentialSwapError} If 1Click refuses a confidential quote.
   * @throws {QuoteExpiredError} If the quote is past its deadline or older than 'maxQuoteAgeMs'; request a new quote.
   * @throws {QuoteAlreadyUsedError} If a deposit was already sent to the quote's deposit address in this process.
   * @throws {ProviderError} If the 1Click API (or the quote provider) fails.
   * @throws {ProviderError} If an EVM account's provider fails to return its chain id (reason CHAIN_ID_READ_FAILED).
   * @throws {ProviderError} If the deposit send fails with an error that does not tell whether it was broadcast (reason DEPOSIT_OUTCOME_UNKNOWN); 'id' and 'depositAddress' are set, check getSwidgeStatus before a new quote.
   * @throws {ProviderRequiredError} If the wallet account is not connected to a provider (the wallet's error, passed through unchanged).
   * @throws {SwidgeError} If the swidge fails with an error: the quoted minimum output is below 'minAmountOut' (COULD_NOT_MET_THRESHOLD), the token balance does not cover the input (INSUFFICIENT_TOKEN_BALANCE), the native balance does not cover the input and gas (INSUFFICIENT_BALANCE), a wallet policy denies a wallet call (POLICY_VIOLATION), or the wallet fails a fee estimate or the deposit send with a transaction or transfer error (NETWORK_FEE_ESTIMATE_FAILED, DEPOSIT_SEND_FAILED). The wallet's error is the 'cause'; after the deposit send, 'id' and 'depositAddress' are set.
   * @throws {ProviderError} If the wallet fails to read a balance (reason BALANCE_READ_FAILED) or to estimate the deposit's network fee (NETWORK_FEE_ESTIMATE_FAILED) with an error that is not a WDK error; the original error is the 'cause'. WDK errors of the wallet that the base swidge contract declares pass through unchanged.
   * @throws {MaximumFeeExceededError} Only when a fee cap is set ('maxNetworkFeeBps' or 'maxProtocolFeeBps', per call or in the configuration): if the capped fee exceeds it.
   * @throws {MaximumFeeExceededError} Only when a fee cap is set: if a capped fee in another token than the input cannot be priced (1Click has no USD price for it).
   * @throws {MaximumFeeExceededError} Only when 'maxNetworkFeeBps' is set: if the wallet returns no network fee estimate to check it against.
   * @throws {MaximumFeeExceededError} If the wallet's own fee cap refuses the deposit (the wallet's error, passed through unchanged).
   */
  async swidge (options, config = {}) {
    if (!this._account || typeof this._account.sendTransaction !== 'function') {
      throw new AccountRequiredError('swidge() requires a wallet account that can send transactions (not read-only).')
    }

    // A disposed account can still read its address and balances, but cannot sign: refuse
    // before a live quote creates a deposit address.
    if (/** @type {{ disposed?: boolean }} */ (this._account).disposed === true) {
      throw new DisposalError('The account has been disposed. Nothing was sent.')
    }

    const caps = {
      maxNetworkFeeBps: toFeeCap(config.maxNetworkFeeBps, 'maxNetworkFeeBps') ?? toFeeCap(this._config.maxNetworkFeeBps, 'maxNetworkFeeBps'),
      maxProtocolFeeBps: toFeeCap(config.maxProtocolFeeBps, 'maxProtocolFeeBps') ?? toFeeCap(this._config.maxProtocolFeeBps, 'maxProtocolFeeBps')
    }

    const resolved = await this._resolveAmountOptions(options)
    const useMax = options.useMaxAmount === true

    let prepared = await this._prepareDeposit(resolved, caps)
    let initialFromTokenAmount

    if (prepared.shortfall !== undefined) {
      if (!useMax) throw prepared.shortfall

      // A max send whose balance or gas moved since the max was computed is requoted once,
      // with the max recomputed from the fresh balance and the fee estimate of the real deposit.
      initialFromTokenAmount = prepared.amountIn
      const max = await this._computeMaxAmount(prepared.context, prepared.networkFee)
      if (max <= 0n || max >= prepared.amountIn) throw prepared.shortfall

      prepared = await this._prepareDeposit({ ...resolved, fromTokenAmount: max }, caps)
      if (prepared.shortfall !== undefined) throw prepared.shortfall
    }

    const { context, response, depositAddress, depositMemo, amountIn, fees, receivedAt } = prepared
    const quote = response.quote

    // Checked again right before sending; balance and fee checks take time.
    this._checkQuoteFreshness(response, receivedAt)

    // One quote, one send, across every protocol instance of the process. Checked and
    // recorded synchronously, right before the send.
    const depositId = encodeSwidgeId(depositAddress, depositMemo)
    if (!markDepositUsed(depositId, Date.parse(quote.deadline))) throw this._alreadyUsedError(depositAddress, response)

    const profile = getAccountFeeProfile(this._account)
    let deposit
    try {
      deposit = await this._sendDeposit(context, depositAddress, depositMemo, amountIn)
    } catch (error) {
      throw this._wrapSendError(error, context, depositId, depositAddress)
    }
    const hash = typeof deposit?.hash === 'string' && deposit.hash !== '' ? deposit.hash : undefined
    const chainHash = profile.hashType === 'transaction' ? hash : undefined

    // A failed deposit report never fails the swidge, and never loses the hash or address.
    let depositSubmitted = false
    /** @type {ProviderError | ValueError | undefined} */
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
        depositSubmitError = /** @type {ProviderError | ValueError} */ (error)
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
      appFeesEchoed: echoedAppFees(response),
      depositSubmitted,
      depositSubmitError,
      correlationId: typeof response.correlationId === 'string' ? response.correlationId : undefined,
      quoteSignature: response.signature,
      quoteResponse: response,
      expiry: Math.floor(Date.parse(/** @type {string} */ (quote.deadline)) / MS_PER_SECOND),
      estimatedDuration: typeof quote.timeEstimate === 'number' ? quote.timeEstimate : undefined,
      requoted: initialFromTokenAmount !== undefined,
      initialFromTokenAmount
    }
  }

  /**
   * Computes the max. amount of a token the bound account can swidge. When the network fee is
   * paid from that token (native gas on a native send, or a gasless account paying its fee in
   * the same token), it is the balance minus the fee estimate times the fee multiplier, never
   * negative; otherwise it is the full balance. Works with read-only accounts.
   *
   * @param {MaxSwidgeAmountOptions} options - The source token, and optionally the source chain and fee multiplier.
   * @returns {Promise<bigint>} The max. amount, in base units.
   * @throws {ReadOnlyAccountRequiredError} If no account is bound.
   * @throws {ValueError} If 'feeMultiplier' is not between 1 and 100.
   * @throws {ValueError} If the source chain cannot be determined.
   * @throws {ValueError} If the source chain is not listed by 1Click.
   * @throws {ValueError} If the source chain is not a supported source chain.
   * @throws {ValueError} If the source chain does not match the account's chain family.
   * @throws {ValueError} If the account can only send tokens and 'fromToken' is the native token.
   * @throws {ValueError} If 'fromToken' is empty or blank.
   * @throws {ValueError} If 'fromToken' is a malformed 1Click asset id.
   * @throws {InvalidTokenError} If the token is not supported by 1Click on the source chain.
   * @throws {ProviderError} If the 1Click API fails to return the token list.
   * @throws {ProviderError} If an EVM account's provider fails to return its chain id (reason CHAIN_ID_READ_FAILED).
   * @throws {ProviderError} If the wallet fails to read the balance (reason BALANCE_READ_FAILED) or to estimate the gas reserve (NETWORK_FEE_ESTIMATE_FAILED) with an error that is not a WDK error ('cause' holds it), or returns no fee estimate (NETWORK_FEE_ESTIMATE_FAILED).
   * @throws {ProviderRequiredError} If the wallet account is not connected to a provider (the wallet's error, passed through unchanged).
   * @throws {SwidgeError} If the estimate of the gas reserve fails: the balance does not cover the gas (INSUFFICIENT_BALANCE), a wallet policy denies the call (POLICY_VIOLATION), the account has been disposed (ACCOUNT_DISPOSED), or the wallet fails with a transaction or transfer error (NETWORK_FEE_ESTIMATE_FAILED). The wallet's error is the 'cause'.
   */
  async getMaxSwidgeAmount (options) {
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
   * Reports the on-chain transaction hash of a deposit to 1Click (POST /v0/deposit/submit), for
   * deposits swidge could not report: ERC-4337 and Tron gas-free wallets return an operation id
   * instead of the on-chain hash ('hashType').
   *
   * @param {string} id - The swidge id returned by swidge: the deposit address, or '<address>#<memo>' when the quote had a memo.
   * @param {string} txHash - The on-chain hash of the deposit transaction.
   * @returns {Promise<void>} Resolves once 1Click accepted the report.
   * @throws {ValueError} If the id is empty or blank.
   * @throws {ValueError} If the id has a memo separator with an empty address or memo.
   * @throws {ValueError} If the transaction hash is empty or blank.
   * @throws {OneClickRequestError} If 1Click rejects the report.
   * @throws {ProviderError} If the 1Click API fails.
   */
  async reportDepositTransaction (id, txHash) {
    const { depositAddress, depositMemo } = decodeSwidgeId(id)
    if (txHash.trim() === '') {
      throw new ValueError('The transaction hash must not be empty.')
    }

    await this._client.submitDepositTx(depositMemo === undefined
      ? { txHash: txHash.trim(), depositAddress }
      : { txHash: txHash.trim(), depositAddress, memo: depositMemo })
  }

  /**
   * Polls the status of a swidge until it is final ('completed', 'refunded', 'failed',
   * 'expired') or, by default, 'action-required'. A 404 counts as pending during
   * 'notFoundGraceMs' (1Click may not have seen the deposit yet). Transient API failures
   * (network errors, timeouts, HTTP 429 and 5xx) are polled through until 'timeoutMs'.
   *
   * @param {string} id - The swidge id returned by swidge: the deposit address, or '<address>#<memo>' when the quote had a memo.
   * @param {WaitForCompletionOptions} [options] - The polling interval, timeout, abort signal, status listener and chain hints of the wait (default: the default of each option).
   * @returns {Promise<NearIntentsSwidgeStatusResult>} The last polled status: a final one, or 'action-required' when 'returnOnActionRequired' is true.
   * @throws {ValueError} If the id is empty or blank.
   * @throws {ValueError} If the id has a memo separator with an empty address or memo.
   * @throws {ValueError} If 'intervalMs', 'timeoutMs' or 'notFoundGraceMs' is not a non-negative integer.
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
    } = options

    for (const [name, value] of /** @type {[string, number][]} */ ([['intervalMs', intervalMs], ['timeoutMs', timeoutMs], ['notFoundGraceMs', notFoundGraceMs]])) {
      if (!Number.isSafeInteger(value) || value < 0) {
        throw new ValueError(`The '${name}' option must be a non-negative integer (ms).`)
      }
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
   * @param {SwidgeStatusOptions} [options] - The source and destination chains to label the transactions with (default: the chains of the quoted assets).
   * @returns {Promise<NearIntentsSwidgeStatusResult>} The current swidge status.
   * @throws {ValueError} If the id is empty or blank.
   * @throws {ValueError} If the id has a memo separator with an empty address or memo.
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

    const chains = await this._statusChains(options, response.quoteResponse?.quoteRequest)

    return toStatusResult(response, { depositAddress, depositMemo, fromChain: chains.from, toChain: chains.to }, Date.now())
  }

  /**
   * Retrieves the chains supported by the provider for swidge operations.
   *
   * The chains are those of the 1Click token list. Every listed chain is a valid destination;
   * 'sourceSupported' marks the chains the module can deposit from.
   *
   * @returns {Promise<NearIntentsSupportedChain[]>} The chains of the 1Click token list, in list order.
   * @throws {ProviderError} If the 1Click API fails to return the token list.
   */
  async getSupportedChains () {
    const snapshot = await this._getSnapshot()

    return snapshot.chains.map(id => {
      const info = getChainInfo(id)
      const native = snapshot.findNative(id)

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
   * Retrieves the tokens supported by the provider for swidge operations.
   *
   * With 'toChain', the result is the tokens that can be received on that chain; with only
   * 'fromChain' or 'fromToken', the tokens that can be sent from the source chain; otherwise every
   * listed token. 1Click routes any listed token to any other, so a route filter narrows the
   * result by chain only.
   *
   * @param {SwidgeSupportedTokensOptions} [options] - The chain and route filters (default: none, every listed token).
   * @returns {Promise<NearIntentsSupportedToken[]>} The supported tokens; 'token' is the 1Click asset id, accepted by quoteSwidge and swidge.
   * @throws {ProviderError} If the 1Click API fails to return the token list.
   * @throws {ProviderError} If an EVM account's provider fails to return its chain id (reason CHAIN_ID_READ_FAILED).
   * @throws {ProviderError} If a chain filter is unknown, 'fromChain' is not a supported source chain, or the source chain cannot be determined (reason UNSUPPORTED_CHAIN; the ValueError is the 'cause').
   * @throws {ProviderError} If 'fromToken' is not supported on the source chain (reason UNSUPPORTED_TOKEN; the InvalidTokenError or ValueError is the 'cause').
   */
  async getSupportedTokens (options = {}) {
    const snapshot = await this._getSnapshot()

    // The base contract of getSupportedTokens declares only provider errors: an unsupported
    // filter is a ProviderError, with the ValueError or InvalidTokenError as 'cause'.
    /** @type {string | undefined} */
    let fromChain
    /** @type {string | undefined} */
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
        // resolve throws only ValueError and InvalidTokenError.
        throw new ProviderError(/** @type {Error} */ (error).message, { reason: 'UNSUPPORTED_TOKEN', cause: error })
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
   * Returns the cached 1Click token list, fetching it when it is missing or older than the
   * 'tokenCacheTtlMs' configuration.
   *
   * @private
   * @returns {Promise<TokenSnapshot>} The token list snapshot that chains and tokens are resolved in.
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
   * @param {TokenSnapshot} snapshot - The token list snapshot to look the chain up in.
   * @param {string | number} chain - The chain reference: a WDK blockchain name, 1Click chain id or EVM chain id.
   * @param {string} name - The option name, for errors.
   * @returns {string} The 1Click chain id the reference maps to.
   * @throws {ValueError} If the chain is unknown or not listed by 1Click.
   */
  _resolveListedChain (snapshot, chain, name) {
    const id = toOneClickChainId(chain, snapshot.chains)
    if (id === undefined || !snapshot.hasChain(id)) {
      throw new ValueError(`The '${name}' option '${String(chain)}' is not a chain supported by 1Click.`)
    }
    return id
  }

  /**
   * Determines the source chain: the 'fromChain' option, else the 'fromChain' configuration,
   * else the account's chain family (Bitcoin, Solana, TON, Tron, Aptos accounts), else the chain
   * id of an EVM account's provider. The chain must match the account's chain family.
   *
   * @private
   * @param {TokenSnapshot} snapshot - The token list snapshot to look the chain up in.
   * @param {string | number} [fromChainOption] - The per-call 'fromChain' option, if set.
   * @returns {Promise<string>} The 1Click source chain id.
   * @throws {ValueError} If the source chain cannot be determined.
   * @throws {ValueError} If the source chain is not listed by 1Click or not a supported source chain.
   * @throws {ValueError} If the source chain does not match the account's chain family.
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
      const provider = /** @type {EvmProviderAccount | undefined} */ (this._account)?._provider
      if (typeof provider?.getNetwork !== 'function') {
        throw new ValueError("Cannot determine the source chain: set the 'fromChain' option (e.g. 'arbitrum', 'bitcoin', 'solana').")
      }
      let chainId
      try {
        ({ chainId } = await provider.getNetwork())
      } catch (error) {
        throw new ProviderError(`The account's provider failed to return its chain id (${errorMessage(error)}); set the 'fromChain' option or retry.`, {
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
   * Converts a slippage tolerance to basis points.
   *
   * @private
   * @param {number} slippage - The slippage, as a decimal from 0 to below 1.
   * @param {string} name - The option name, for errors.
   * @returns {number} The slippage in basis points, rounded.
   * @throws {ValueError} If the slippage is not in [0, 1).
   */
  _toSlippageBps (slippage, name) {
    if (!(slippage >= 0 && slippage < 1)) {
      throw new ValueError(`The '${name}' option must be a decimal between 0 and 1 (e.g. 0.01 for 1%).`)
    }
    return Math.round(slippage * BPS_PER_UNIT)
  }

  /**
   * Builds the quote request body (POST /v0/quote) of a swidge, and resolves its chains and tokens.
   *
   * @private
   * @param {ResolvedSwidgeOptions} options - The swidge options, with an explicit amount.
   * @param {boolean} dry - True for a dry quote, which creates no deposit address.
   * @returns {Promise<QuoteRequestPlan>} The request body and its resolved chains, tokens and settings.
   */
  async _buildQuoteRequest (options, dry) {
    const hasIn = options.fromTokenAmount !== undefined
    const swapType = this._resolveSwapType(options.swapType, hasIn)

    const amount = hasIn
      ? toPositiveBigInt(options.fromTokenAmount, 'fromTokenAmount')
      : toPositiveBigInt(/** @type {number | bigint} */ (options.toTokenAmount), 'toTokenAmount')

    if (options.minAmountOut !== undefined) toPositiveBigInt(options.minAmountOut, 'minAmountOut')

    const slippageBps = this._toSlippageBps(options.slippage ?? this._config.defaultSlippage ?? DEFAULT_SLIPPAGE,
      options.slippage !== undefined ? 'slippage' : 'defaultSlippage')

    // An explicit choice (call, then config) wins; otherwise confidential whenever an
    // authenticated path is configured, public in pure keyless mode (1Click answers keyless
    // confidential quotes with 401).
    const confidential = options.confidential ?? this._config.confidential ?? this._authenticated

    const snapshot = await this._getSnapshot()
    const sourceChain = await this._resolveSourceChain(snapshot, options.fromChain)
    const destinationChain = options.toChain === undefined
      ? sourceChain
      : this._resolveListedChain(snapshot, options.toChain, 'toChain')

    const originToken = snapshot.resolve(sourceChain, options.fromToken)
    this._checkAccountCanDeposit(originToken)
    const destinationToken = this._resolveDestinationToken(snapshot, options, originToken, sourceChain, destinationChain)

    if (originToken.assetId === destinationToken.assetId) {
      throw new ValueError('The source and destination token are the same asset.')
    }

    const address = this._account ? await this._account.getAddress() : undefined

    for (const name of /** @type {const} */ (['recipient', 'refundAddress'])) {
      if (options[name]?.trim() === '') {
        throw new ValueError(`The '${name}' option must not be empty.`)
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

    // Catch typos and wrong-chain addresses before 1Click sees them.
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
   * Resolves the 1Click swap type: EXACT_INPUT and EXACT_OUTPUT follow from the amount option;
   * FLEX_INPUT is chosen per call or by configuration, for exact-in amounts only.
   *
   * @private
   * @param {NearIntentsSwapType | undefined} requested - The 'swapType' option, if set.
   * @param {boolean} hasIn - True if 'fromTokenAmount' is set.
   * @returns {NearIntentsSwapType} The swap type of the quote request.
   * @throws {ValueError} If the swap type does not match the amount option.
   */
  _resolveSwapType (requested, hasIn) {
    const implied = hasIn ? 'EXACT_INPUT' : 'EXACT_OUTPUT'

    if (requested === undefined) {
      return hasIn && this._config.swapType === 'FLEX_INPUT' ? 'FLEX_INPUT' : implied
    }

    if (requested === 'FLEX_INPUT') {
      if (!hasIn) throw new ValueError("A FLEX_INPUT swap needs 'fromTokenAmount'.")
      return 'FLEX_INPUT'
    }

    if (requested !== implied) {
      throw new ValueError(`The swap type '${requested}' does not match the amount option: use '${requested === 'EXACT_INPUT' ? 'fromTokenAmount' : 'toTokenAmount'}'.`)
    }
    return implied
  }

  /**
   * Refuses native deposits from accounts that can only send tokens (TON gasless, Tron
   * gas-free), before any quote is requested.
   *
   * @private
   * @param {OneClickToken} originToken - The 1Click token to deposit.
   * @returns {void} Nothing; returns if the account can deposit the token.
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
   * @param {TokenSnapshot} snapshot - The token list snapshot to resolve the token in.
   * @param {ResolvedSwidgeOptions} options - The swidge options with the token references.
   * @param {OneClickToken} originToken - The resolved source token.
   * @param {string} sourceChain - The 1Click source chain id.
   * @param {string} destinationChain - The 1Click destination chain id.
   * @returns {OneClickToken} The 1Click token to receive on the destination chain.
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
   * Requests a quote from the quote provider, if one is configured, or the 1Click API, and
   * verifies the response against the request.
   *
   * @private
   * @param {OneClickQuoteRequest} request - The body to send to POST /v0/quote, and to verify the response against.
   * @param {QuoteContext} context - The resolved chains and tokens of the request.
   * @returns {Promise<OneClickQuoteResponse>} The quote response, once its signature, echoed request and amounts are verified.
   */
  async _requestQuote (request, context) {
    let response

    if (this._config.quoteProvider !== undefined) {
      try {
        response = await this._config.quoteProvider(JSON.parse(JSON.stringify(request)))
      } catch (error) {
        const confidentialError = mapConfidentialRejection(error, request)
        if (confidentialError) throw confidentialError
        const names = errorClassNames(error)
        if (names.has('WdkError') && QUOTE_REQUEST_CONTRACT.some(name => names.has(name))) throw error
        throw new ProviderError(`The quoteProvider failed: ${errorMessage(error)}`, {
          reason: 'QUOTE_PROVIDER_ERROR', cause: error
        })
      }
    } else {
      try {
        response = await this._client.getQuote(request)
      } catch (error) {
        const confidentialError = mapConfidentialRejection(error, request)
        if (confidentialError) throw confidentialError
        if (error instanceof OneClickRequestError) throw mapQuoteRejection(error, request, context)
        throw error
      }
    }

    return verifyQuoteResponse(request, response, {
      publicKey: this._quoteSigningPublicKey,
      authenticated: this._authenticated,
      snapshot: context.snapshot
    })
  }

  /**
   * Resolves the amount options: with 'useMaxAmount', replaces it by 'fromTokenAmount' set to
   * the max. amount.
   *
   * @private
   * @param {NearIntentsSwidgeOptions} options - The swidge options as the caller passed them, possibly with 'useMaxAmount'.
   * @returns {Promise<ResolvedSwidgeOptions>} The options with an explicit amount.
   * @throws {SwidgeError} If the max. amount is zero.
   */
  async _resolveAmountOptions (options) {
    const { useMaxAmount, ...rest } = /** @type {NearIntentsSwidgeOptions & { useMaxAmount?: boolean }} */ (options)
    if (!useMaxAmount) return /** @type {ResolvedSwidgeOptions} */ (rest)

    const max = await this.getMaxSwidgeAmount({ fromToken: rest.fromToken, fromChain: rest.fromChain })
    if (max <= 0n) {
      throw new SwidgeError(`The account has no spendable balance of '${rest.fromToken}' after reserving gas. Nothing was sent.`, {
        reason: SwidgeErrorReason.INSUFFICIENT_BALANCE
      })
    }

    return { ...rest, fromTokenAmount: max }
  }

  /**
   * Requests and verifies a live quote, then runs every check of the deposit that needs only
   * the account: deposit address, memo support, deadline and age, reuse, min. output, fee
   * estimate, fee caps and balances. Nothing is sent.
   *
   * @private
   * @param {ResolvedSwidgeOptions} options - The swidge options, with an explicit amount.
   * @param {FeeCaps} caps - The max. network and protocol fees the quote's fees are checked against.
   * @returns {Promise<PreparedDeposit>} The checked deposit, or the balance error that stopped it.
   */
  async _prepareDeposit (options, caps) {
    const { request, context } = await this._buildQuoteRequest(options, false)

    // A live quote creates a deposit address: stop first if the balance cannot cover the input
    // (a max send then requotes with the fresh max).
    const precheck = await this._precheckBalance(context)
    if (precheck !== undefined) {
      return { context, amountIn: context.amount, shortfall: precheck }
    }

    const response = await this._requestQuote(request, context)
    const receivedAt = Date.now()
    const quote = response.quote

    if (typeof quote.depositAddress !== 'string' || quote.depositAddress.trim() === '') {
      throw quoteError('the live quote has no deposit address', QuoteVerificationErrorReason.INVALID_RESPONSE, response)
    }

    const depositAddress = quote.depositAddress
    if (!isValidAddress(context.sourceChain, depositAddress)) {
      throw quoteError(`the deposit address '${depositAddress}' is not a valid '${context.sourceChain}' address`, QuoteVerificationErrorReason.INVALID_DEPOSIT_ADDRESS, response)
    }

    const depositMemo = typeof quote.depositMemo === 'string' && quote.depositMemo !== '' ? quote.depositMemo : undefined

    // Attach the memo where the account can, else refuse before sending.
    if (depositMemo !== undefined) this._checkMemoSupport(context, depositMemo)

    if (!Number.isFinite(Date.parse(/** @type {string} */ (quote.deadline)))) {
      throw quoteError('the live quote has no valid deadline', QuoteVerificationErrorReason.INVALID_RESPONSE, response)
    }
    this._checkQuoteFreshness(response, receivedAt)

    if (isDepositUsed(encodeSwidgeId(depositAddress, depositMemo))) {
      throw this._alreadyUsedError(depositAddress, response)
    }

    // The deposit amount is always the quoted amountIn.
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
    // A set network fee cap cannot be checked without a fee estimate: fail closed.
    if (caps.maxNetworkFeeBps !== undefined && networkFee === undefined) {
      throw new MaximumFeeExceededError("The network fee cannot be checked against 'maxNetworkFeeBps': the wallet returned no fee estimate. Nothing was sent.", {})
    }

    const fees = buildFees(this._account, context, response, networkFee, this._appFees)

    checkFeeCaps(caps, fees, context, amountIn)

    const shortfall = await this._checkBalances(context, amountIn, networkFee)

    return { context, response, depositAddress, depositMemo, amountIn, networkFee, fees, receivedAt, shortfall }
  }

  /**
   * Refuses quotes past their deadline or older than 'maxQuoteAgeMs'. The age is the larger of
   * the time since the module received the quote and the time since the quote's signed timestamp.
   *
   * @private
   * @param {OneClickQuoteResponse} response - The verified live quote response.
   * @param {number} receivedAt - When the module received the quote (ms since epoch).
   * @returns {void} Nothing; returns if the quote is fresh.
   * @throws {QuoteExpiredError} If the quote is past its deadline (reason QUOTE_EXPIRED).
   * @throws {QuoteExpiredError} If the quote is older than 'maxQuoteAgeMs' (reason QUOTE_STALE).
   */
  _checkQuoteFreshness (response, receivedAt) {
    const now = Date.now()
    const correlationId = typeof response.correlationId === 'string' ? response.correlationId : undefined
    const suffix = `${correlationId ? ` (correlationId: ${correlationId})` : ''} Nothing was sent; request a new quote.`

    if (now >= Date.parse(/** @type {string} */ (response.quote.deadline))) {
      throw new QuoteExpiredError(`The 1Click quote expired at ${response.quote.deadline}.${suffix}`, { reason: 'QUOTE_EXPIRED', correlationId })
    }

    const maxAge = this._config.maxQuoteAgeMs ?? DEFAULT_MAX_QUOTE_AGE_MS
    const issuedAt = Date.parse(response.timestamp)
    const age = Math.max(now - receivedAt, Number.isFinite(issuedAt) ? now - issuedAt : 0)

    if (age > maxAge) {
      throw new QuoteExpiredError(`The 1Click quote is ${Math.round(age / MS_PER_SECOND)} s old, more than 'maxQuoteAgeMs' (${maxAge} ms).${suffix}`, { reason: 'QUOTE_STALE', correlationId })
    }
  }

  /**
   * Builds the error of a deposit address that already received a deposit in this process.
   *
   * @private
   * @param {string} depositAddress - The used deposit address.
   * @param {OneClickQuoteResponse} response - The live quote response with that deposit address.
   * @returns {QuoteAlreadyUsedError} The error, with the quote's correlation id.
   */
  _alreadyUsedError (depositAddress, response) {
    const correlationId = typeof response.correlationId === 'string' ? response.correlationId : undefined
    return new QuoteAlreadyUsedError(`A deposit was already sent to the 1Click deposit address '${depositAddress}': one quote, one send. Nothing was sent; request a new quote.`, { correlationId })
  }

  /**
   * Checks that the balances cover the deposit:
   * - native gas: a native deposit needs balance >= amount + fee; a token deposit needs token
   *   balance >= amount and native balance >= fee;
   * - fee paid in a token (gasless): if it is the source token, token balance >= amount + fee;
   *   otherwise source balance >= amount and fee token balance >= fee;
   * - sponsored: source balance >= amount; no gas needed.
   * The fee token check is skipped when the account does not expose its fee token.
   *
   * @private
   * @param {QuoteContext} context - The resolved chains and tokens of the deposit.
   * @param {bigint} amountIn - The deposit amount, in base units.
   * @param {bigint} [networkFee] - The network fee estimate of the deposit, if the wallet returned one.
   * @returns {Promise<SwidgeError | undefined>} The balance error, or undefined if the balances cover the deposit.
   */
  async _checkBalances (context, amountIn, networkFee) {
    const fee = networkFee ?? 0n
    const native = isNativeToken(context.originToken)
    const symbol = context.originToken.symbol
    const nativeSymbol = getChainInfo(context.sourceChain).nativeToken ?? 'native token'
    const { profile, inSource, feeToken } = feeSource(this._account, context)

    const required = inSource ? amountIn + fee : amountIn
    const balance = await this._readBalance(native ? undefined : /** @type {string} */ (context.originToken.contractAddress))

    if (balance < required) {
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
      const nativeBalance = await this._readBalance(undefined)
      if (nativeBalance < fee) {
        return new SwidgeError(`Insufficient ${nativeSymbol} for gas: ${nativeBalance} < ${fee} (estimated gas of the ${symbol} deposit). Nothing was sent.`, {
          reason: SwidgeErrorReason.INSUFFICIENT_BALANCE
        })
      }
      return undefined
    }

    if (feeToken === undefined) return undefined

    const paymaster = /** @type {PaymasterAccount} */ (this._account)
    const feeBalance = profile.feeToken === feeToken && typeof paymaster.getPaymasterTokenBalance === 'function'
      ? await this._readPaymasterBalance(paymaster)
      : await this._readBalance(feeToken)

    if (feeBalance < fee) {
      const feeSymbol = tokenSymbol(context, feeToken)
      return new SwidgeError(`Insufficient ${feeSymbol} for the gasless network fee: ${feeBalance} < ${fee} (fee of the ${symbol} deposit, paid in ${feeSymbol}). Nothing was sent.`, {
        reason: SwidgeErrorReason.INSUFFICIENT_TOKEN_BALANCE
      })
    }

    return undefined
  }

  /**
   * Reads a balance of the bound account.
   *
   * @private
   * @param {string} [token] - A token contract address, or undefined for the native token.
   * @param {string[]} [contract] - The error class names the calling public method declares (default: those of swidge).
   * @returns {Promise<bigint>} The balance, in base units.
   * @throws {ProviderError} If the wallet fails to read the balance with an error that is not a WDK error (reason BALANCE_READ_FAILED); see {@link _walletError}.
   * @throws {SwidgeError} If the wallet fails to read the balance with a policy, balance, disposal, transaction or transfer error; see {@link _walletError}.
   */
  async _readBalance (token, contract = SWIDGE_CONTRACT) {
    const account = /** @type {IWalletAccountReadOnly} */ (this._account)
    let balance
    try {
      balance = await (token === undefined ? account.getBalance() : account.getTokenBalance(token))
    } catch (error) {
      throw this._walletError(error, {
        contract,
        reason: 'BALANCE_READ_FAILED',
        native: token === undefined,
        action: `read the ${token === undefined ? 'native' : `'${token}'`} balance`
      })
    }
    return BigInt(balance)
  }

  /**
   * Reads the paymaster token balance of a gasless account.
   *
   * @private
   * @param {PaymasterAccount} account - The bound gasless account, which has getPaymasterTokenBalance().
   * @returns {Promise<bigint>} The paymaster token balance, in base units.
   */
  async _readPaymasterBalance (account) {
    let balance
    try {
      balance = await /** @type {() => Promise<bigint>} */ (account.getPaymasterTokenBalance)()
    } catch (error) {
      throw this._walletError(error, { contract: SWIDGE_CONTRACT, reason: 'BALANCE_READ_FAILED', native: false, action: 'read the paymaster token balance' })
    }
    return BigInt(balance)
  }

  /**
   * Maps an error of the wallet account to the errors the calling public method declares:
   * - a policy violation (`@tetherto/wdk-policies`) becomes a SwidgeError 'POLICY_VIOLATION';
   * - a WDK error the contract declares is returned unchanged;
   * - an error that says the balance is short becomes a SwidgeError 'INSUFFICIENT_BALANCE' or
   *   'INSUFFICIENT_TOKEN_BALANCE';
   * - an undeclared DisposalError becomes a SwidgeError 'ACCOUNT_DISPOSED';
   * - an undeclared TransactionError or TransferError becomes a SwidgeError with the given reason;
   * - any other error becomes a ProviderError with the given reason, or with 'unknownReason' and
   *   'unknownSuffix' when they are set (a send whose outcome is unknown).
   * The original error is the 'cause' of every new error.
   *
   * @private
   * @param {unknown} error - The error the wallet account threw.
   * @param {Object} options - The declared errors, reasons and message parts the error is mapped with.
   * @param {string[]} options.contract - The error class names the calling public method declares.
   * @param {string} options.reason - The reason of a failed operation ('BALANCE_READ_FAILED', 'NETWORK_FEE_ESTIMATE_FAILED', 'DEPOSIT_SEND_FAILED').
   * @param {boolean} options.native - True if the source token is the native token.
   * @param {string} options.action - What the wallet was asked to do, for the message (e.g. 'read the native balance').
   * @param {string} [options.suffix] - The end of the message (default: ' Nothing was sent.').
   * @param {string} [options.unknownReason] - The reason of an error that does not tell whether the operation happened (default: 'reason').
   * @param {string} [options.unknownSuffix] - The end of the message of such an error (default: 'suffix').
   * @returns {unknown} The error to throw: the wallet's error if the contract declares it, else a new SwidgeError or ProviderError.
   */
  _walletError (error, { contract, reason, native, action, suffix = ' Nothing was sent.', unknownReason = reason, unknownSuffix = suffix }) {
    const names = errorClassNames(error)
    const message = errorMessage(error)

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

    return new ProviderError(`The wallet failed to ${action} (${message}).${unknownSuffix}`, { reason: unknownReason, cause: error })
  }

  /**
   * Checks, before a live quote creates a deposit address, that the source balance can cover
   * the input: balance >= amount for exact-in and flex-input swaps, balance > 0 for exact-out
   * swaps (the input is known only from the quote). The gas is checked after the quote, with the
   * fee estimate of the real deposit.
   *
   * @private
   * @param {Pick<QuoteContext, 'originToken' | 'amount' | 'swapType'>} context - The source token, requested amount and swap type of the request.
   * @returns {Promise<SwidgeError | undefined>} The balance error (INSUFFICIENT_TOKEN_BALANCE, or INSUFFICIENT_BALANCE for native), or undefined if the balance can cover the input.
   */
  async _precheckBalance (context) {
    const native = isNativeToken(context.originToken)
    const balance = await this._readBalance(native ? undefined : /** @type {string} */ (context.originToken.contractAddress))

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
   * failure the wallet reports as such (a policy denial, a missing balance, a transaction or
   * transfer error) means the deposit was not made: reason DEPOSIT_SEND_FAILED or the balance
   * reason. Any other error leaves the outcome unknown (e.g. a timeout after the broadcast):
   * ProviderError 'DEPOSIT_OUTCOME_UNKNOWN', and the message says to check the status first. The
   * deposit address stays marked used either way.
   *
   * @private
   * @param {unknown} error - The error the wallet threw on the deposit send.
   * @param {Pick<QuoteContext, 'originToken'>} context - The source token of the deposit.
   * @param {string} id - The swidge id of the deposit, set on the error and named in its message.
   * @param {string} depositAddress - The deposit address the send was for.
   * @returns {unknown} The error to throw, with 'id' and 'depositAddress' set.
   */
  _wrapSendError (error, context, id, depositAddress) {
    const mapped = this._walletError(error, {
      contract: SWIDGE_CONTRACT,
      reason: 'DEPOSIT_SEND_FAILED',
      native: isNativeToken(context.originToken),
      action: `send the deposit to '${depositAddress}'`,
      suffix: ' The deposit was not made. The quote is marked used: request a new quote.',
      unknownReason: 'DEPOSIT_OUTCOME_UNKNOWN',
      unknownSuffix: ` It may have been broadcast: check getSwidgeStatus('${id}') before retrying. The quote is marked used.`
    })

    return Object.assign(/** @type {object} */ (mapped), { id, depositAddress })
  }

  /**
   * Computes the max. input amount of the source token: the balance, minus the scaled network
   * fee estimate when the fee comes out of the source token.
   *
   * @private
   * @param {MaxAmountContext} context - The source chain and token whose max. amount is computed, and the token list snapshot.
   * @param {bigint} [knownFee] - A fee estimate of the real deposit; the reserve covers the larger of it and a fresh estimate (default: none).
   * @param {number} [multiplier] - The fee multiplier (default: the 'maxAmountFeeMultiplier' configuration, else 1.5).
   * @param {string[]} [contract] - The error class names the calling public method declares (default: those of swidge).
   * @returns {Promise<bigint>} The max. amount, in base units, never negative.
   * @throws {ProviderError} If the wallet returns no fee estimate (reason NETWORK_FEE_ESTIMATE_FAILED).
   */
  async _computeMaxAmount (context, knownFee, multiplier, contract = SWIDGE_CONTRACT) {
    const account = /** @type {IWalletAccountReadOnly} */ (this._account)
    const native = isNativeToken(context.originToken)
    const walletError = (/** @type {unknown} */ error) => this._walletError(error, {
      contract,
      reason: 'NETWORK_FEE_ESTIMATE_FAILED',
      native,
      action: `estimate the gas reserve of a ${context.originToken.symbol} send`
    })

    const balance = await this._readBalance(native ? undefined : /** @type {string} */ (context.originToken.contractAddress), contract)

    // The fee is reserved only when it comes out of the source token: native gas on a native
    // send, or a gasless fee paid in the source token itself.
    if (balance <= 0n || !feeSource(this._account, context).inSource) return balance > 0n ? balance : 0n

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
      throw new ProviderError(`The wallet returned no fee estimate for a ${context.originToken.symbol} send; the max. amount cannot be computed. Nothing was sent.`, {
        reason: 'NETWORK_FEE_ESTIMATE_FAILED'
      })
    }

    const fee = knownFee !== undefined && knownFee > estimate ? knownFee : estimate
    const reserve = scaleFee(fee, multiplier ?? this._config.maxAmountFeeMultiplier ?? DEFAULT_MAX_AMOUNT_FEE_MULTIPLIER)

    return balance > reserve ? balance - reserve : 0n
  }

  /**
   * Checks that the account can attach a deposit memo. Only native TON sends can carry one, as a
   * text comment (the 'body' of the TON wallet's sendTransaction).
   *
   * @private
   * @param {Pick<QuoteContext, 'sourceChain' | 'originToken'>} context - The source chain and token of the deposit.
   * @param {string} memo - The memo the deposit must carry.
   * @returns {void} Nothing; returns if the memo can be attached.
   * @throws {ValueError} If the deposit is not a native TON send.
   * @throws {ValueError} If the memo is not printable ASCII, is longer than 120 characters or looks like a serialized TON cell.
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
   * Checks the quoted minimum output against the 'minAmountOut' option, if it is set.
   *
   * @private
   * @param {ResolvedSwidgeOptions} options - The swidge options, with the optional 'minAmountOut'.
   * @param {OneClickQuoteResponse} response - The verified quote response, with the quoted minimum output.
   * @returns {void} Nothing; returns if the quote meets the option.
   * @throws {SwidgeError} If the quoted minimum output is below 'minAmountOut' (reason COULD_NOT_MET_THRESHOLD).
   */
  _checkMinAmountOut (options, response) {
    if (options.minAmountOut === undefined) return

    const wanted = BigInt(options.minAmountOut)
    const quoted = BigInt(response.quote.minAmountOut)
    if (quoted < wanted) {
      throw new SwidgeError(`The quoted minimum output ${quoted} is below the 'minAmountOut' option ${wanted}.`, {
        reason: SwidgeErrorReason.COULD_NOT_MET_THRESHOLD
      })
    }
  }

  /**
   * Estimates the network fee of the deposit with the bound account. Errors from the account
   * are left to the caller to map.
   *
   * @private
   * @param {Pick<QuoteContext, 'originToken'>} context - The source token of the deposit.
   * @param {string} to - The recipient of the simulated deposit: the deposit address, or the account's own address for a max. amount.
   * @param {bigint} amount - The deposit amount, in base units.
   * @param {string} [memo] - The deposit memo, for native TON deposits that carry one (default: none).
   * @returns {Promise<bigint | undefined>} The fee, in the source chain's native base units, or undefined if the wallet returned no fee.
   */
  async _estimateNetworkFee (context, to, amount, memo) {
    const account = /** @type {IWalletAccountReadOnly} */ (this._account)

    const quote = isNativeToken(context.originToken)
      ? await account.quoteSendTransaction(/** @type {Transaction} */ (memo === undefined ? { to, value: amount } : { to, value: amount, body: memo }))
      : await account.quoteTransfer({ token: /** @type {string} */ (context.originToken.contractAddress), recipient: to, amount })

    // The fee is data of another module: numbers from wallets that return them are accepted.
    const fee = /** @type {unknown} */ (quote?.fee)
    if (typeof fee === 'bigint') return fee
    if (typeof fee === 'number' && Number.isSafeInteger(fee)) return BigInt(fee)
    return undefined
  }

  /**
   * Sends the deposit: a native send for native tokens, a token transfer otherwise. Errors
   * from the account are left to the caller to map.
   *
   * A deposit memo is attached as the TON text comment ('body'); any other memo was refused
   * before.
   *
   * @private
   * @param {Pick<QuoteContext, 'originToken' | 'sourceChain'>} context - The source chain and token of the deposit.
   * @param {string} depositAddress - The deposit address of the quote, which receives the deposit.
   * @param {string | undefined} depositMemo - The memo the deposit must carry, if any.
   * @param {bigint} amount - The deposit amount, in base units: always the quoted amountIn.
   * @returns {Promise<DepositSendResult>} The wallet's result of the send.
   */
  async _sendDeposit (context, depositAddress, depositMemo, amount) {
    const account = /** @type {IWalletAccount} */ (this._account)

    if (isNativeToken(context.originToken)) {
      if (depositMemo !== undefined) {
        this._checkMemoSupport(context, depositMemo)
        return account.sendTransaction(/** @type {Transaction} */ ({ to: depositAddress, value: amount, body: depositMemo }))
      }
      return account.sendTransaction({ to: depositAddress, value: amount })
    }

    return account.transfer({ token: /** @type {string} */ (context.originToken.contractAddress), recipient: depositAddress, amount })
  }

  /**
   * Resolves the chains to label status transactions with: the hints, else the chains of the
   * quoted assets in the cached token list. A failed token list fetch leaves them unlabelled.
   *
   * @private
   * @param {SwidgeStatusOptions} options - The chain hints of the status request.
   * @param {OneClickQuoteRequest} [quoteRequest] - The quote request of the status response, if it has one.
   * @returns {Promise<StatusChains>} The source and destination chains, where known.
   */
  async _statusChains (options, quoteRequest) {
    let from = options.fromChain
    let to = options.toChain

    if ((from === undefined || to === undefined) && quoteRequest) {
      try {
        const snapshot = await this._getSnapshot()
        from ??= snapshot.findByAssetId(quoteRequest.originAsset)?.blockchain
        to ??= snapshot.findByAssetId(quoteRequest.destinationAsset)?.blockchain
      } catch (error) {
        // Labels are optional; a failed token list request must not hide the status.
        if (!(error instanceof OneClickApiError)) throw error
      }
    }

    return { from, to }
  }
}
