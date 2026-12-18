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

import OneClickClient, { resolveFetch } from './one-click-client.js'
import {
  ConfidentialStatusUnavailableError,
  ConfidentialSwapError,
  ConfidentialSwapErrorReason,
  NearIntentsErrorReason,
  OneClickApiError,
  OneClickRequestError,
  QuoteAlreadyUsedError,
  QuoteExpiredError,
  QuoteVerificationErrorReason,
  WaitAbortedError,
  balanceErrorReason,
  copyApiDetails
} from './errors.js'
import { dropAllSessions, dropIfDisposed, dropSession, saveSession, shareSignIn } from './confidential-session.js'
import { describeOwner, isOwnerAccount, notOwnerError } from './confidential-owner.js'
import {
  MAX_MIN_VALIDITY_MS,
  SESSION_RENEW_MARGIN_MS,
  SPEND_SESSION_MS,
  getConfidentialOwner,
  isSessionRefused,
  liveSession,
  openConfidentialSession,
  openReadSession,
  optionalSession,
  readBalancesWithSession,
  readConfidentialBalances,
  sessionHolder,
  signInError,
  validateConfidentialBalanceConfig
} from './confidential-balance.js'
import {
  CONFIDENTIAL_INTENTS_TYPE,
  checkShieldOptions,
  checkShieldRecipient,
  checkShieldSetup,
  getBalanceOwner,
  getShieldRecipient,
  sessionDemand
} from './confidential-shield.js'
import {
  buildSpendRequest,
  checkPrivateBalance,
  checkQuotedInputCovered,
  checkSendRecipient,
  checkSpendOptions,
  generateSpendIntent,
  refuseIntentsBalance,
  requirePrivateBalance,
  resolveSpendTokens,
  submitSpendIntent,
  withSpendLock
} from './confidential-spend.js'
import { DEFAULT_MAX_INTENT_LIFETIME_MS, DEFAULT_VERIFYING_CONTRACTS } from './confidential-intent.js'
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
import { buildFees, checkFeeCaps } from './fees.js'
import { toStatusResult } from './status.js'
import { isValidAddress } from './addresses.js'
import { isConfidentialId, isDepositUsed, markConfidentialId, markDepositUsed } from './deposit-registry.js'
import { balanceSnapshot, observeSettlement, planSettlement } from './confidential-settlement.js'
import { getAccountFeeProfile } from './account-types.js'
import { DEFAULT_TOKEN_CACHE_TTL_MS, contractAddressOf, getTokenSnapshot, isNativeToken } from './token-registry.js'
import { getChainInfo, getDefaultDeadlineMs, isSourceChainFamily } from './chains.js'
import { MS_PER_SECOND, BPS_PER_UNIT } from './constants.js'
import { correlationIdOf, errorMessage, findOptional, impliedSwapType, sleep, toIntegerOption } from './utils.js'
import { decodeSwidgeId, encodeSwidgeId } from './swidge-id.js'
import { resolveSupportUrl, supportHint, supportIds, withSupport } from './support.js'
import { resolveListedChain, resolveSourceChain } from './source-chain.js'
import { checkBalances, computeMaxAmount, estimateNetworkFee, precheckBalance } from './balances.js'
import {
  QUOTE_CONTRACT,
  QUOTE_REQUEST_CONTRACT,
  SWIDGE_CONTRACT,
  isDeclared,
  isFatalWalletError,
  isSimulationFailure,
  walletError,
  wrapSendError
} from './wallet-errors.js'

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
/** @typedef {import('./source-chain.js').SourceChainCache} SourceChainCache */
/** @typedef {import('./errors.js').DepositErrorDetails} DepositErrorDetails */
/** @typedef {import('./errors.js').IntentErrorDetails} IntentErrorDetails */
/** @typedef {import('./confidential-balance.js').ConfidentialRequest} ConfidentialRequest */
/** @typedef {import('./confidential-signers.js').ConfidentialOwner} ConfidentialOwner */
/** @typedef {import('./confidential-spend.js').SpendTokens} SpendTokens */
/** @typedef {import('./support.js').SupportInfo} SupportInfo */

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
 * @property {'ORIGIN_CHAIN' | 'CONFIDENTIAL_INTENTS'} depositType - Where the deposit is made: the source chain, or the bound account's NEAR Confidential Balance ('CONFIDENTIAL_INTENTS') for a spend from it.
 * @property {string} destinationAsset - The 1Click asset id of the output token.
 * @property {string} amount - The amount, in base units, as a decimal string: the input for exact-in and flex-input swaps, the output for exact-out swaps.
 * @property {string} refundTo - The address on the source chain that receives refunds, or the owner id for a spend from a NEAR Confidential Balance.
 * @property {'ORIGIN_CHAIN' | 'CONFIDENTIAL_INTENTS'} refundType - Where refunds are paid: the source chain, or back into the NEAR Confidential Balance ('CONFIDENTIAL_INTENTS') for a spend from it.
 * @property {string} recipient - The address on the destination chain that receives the output, or the owner id of the NEAR Confidential Balance for a shield or a private swap.
 * @property {'DESTINATION_CHAIN' | 'CONFIDENTIAL_INTENTS'} recipientType - Where the output is paid: the destination chain, or a NEAR Confidential Balance ('CONFIDENTIAL_INTENTS') for a shield or a private swap.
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
 * @property {string} [amountInFormatted] - The input amount in whole tokens.
 * @property {string} [amountInUsd] - The input amount in USD.
 * @property {string} [minAmountIn] - The smallest deposit 1Click swaps.
 * @property {string} amountOut - The quoted output amount.
 * @property {string} [amountOutFormatted] - The quoted output amount in whole tokens.
 * @property {string} [amountOutUsd] - The quoted output amount in USD.
 * @property {string} minAmountOut - The output guaranteed after slippage.
 * @property {number} [timeEstimate] - The estimated duration of the swap, in seconds.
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
 * @property {string} [correlationId] - The 1Click correlation id, for support requests.
 * @property {string} [timestamp] - When 1Click issued the quote (ISO 8601); part of the signed message.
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
 * @property {typeof fetch} [fetch] - The fetch function used for every 1Click request and for the NEAR RPC read of the intents.near salt (default: the global fetch).
 * @property {QuoteProvider} [quoteProvider] - Fetches quotes on the integrator's backend instead of the 1Click API; status, token and deposit-submit requests still go to the 1Click API.
 * @property {string} [appName] - The integrator's app name: the 1Click referral becomes '<appname>-tether-wdk' (default referral: 'tether-wdk').
 * @property {AppFeeOption[]} [appFees] - The app fees charged on every swidge; in total at most 475 bps keyless and 500 bps with 'apiKey', 'baseUrl' or 'quoteProvider'.
 * @property {string | number} [fromChain] - The source chain: a WDK blockchain name ('arbitrum'), a 1Click chain id ('arb') or an EVM chain id (42161) (default: detected from the account).
 * @property {number} [defaultSlippage] - The slippage tolerance, as a decimal from 0 to below 1 (default: 0.01, i.e. 1%).
 * @property {number} [deadlineMs] - How long the deposit address of a live quote accepts deposits, in ms, a positive integer (default: 30 minutes; 2 hours for Bitcoin-family source chains).
 * @property {number} [quoteWaitingTimeMs] - How long 1Click waits for solver quotes, in ms, a non-negative integer (default: the 1Click default).
 * @property {boolean} [confidential] - True for confidential ('basic') swaps, false for public ones (default: true with 'apiKey', 'baseUrl' or 'quoteProvider', false otherwise).
 * @property {'EXACT_INPUT' | 'FLEX_INPUT'} [swapType] - The swap type of swidges with 'fromTokenAmount' (default: 'EXACT_INPUT').
 * @property {number} [timeoutMs] - The timeout of every 1Click request and of the NEAR RPC salt read of a sign-in, in ms, a non-negative integer (default: 15000).
 * @property {number} [retries] - The max. number of retries of a failed GET request, a non-negative integer (default: 2).
 * @property {number} [retryDelayMs] - The base delay of the exponential retry backoff, in ms, a non-negative integer (default: 300).
 * @property {number} [tokenCacheTtlMs] - How long the 1Click token list is cached, in ms, a non-negative integer (default: 600000).
 * @property {number | bigint} [maxNetworkFeeBps] - The max. network fee of a swidge, in bps of the input amount (default: no cap).
 * @property {number | bigint} [maxProtocolFeeBps] - The max. protocol fee of a swidge, in bps of the input amount (default: no cap).
 * @property {string} [quoteSigningPublicKey] - The 1Click quote signing public key, 'ed25519:<base58>' (default: the key of the 1Click SDK).
 * @property {number} [maxQuoteAgeMs] - The max. age of a live quote when its deposit is sent or, for a spend from the NEAR Confidential Balance, when its intent is signed, in ms, a positive integer (default: 120000).
 * @property {number} [maxAmountFeeMultiplier] - The multiple of the network fee estimate a max. send keeps for gas, from 1 to 100 (default: 1.5).
 * @property {NearIntentsConfidentialBalanceConfig} [confidentialBalance] - The settings of the account's NEAR Confidential Balance session (default: the default of each setting).
 * @property {string} [supportUrl] - The support page every uncertain outcome points to ('support.url', 'supportText()' and the error messages), an https url without credentials, e.g. the app's own help page (default: 'https://near.com/support').
 * @see https://docs.near-intents.org/integration/distribution-channels/1click-api/authentication
 */

/**
 * The settings of the NEAR Confidential Balance session of the bound account.
 *
 * @typedef {Object} NearIntentsConfidentialBalanceConfig
 * @property {number} [sessionDeadlineMs] - How long the signed authentication payload is valid, in ms, an integer from 1 to 3600000 (default: 300000).
 * @property {string} [nonceSalt] - The intents.near salt written into the payload nonce, as 8 hex characters; set, it skips the NEAR RPC read (default: the current salt of intents.near, read from 'nearRpcUrl' at sign-in and cached for 5 minutes).
 * @property {string | string[]} [nearRpcUrl] - The NEAR RPC the current salt of intents.near is read from (view 'current_salt'): an https url without credentials, or a list of 1 to 5, tried in order; a url that answers HTTP 429 or 5xx, times out or cannot be reached is retried once, then the next is tried (default: ['https://rpc.fastnear.com', 'https://rpc.mainnet.near.org']).
 * @property {boolean} [cacheSession] - True to keep the access token in memory per account until it expires; false to sign a new session for every balance read and keep no token (default: true).
 * @property {number} [maxIntentLifetimeMs] - The longest time from now to the deadline of a spend intent the account signs, in ms, an integer from 1 to 345600000; a later deadline is refused, and so is one after the quote deadline (default: 345600000, 96 hours).
 * @property {ConfidentialVerifyingContract[]} [verifyingContracts] - The verifying contracts a spend intent may name, a non-empty list; any other is refused (default: ['intents.near', 'intents.far']).
 * @property {ConfidentialOwnerRef} [owner] - The one owner of the wallet's private balance, as resolveConfidentialOwner returns it; pass the same value to the protocol of every chain. The owner account's instance signs in and spends; every other instance shields into the owner's balance, reads it with the owner's session and refuses sign-ins and spends with CONFIDENTIAL_NOT_OWNER. Changing it hides the old owner's balance (default: none, the bound account is the owner).
 */

/** @typedef {import('./confidential-owner.js').ConfidentialOwnerRef} ConfidentialOwnerRef */
/** @typedef {import('./confidential-balance.js').SessionHolder} SessionHolder */
/** @typedef {import('./confidential-session.js').StoredSession} StoredSession */

/**
 * The intents contract a NEAR Confidential Balance spend intent may name as its verifying
 * contract: 'intents.near' or 'intents.far'.
 *
 * @typedef {'intents.near' | 'intents.far'} ConfidentialVerifyingContract
 */

/**
 * The signing standard of a NEAR Confidential Balance owner: 'erc191' (EVM accounts),
 * 'raw_ed25519' (Solana accounts) or 'tip191' (Tron accounts).
 *
 * @typedef {'erc191' | 'raw_ed25519' | 'tip191'} ConfidentialSigningStandard
 */

/**
 * A NEAR Confidential Balance session of the bound account.
 *
 * @typedef {Object} ConfidentialSession
 * @property {string} accountId - The owner id the session was opened for, as getConfidentialAccountId returns it.
 * @property {ConfidentialSigningStandard} standard - The signing standard the account signed the authentication payload with.
 * @property {number} expiresAt - Unix timestamp (seconds) at which the access token expires.
 */

/**
 * The options of ensureConfidentialSession.
 *
 * @typedef {Object} EnsureConfidentialSessionOptions
 * @property {number} [minValidityMs] - How long the access token must stay valid, in ms, an integer from 0 to 600000 (10 minutes, the spend window); a token closer to its expiry is renewed. A renewed token is used even if 1Click gives it a shorter lifetime, and 'expiresAt' reports its real expiry; that never asks for a signature (default: 300000, 5 minutes).
 */

/**
 * A NEAR Confidential Balance session that ensureConfidentialSession made sure of.
 *
 * @typedef {Object} EnsuredConfidentialSession
 * @property {string} accountId - The owner id of the session, as getConfidentialAccountId returns it.
 * @property {number} expiresAt - Unix timestamp (seconds) at which the access token expires; the module renews it with the refresh token, without a signature, when a request needs it and until the refresh token expires.
 * @property {'cached' | 'refreshed' | 'signed'} obtained - How the session was had: 'cached' (valid long enough, no request), 'refreshed' (renewed with the refresh token, no signature) or 'signed' (a new sign-in, one wallet signature).
 */

/**
 * The account that must sign in again, on a ConfidentialSwapError or a
 * ConfidentialStatusUnavailableError: call ensureConfidentialSession() on the protocol bound to it.
 *
 * @typedef {import('./errors.js').ConfidentialReauth} ConfidentialReauth
 */

/**
 * A token held in a NEAR Confidential Balance.
 *
 * @typedef {Object} ConfidentialBalanceEntry
 * @property {string} token - The 1Click asset id of the token, e.g. 'nep141:usdt.tether-token.near'.
 * @property {bigint} amount - The available amount, in base units.
 */

/**
 * The 1Click swap type: 'EXACT_INPUT' (exact input amount), 'EXACT_OUTPUT' (exact output
 * amount) or 'FLEX_INPUT' (any deposit from 'minAmountIn' up is swapped).
 *
 * @typedef {'EXACT_INPUT' | 'EXACT_OUTPUT' | 'FLEX_INPUT'} NearIntentsSwapType
 */

/**
 * An exact 1Click swap type: 'EXACT_INPUT' or 'EXACT_OUTPUT'.
 *
 * @internal
 * @typedef {Exclude<NearIntentsSwapType, 'FLEX_INPUT'>} ExactSwapType
 */

/**
 * The 1Click confidentiality mode of a swap: 'basic' (confidential settlement) or 'public'.
 *
 * @typedef {'basic' | 'public'} NearIntentsConfidentiality
 */

/**
 * What the 'hash' of a deposit identifies: an on-chain transaction, an ERC-4337 UserOperation,
 * or a Tron gas-free relay transfer. 'intent' marks a spend from a NEAR Confidential Balance: the
 * deposit is a signed intent, so there is no 'hash', and 'intentHash' identifies it.
 *
 * @typedef {'transaction' | 'user-operation' | 'gasfree-transfer' | 'intent'} DepositHashType
 */

/**
 * The NEAR Intents specific swidge options.
 *
 * @typedef {Object} NearIntentsSwidgeExtraOptions
 * @property {string | number} [fromChain] - The source chain, a WDK blockchain name, 1Click chain id or EVM chain id (default: the 'fromChain' configuration, else the chain detected from the account).
 * @property {NearIntentsSwapType} [swapType] - The 1Click swap type: 'FLEX_INPUT' needs 'fromTokenAmount'; 'EXACT_INPUT' and 'EXACT_OUTPUT' must match the amount option (default: 'EXACT_INPUT' or the 'swapType' configuration with 'fromTokenAmount', 'EXACT_OUTPUT' with 'toTokenAmount').
 * @property {boolean} [confidential] - True for a confidential ('basic') swap, false for a public one (default: the 'confidential' configuration).
 * @property {boolean} [toConfidentialBalance] - True to deliver the output into a NEAR Confidential Balance instead of an address on 'toChain': a shield into the bound account's balance (the deposit is sent from the account's chain as usual; exact-in with 'fromTokenAmount' or 'useMaxAmount', 'recipient' unset or the owner id), or with 'fromConfidentialBalance' a private swap inside the balance ('recipient' unset or the owner id, another token) or a private send to the balance of the owner id in 'recipient' (the same token). Needs 'apiKey' or 'baseUrl' (default: false).
 * @property {boolean} [fromConfidentialBalance] - True to spend from the bound account's NEAR Confidential Balance instead of sending from its chain: the account signs a 1Click intent with `account.sign`, and no chain transaction is sent. 'fromToken' is the 1Click asset id the balance holds (as getConfidentialBalances returns it). Without 'toConfidentialBalance' it is a withdraw to 'recipient' on 'toChain' (both required). Exact-in, exact-out ('toTokenAmount') or, on swidge only, the whole balance of 'fromToken' ('useMaxAmount'); not FLEX_INPUT. Needs 'apiKey' or 'baseUrl'; 'fromChain' and 'refundAddress' do not apply (refunds go back into the balance) (default: false).
 * @property {boolean} [toIntentsBalance] - True to move the output into a public NEAR Intents balance (1Click recipient type INTENTS); not supported (default: false).
 * @property {boolean} [allowUnchecksummedRecipient] - True to allow a private send to another owner's 0x id (EVM or Tron owner) without an EIP-55 checksum (default: false).
 */

/**
 * The options of {@link NearIntentsSwidgeProtocol#createShieldDeposit}.
 *
 * @typedef {Object} ShieldDepositOptions
 * @property {string | number} fromChain - The chain the deposit is paid on: a WDK blockchain name, 1Click chain id or EVM chain id.
 * @property {string} fromToken - The token paid: 'native', a contract address or a 1Click asset id on 'fromChain'.
 * @property {string} toToken - The token the NEAR Confidential Balance receives: 'native', a contract address or a 1Click asset id on 'toChain'.
 * @property {string | number} [toChain] - The chain of 'toToken' (default: 'fromChain').
 * @property {number | bigint} fromTokenAmount - The exact amount to pay, in base units.
 * @property {string} refundAddress - The address on 'fromChain' that receives refunds: usually the paying account's address.
 * @property {number} [slippage] - The slippage tolerance, as a decimal from 0 to below 1 (default: the 'defaultSlippage' configuration, else 0.01).
 */

/**
 * A shield deposit: a live 1Click quote into the bound account's NEAR Confidential Balance, for
 * another account or wallet to pay.
 *
 * @typedef {Object} ShieldDeposit
 * @property {string} id - The swidge id: the deposit address, or '<address>#<memo>'. 1Click shows the status of a shield only to the signed-in owner (getSwidgeStatus); waitForConfidentialSettlement confirms it from the balance.
 * @property {string} depositAddress - The one-time 1Click deposit address to pay.
 * @property {string} [depositMemo] - The memo the payment must carry, if the quote has one.
 * @property {string} fromChain - The 1Click id of the chain the payment is made on.
 * @property {string} fromToken - The 1Click asset id of the token to pay.
 * @property {string} [fromTokenAddress] - The contract address of the token to pay, or undefined for the native token.
 * @property {bigint} amountIn - The exact amount to pay, in base units.
 * @property {string} toToken - The 1Click asset id the NEAR Confidential Balance receives.
 * @property {bigint} toTokenAmount - The expected amount the NEAR Confidential Balance receives, in base units.
 * @property {bigint} toTokenAmountMin - The amount the NEAR Confidential Balance receives at least, after slippage, in base units.
 * @property {string} recipient - The owner id of the NEAR Confidential Balance that receives the output.
 * @property {SwidgeFee[]} fees - The itemised 1Click and app fees; the payer's network fee is not included.
 * @property {number} expiry - Unix timestamp (seconds) of the quote deadline; later payments are refunded.
 * @property {string} [correlationId] - The 1Click correlation id, for support requests.
 * @property {OneClickQuoteResponse} quoteResponse - The verified 1Click quote response.
 */

/**
 * The amount options of a max. send.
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
 * @property {NearIntentsSwidgeStatusOptions} [statusOptions] - The chain hints passed to every getSwidgeStatus call.
 */

/**
 * The NEAR Intents specific options of {@link NearIntentsSwidgeProtocol#getSwidgeStatus}.
 *
 * @typedef {Object} NearIntentsSwidgeStatusExtraOptions
 * @property {boolean} [confidential] - True if the id is a shield or a spend of a NEAR Confidential Balance, for ids this process did not quote: the account's session goes with the request, and a 1Click 404 throws ConfidentialStatusUnavailableError (default: false; ids this process quoted are known).
 */

/**
 * The options of {@link NearIntentsSwidgeProtocol#getSwidgeStatus}: the base chain hints plus the
 * NEAR Intents specific options.
 *
 * @typedef {SwidgeStatusOptions & NearIntentsSwidgeStatusExtraOptions} NearIntentsSwidgeStatusOptions
 */

/**
 * The kind of a NEAR Confidential Balance operation: 'shield' (a deposit from a chain into the
 * balance), 'private-swap' (from one token of the balance to another), 'private-send' (to the
 * balance of another owner id) or 'withdraw' (to an address on a chain).
 *
 * @typedef {'shield' | 'private-swap' | 'private-send' | 'withdraw'} ConfidentialOperation
 */

/**
 * An expected and an observed change of one token in a NEAR Confidential Balance.
 *
 * @typedef {Object} ConfidentialBalanceChange
 * @property {string} token - The 1Click asset id.
 * @property {bigint} expected - The expected change, in base units: the quoted input for a debit (for an exact-out spend, which may get part of it back, any debit settles), the quoted min. output for a credit.
 * @property {bigint} observed - The observed change since the read before the operation, in base units: the decrease for a debit, the increase for a credit (negative if it moved the other way).
 */

/**
 * The outcome of {@link NearIntentsSwidgeProtocol#waitForConfidentialSettlement}.
 *
 * @typedef {Object} ConfidentialSettlement
 * @property {ConfidentialSettlementState} status - 'SETTLED' if the balance shows every expected change; 'TIMEOUT' if it does not after 'timeoutMs' (the operation may be pending, refunded or failed); 'NOT_EXECUTED' for the error of a spend 1Click rejected (CONFIDENTIAL_SUBMIT_REJECTED) whose first read shows no change.
 * @property {ConfidentialOperation} operation - The kind of operation.
 * @property {string} id - The swidge id of the operation.
 * @property {ConfidentialBalanceChange} [debit] - The debit of the origin token, for a spend.
 * @property {ConfidentialBalanceChange} [credit] - The credit of the destination token, for a shield or a private swap.
 * @property {ConfidentialBalanceEntry[]} balances - The last read of the NEAR Confidential Balance.
 * @property {number} reads - How many times the balance was read.
 * @property {true} [unexpectedAfterRejection] - Set if 1Click rejected the spend (CONFIDENTIAL_SUBMIT_REJECTED) and the balance changed anyway: the wait went on as usual; report it with 'supportText()'.
 * @property {SupportInfo} [support] - On 'TIMEOUT', and with 'unexpectedAfterRejection': the support page and what support needs to find the operation.
 * @property {() => string} [supportText] - With 'support': renders a plain ticket body from it (not enumerable).
 */

/**
 * The outcome of a settlement wait: 'SETTLED', 'TIMEOUT' or 'NOT_EXECUTED'.
 *
 * @typedef {'SETTLED' | 'TIMEOUT' | 'NOT_EXECUTED'} ConfidentialSettlementState
 */

/**
 * The options of {@link NearIntentsSwidgeProtocol#waitForConfidentialSettlement}.
 *
 * @typedef {Object} ConfidentialSettlementOptions
 * @property {ConfidentialBalanceEntry[]} [before] - The NEAR Confidential Balance read before the operation, from getConfidentialBalances (default: the result's 'confidentialBalanceBefore'; a shield has none, so it needs this option).
 * @property {number} [intervalMs] - The polling interval, in ms, a non-negative integer (default: 5000).
 * @property {number} [timeoutMs] - How long to wait for the expected changes, in ms, a non-negative integer (default: 3600000).
 * @property {AbortSignal} [signal] - A signal that stops the wait.
 */

/**
 * A shield or spend of a NEAR Confidential Balance to confirm: the result of swidge with
 * 'toConfidentialBalance' or 'fromConfidentialBalance', a shield deposit of createShieldDeposit,
 * or the error of a spend whose signed intent was submitted ('CONFIDENTIAL_SUBMIT_REJECTED' or
 * 'INTENT_OUTCOME_UNKNOWN', which carry the spend's quote and the balance read before it).
 *
 * @typedef {NearIntentsSwidgeResult | ShieldDeposit | IntentErrorDetails} ConfidentialSettlementTarget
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
 * @property {'INSUFFICIENT_BALANCE' | 'ESTIMATE_FAILED' | 'UNSUPPORTED'} reason - Why: the balance does not cover the simulated deposit ('INSUFFICIENT_BALANCE'), the simulated deposit failed with a revert or a transaction or transfer error ('ESTIMATE_FAILED'), or no account is bound, the wallet returned no fee, or the quote spends from a NEAR Confidential Balance, which sends no chain transaction and has no network fee ('UNSUPPORTED').
 * @property {unknown} [cause] - The wallet's error, for 'INSUFFICIENT_BALANCE' and 'ESTIMATE_FAILED'.
 */

/**
 * The outcome of the network fee estimate of a quote.
 *
 * @typedef {NetworkFeeEstimateAvailable | NetworkFeeEstimateUnavailable} NetworkFeeEstimate
 */

/**
 * How the account pays the deposit's network fee: 'native' (the chain's gas token), 'token' (a
 * gasless account pays in a token) or 'sponsored' (a sponsor pays; also a spend from a NEAR
 * Confidential Balance, whose signed intent 1Click executes without a fee from the account).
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
 * @property {DepositHashType} hashType - What 'hash' identifies: an on-chain transaction, an ERC-4337 UserOperation or a Tron gas-free transfer; 'intent' for a spend from a NEAR Confidential Balance, which has no 'hash'.
 * @property {boolean} depositSubmitted - True if the deposit was reported to 1Click: the deposit hash (POST /v0/deposit/submit), or for a spend from a NEAR Confidential Balance the signed intent (POST /v0/submit-intent).
 * @property {string} [intentHash] - The hash of the signed intent 1Click accepted, for a spend from a NEAR Confidential Balance only.
 * @property {ConfidentialBalanceEntry[]} [confidentialBalanceBefore] - For a spend from a NEAR Confidential Balance only: the amounts of the origin and destination tokens in the fresh balance read taken before the live quote, which waitForConfidentialSettlement compares with.
 * @property {ProviderError | ValueError} [depositSubmitError] - Why the deposit hash was not reported, if it was not: a ProviderError with reason MISSING_TX_HASH (the wallet returned no hash) or NOT_A_CHAIN_TX_HASH (the wallet returned a UserOperation hash or a gas-free transfer id), or the error of the report: a OneClickApiError if the 1Click API failed, a OneClickRequestError if 1Click rejected it.
 * @property {string} [correlationId] - The 1Click correlation id, for support requests: of the quote, or for a spend from a NEAR Confidential Balance of the intent submission.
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
 * @property {SupportInfo} [support] - If the status is 'failed': the support page and what support needs to find the swidge.
 * @property {() => string} [supportText] - With 'support': renders a plain ticket body from it (not enumerable).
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
 * A spend from a NEAR Confidential Balance, checked and resolved, before its amount is final.
 *
 * @internal
 * @typedef {Object} SpendPlan
 * @property {SpendTokens} tokens - The resolved tokens and recipient.
 * @property {ExactSwapType} swapType - 'EXACT_OUTPUT' with 'toTokenAmount', else 'EXACT_INPUT' (with 'fromTokenAmount' or a max. spend).
 * @property {bigint} [amount] - The input (exact-in) or output (exact-out) amount, or undefined for a max. spend.
 * @property {(amount: bigint) => QuoteRequestPlan} build - Builds the quote request for an amount.
 */

/**
 * A live quote that passed every check before the deposit.
 *
 * @internal
 * @typedef {Object} PreparedDepositReady
 * @property {QuoteContext} context - The resolved chains, tokens and settings of the request.
 * @property {bigint} amountIn - The input amount: the quoted amountIn.
 * @property {OneClickQuoteResponse} response - The verified live quote.
 * @property {string} depositAddress - The quote's deposit address.
 * @property {string} [depositMemo] - The quote's deposit memo, if it has one.
 * @property {bigint} [networkFee] - The network fee estimate of the deposit, if the wallet returned one.
 * @property {SwidgeFee[]} fees - The itemised fees.
 * @property {number} receivedAt - When the live quote was received (ms since epoch).
 * @property {undefined} [shortfall] - Never set: the balances cover the deposit.
 */

/**
 * The balance shortfall that stopped a deposit, before or after the live quote.
 *
 * @internal
 * @typedef {Object} PreparedDepositShortfall
 * @property {QuoteContext} context - The resolved chains, tokens and settings of the request.
 * @property {bigint} amountIn - The input amount: the quoted amountIn, or the requested amount if the balance check stopped the quote.
 * @property {bigint} [networkFee] - The network fee estimate of the deposit, if the live quote was requested and the wallet returned one.
 * @property {SwidgeError} shortfall - The balance error.
 */

/**
 * A live quote that passed every check before the deposit, or the balance shortfall that stopped
 * it.
 *
 * @internal
 * @typedef {PreparedDepositReady | PreparedDepositShortfall} PreparedDeposit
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

/**
 * The NEAR Confidential Balance a shield quote delivers into.
 *
 * @internal
 * @typedef {Object} ShieldTarget
 * @property {string} recipient - The owner id of the bound account's NEAR Confidential Balance.
 * @property {boolean} external - True if another account pays the deposit (createShieldDeposit): the source chain is not checked against the bound account, and the refund address comes from the options.
 */

/**
 * A verified live quote's deposit address and memo.
 *
 * @internal
 * @typedef {Object} QuoteDeposit
 * @property {string} depositAddress - The deposit address, valid on the source chain.
 * @property {string} [depositMemo] - The deposit memo, if the quote has one.
 */

/** The default slippage tolerance: 1%. */
const DEFAULT_SLIPPAGE = 0.01

// For a spend from the NEAR Confidential Balance this is the price freshness check: 1Click may
// execute the signed intent until its deadline, about 72 hours ahead (seen on mainnet, 2026-12-17).

/**
 * Default max. age of a quote when its deposit is sent or its spend intent is signed: 2 minutes.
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
  NearIntentsErrorReason.RATE_LIMITED
])

/** The reasons of a ConfidentialSwapError that ask for a new sign-in. */
const SESSION_REASONS = new Set([ConfidentialSwapErrorReason.SESSION_REQUIRED, ConfidentialSwapErrorReason.SESSION_EXPIRED])

/** Max. length of a deposit memo sent as a TON text comment. */
const MAX_TON_COMMENT_LENGTH = 120

/** How many characters of a refused deposit memo the error message shows. */
const MEMO_PREVIEW_LENGTH = 40

/** The 1Click chain of NEAR Intents accounts: the deposit address of a spend from a NEAR Confidential Balance is one. */
const NEAR_CHAIN = 'near'

/** The base64 prefixes of serialized TON cells, which a memo sent as a text comment must not start with. */
const TON_BOC_PREFIXES = ['te6c', 'aP9l', 'rMOn']

/**
 * The token cache scope of the global fetch function.
 *
 * @type {Record<string, never>}
 */
const GLOBAL_FETCH_SCOPE = {}

/**
 * A wallet account, as far as the disposal check before a swidge reads it.
 *
 * @internal
 * @typedef {Object} DisposableAccount
 * @property {boolean} [disposed] - True once the account has been disposed, if the account exposes it.
 */

/**
 * The max. send flag of the swidge options, as the amount resolution reads it.
 *
 * @internal
 * @typedef {Object} MaxAmountFlag
 * @property {boolean} [useMaxAmount] - True for a max. send.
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
 * The wallet's result of a deposit send.
 *
 * @internal
 * @typedef {Object} DepositSendResult
 * @property {string} [hash] - The hash the wallet returned: a transaction hash, a UserOperation hash or a gas-free transfer id.
 * @property {bigint} [fee] - The fee the wallet charged, if it returned one.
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
   * @throws {ValueError} If 'apiKey' is blank.
   * @throws {ValueError} If 'fetch' is not set and the runtime has no global fetch.
   * @throws {ValueError} If 'baseUrl' is not a valid http(s) url.
   * @throws {ValueError} If 'baseUrl' contains credentials.
   * @throws {ValueError} If 'supportUrl' is not a valid https url.
   * @throws {ValueError} If 'supportUrl' contains credentials.
   * @throws {ValueError} If 'timeoutMs', 'retries' or 'retryDelayMs' is not a non-negative integer.
   * @throws {ValueError} If 'appName' has no valid characters.
   * @throws {ValueError} If an 'appFees' recipient is blank.
   * @throws {ValueError} If an 'appFees' fee is not a non-negative integer.
   * @throws {ValueError} If the 'appFees' add up to more than 475 bps keyless, or 500 bps with 'apiKey', 'baseUrl' or 'quoteProvider'.
   * @throws {ValueError} If 'defaultSlippage' is not a decimal from 0 to below 1.
   * @throws {ValueError} If 'deadlineMs' is not a positive integer.
   * @throws {ValueError} If 'quoteWaitingTimeMs' or 'tokenCacheTtlMs' is not a non-negative integer.
   * @throws {ValueError} If 'maxNetworkFeeBps' or 'maxProtocolFeeBps' is not a non-negative number.
   * @throws {ValueError} If 'quoteSigningPublicKey' is not an ed25519 public key.
   * @throws {ValueError} If 'maxQuoteAgeMs' is not a positive integer.
   * @throws {ValueError} If 'maxAmountFeeMultiplier' is not between 1 and 100.
   * @throws {ValueError} If 'confidentialBalance.sessionDeadlineMs' is not an integer from 1 to 3600000.
   * @throws {ValueError} If 'confidentialBalance.nonceSalt' is not 8 hex characters.
   * @throws {ValueError} If 'confidentialBalance.maxIntentLifetimeMs' is not an integer from 1 to 345600000.
   * @throws {ValueError} If 'confidentialBalance.verifyingContracts' is empty.
   * @throws {ValueError} If 'confidentialBalance.nearRpcUrl' is an empty list or lists more than 5 urls.
   * @throws {ValueError} If 'confidentialBalance.nearRpcUrl' is, or lists, a url that is not a valid https url.
   * @throws {ValueError} If 'confidentialBalance.nearRpcUrl' is, or lists, a url that contains credentials.
   * @throws {ValueError} If 'confidentialBalance.owner' has a 'family' other than 'evm', 'solana' or 'tron', an 'index' that is not an integer from 0 to 2147483647, an 'accountId' that is not a lowercase owner id of its family or is a burn id, or a blank 'blockchain'.
   */

  /**
   * Creates a new read-only swidge protocol. Quotes, status and discovery work with it.
   *
   * @overload
   * @param {IWalletAccountReadOnly} account - The wallet account to use to interact with the protocol.
   * @param {NearIntentsSwidgeProtocolConfig} [config] - The NEAR Intents protocol configuration.
   * @throws {ValueError} If 'apiKey' is blank.
   * @throws {ValueError} If 'fetch' is not set and the runtime has no global fetch.
   * @throws {ValueError} If 'baseUrl' is not a valid http(s) url.
   * @throws {ValueError} If 'baseUrl' contains credentials.
   * @throws {ValueError} If 'supportUrl' is not a valid https url.
   * @throws {ValueError} If 'supportUrl' contains credentials.
   * @throws {ValueError} If 'timeoutMs', 'retries' or 'retryDelayMs' is not a non-negative integer.
   * @throws {ValueError} If 'appName' has no valid characters.
   * @throws {ValueError} If an 'appFees' recipient is blank.
   * @throws {ValueError} If an 'appFees' fee is not a non-negative integer.
   * @throws {ValueError} If the 'appFees' add up to more than 475 bps keyless, or 500 bps with 'apiKey', 'baseUrl' or 'quoteProvider'.
   * @throws {ValueError} If 'defaultSlippage' is not a decimal from 0 to below 1.
   * @throws {ValueError} If 'deadlineMs' is not a positive integer.
   * @throws {ValueError} If 'quoteWaitingTimeMs' or 'tokenCacheTtlMs' is not a non-negative integer.
   * @throws {ValueError} If 'maxNetworkFeeBps' or 'maxProtocolFeeBps' is not a non-negative number.
   * @throws {ValueError} If 'quoteSigningPublicKey' is not an ed25519 public key.
   * @throws {ValueError} If 'maxQuoteAgeMs' is not a positive integer.
   * @throws {ValueError} If 'maxAmountFeeMultiplier' is not between 1 and 100.
   * @throws {ValueError} If 'confidentialBalance.sessionDeadlineMs' is not an integer from 1 to 3600000.
   * @throws {ValueError} If 'confidentialBalance.nonceSalt' is not 8 hex characters.
   * @throws {ValueError} If 'confidentialBalance.maxIntentLifetimeMs' is not an integer from 1 to 345600000.
   * @throws {ValueError} If 'confidentialBalance.verifyingContracts' is empty.
   * @throws {ValueError} If 'confidentialBalance.nearRpcUrl' is an empty list or lists more than 5 urls.
   * @throws {ValueError} If 'confidentialBalance.nearRpcUrl' is, or lists, a url that is not a valid https url.
   * @throws {ValueError} If 'confidentialBalance.nearRpcUrl' is, or lists, a url that contains credentials.
   * @throws {ValueError} If 'confidentialBalance.owner' has a 'family' other than 'evm', 'solana' or 'tron', an 'index' that is not an integer from 0 to 2147483647, an 'accountId' that is not a lowercase owner id of its family or is a burn id, or a blank 'blockchain'.
   */

  /**
   * Creates a new swidge protocol.
   *
   * @overload
   * @param {IWalletAccount} account - The wallet account to use to interact with the protocol.
   * @param {NearIntentsSwidgeProtocolConfig} [config] - The NEAR Intents protocol configuration.
   * @throws {ValueError} If 'apiKey' is blank.
   * @throws {ValueError} If 'fetch' is not set and the runtime has no global fetch.
   * @throws {ValueError} If 'baseUrl' is not a valid http(s) url.
   * @throws {ValueError} If 'baseUrl' contains credentials.
   * @throws {ValueError} If 'supportUrl' is not a valid https url.
   * @throws {ValueError} If 'supportUrl' contains credentials.
   * @throws {ValueError} If 'timeoutMs', 'retries' or 'retryDelayMs' is not a non-negative integer.
   * @throws {ValueError} If 'appName' has no valid characters.
   * @throws {ValueError} If an 'appFees' recipient is blank.
   * @throws {ValueError} If an 'appFees' fee is not a non-negative integer.
   * @throws {ValueError} If the 'appFees' add up to more than 475 bps keyless, or 500 bps with 'apiKey', 'baseUrl' or 'quoteProvider'.
   * @throws {ValueError} If 'defaultSlippage' is not a decimal from 0 to below 1.
   * @throws {ValueError} If 'deadlineMs' is not a positive integer.
   * @throws {ValueError} If 'quoteWaitingTimeMs' or 'tokenCacheTtlMs' is not a non-negative integer.
   * @throws {ValueError} If 'maxNetworkFeeBps' or 'maxProtocolFeeBps' is not a non-negative number.
   * @throws {ValueError} If 'quoteSigningPublicKey' is not an ed25519 public key.
   * @throws {ValueError} If 'maxQuoteAgeMs' is not a positive integer.
   * @throws {ValueError} If 'maxAmountFeeMultiplier' is not between 1 and 100.
   * @throws {ValueError} If 'confidentialBalance.sessionDeadlineMs' is not an integer from 1 to 3600000.
   * @throws {ValueError} If 'confidentialBalance.nonceSalt' is not 8 hex characters.
   * @throws {ValueError} If 'confidentialBalance.maxIntentLifetimeMs' is not an integer from 1 to 345600000.
   * @throws {ValueError} If 'confidentialBalance.verifyingContracts' is empty.
   * @throws {ValueError} If 'confidentialBalance.nearRpcUrl' is an empty list or lists more than 5 urls.
   * @throws {ValueError} If 'confidentialBalance.nearRpcUrl' is, or lists, a url that is not a valid https url.
   * @throws {ValueError} If 'confidentialBalance.nearRpcUrl' is, or lists, a url that contains credentials.
   * @throws {ValueError} If 'confidentialBalance.owner' has a 'family' other than 'evm', 'solana' or 'tron', an 'index' that is not an integer from 0 to 2147483647, an 'accountId' that is not a lowercase owner id of its family or is a burn id, or a blank 'blockchain'.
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
    this._authenticated = apiKey !== undefined || config.baseUrl !== undefined || config.quoteProvider !== undefined

    /**
     * The validated app fees, or undefined if none are configured.
     *
     * @private
     * @type {AppFee[] | undefined}
     */
    this._appFees = validateAppFees(config.appFees, this._authenticated)

    if (config.defaultSlippage !== undefined) this._toSlippageBps(config.defaultSlippage, 'defaultSlippage')

    toIntegerOption(config.deadlineMs, 'deadlineMs', { positive: true, unit: ' (ms)' })
    toIntegerOption(config.quoteWaitingTimeMs, 'quoteWaitingTimeMs', { unit: ' (ms)' })
    toIntegerOption(config.tokenCacheTtlMs, 'tokenCacheTtlMs', { unit: ' (ms)' })

    /**
     * The fee caps of the configuration, in bps of the input amount; per-call caps override them.
     *
     * @private
     * @type {FeeCaps}
     */
    this._feeCaps = {
      maxNetworkFeeBps: toFeeCap(config.maxNetworkFeeBps, 'maxNetworkFeeBps'),
      maxProtocolFeeBps: toFeeCap(config.maxProtocolFeeBps, 'maxProtocolFeeBps')
    }

    if (config.quoteSigningPublicKey !== undefined && !isValidPublicKey(config.quoteSigningPublicKey)) {
      throw new ValueError("The 'quoteSigningPublicKey' option must be an ed25519 public key ('ed25519:<base58>').")
    }

    toIntegerOption(config.maxQuoteAgeMs, 'maxQuoteAgeMs', { positive: true, unit: ' (ms)' })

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
     * @type {SourceChainCache}
     */
    this._sourceChainCache = {}

    /**
     * The support page every uncertain outcome points to: the 'supportUrl' option, else the NEAR
     * Intents support page.
     *
     * @private
     * @type {string}
     */
    this._supportUrl = resolveSupportUrl(config.supportUrl)

    validateConfidentialBalanceConfig(config.confidentialBalance)
  }

  /**
   * Quotes the estimated costs and output of a swidge operation. Returns a non-binding quote; the
   * actual execution is performed by {@link swidge}.
   *
   * The quote is a dry 1Click quote: no deposit address is created. The quote's signature and
   * echoed request are verified. The network fee of the deposit is estimated with the bound
   * account; a quote needs no balance: if the wallet cannot simulate the deposit (e.g. an
   * unfunded wallet's transfer reverts), the quote has no network fee and 'networkFeeEstimate'
   * says why. With 'useMaxAmount', the input amount is the max. amount computed with
   * {@link getMaxSwidgeAmount}. Without 'apiKey', 'baseUrl' or 'quoteProvider', quotes are keyless
   * and public only. The quote request is never retried.
   *
   * With 'toConfidentialBalance', the quote is a shield into the bound account's NEAR
   * Confidential Balance (recipient type CONFIDENTIAL_INTENTS, recipient the owner id, swap type
   * EXACT_INPUT); the account's session token, if it has a valid one, is sent with the quote.
   *
   * With 'fromConfidentialBalance', the quote is a spend from the bound account's NEAR
   * Confidential Balance (deposit and refund type CONFIDENTIAL_INTENTS, refunds to the owner id,
   * swap type EXACT_INPUT or EXACT_OUTPUT): a withdraw to 'recipient' on 'toChain', or with
   * 'toConfidentialBalance' a private swap inside the balance or a private send to another
   * owner id. The quote is a preview: it needs no session and reads no balance (so it cannot
   * quote 'useMaxAmount'); the account's session token, if it has a valid one, is sent with it. A
   * spend sends no chain transaction, so the quote has no network fee ('networkFeeEstimate'
   * UNSUPPORTED, 'networkFeeMode' 'sponsored').
   *
   * @example
   * const quote = await protocol.quoteSwidge({
   *   fromToken: '0xdAC17F958D2ee523a2206206994597C13D831ec7', // USDT on Ethereum
   *   toToken: '0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9', // USDT0 on Arbitrum
   *   toChain: 'arbitrum',
   *   fromTokenAmount: 10_000_000n
   * })
   * @param {NearIntentsSwidgeOptions} options - The tokens, chains and amount (exact-in, exact-out or max. send) to quote, and the optional recipient, refund address, slippage, min. output, swap type, confidentiality, shield and spend flags.
   * @returns {Promise<NearIntentsSwidgeQuote>} The quoted swidge details: the input and output amounts, the itemised fees, the expiry, and the swap type, confidentiality and network fee estimate of the quote.
   * @throws {ReadOnlyAccountRequiredError} If no account is bound and the 'refundAddress' option is missing.
   * @throws {ReadOnlyAccountRequiredError} If 'useMaxAmount' is set and no account is bound.
   * @throws {ReadOnlyAccountRequiredError} If 'toConfidentialBalance' or 'fromConfidentialBalance' is set and no account is bound.
   * @throws {ValueError} If the swidge options are not valid (including recipient and refund address formats).
   * @throws {ValueError} If 'toIntentsBalance' is true: moving funds into a public NEAR Intents balance is not supported; nothing is requested.
   * @throws {ValueError} If 'toConfidentialBalance' is set without 'fromConfidentialBalance' (a shield) with 'toTokenAmount' or a swap type other than EXACT_INPUT.
   * @throws {ValueError} If 'toConfidentialBalance' or 'fromConfidentialBalance' is set with 'confidential: false'.
   * @throws {ValueError} If 'toConfidentialBalance' is set without 'fromConfidentialBalance' (a shield) with a 'recipient' other than the owner id.
   * @throws {ValueError} If 'fromConfidentialBalance' is set with more than one of 'fromTokenAmount', 'toTokenAmount' and 'useMaxAmount'.
   * @throws {ValueError} If 'fromConfidentialBalance' is set with the swap type FLEX_INPUT.
   * @throws {ValueError} If 'fromConfidentialBalance' is set with a swap type that does not match the amount option ('EXACT_OUTPUT' needs 'toTokenAmount').
   * @throws {ValueError} If 'fromConfidentialBalance' is set with 'useMaxAmount': the max. of a spend is the balance, which a quote does not read.
   * @throws {ValueError} If 'fromConfidentialBalance' is set with 'fromChain'.
   * @throws {ValueError} If 'fromConfidentialBalance' is set with 'refundAddress'.
   * @throws {ValueError} If 'fromConfidentialBalance' is set without 'toConfidentialBalance', and 'toChain' is missing.
   * @throws {ValueError} If 'fromConfidentialBalance' is set without 'toConfidentialBalance', and 'recipient' is missing.
   * @throws {ValueError} If 'fromConfidentialBalance' is set and 'fromToken' is not a 1Click asset id.
   * @throws {ValueError} If 'fromConfidentialBalance' and 'toConfidentialBalance' are set without 'toChain', and 'toToken' is not a 1Click asset id.
   * @throws {ValueError} If 'fromConfidentialBalance' and 'toConfidentialBalance' are set with a 'recipient' that is not a NEAR Confidential Balance owner id ('0x' and 40 hex characters, with a valid EIP-55 checksum when in mixed case; a Tron 'T...' address with a valid checksum; or 64 lowercase hex characters).
   * @throws {ValueError} If 'fromConfidentialBalance' and 'toConfidentialBalance' are set with another owner id as 'recipient' that nobody can sign for by an obvious pattern: the zero address or key, a burn address such as 0x...dEaD, a precompile, or one digit repeated.
   * @throws {ValueError} If 'fromConfidentialBalance' and 'toConfidentialBalance' are set with another owner's 0x id as 'recipient' without an EIP-55 checksum (in one letter case, or with no letters), and 'allowUnchecksummedRecipient' is not true.
   * @throws {ValueError} If 'fromConfidentialBalance' and 'toConfidentialBalance' are set, the recipient is the owner id (or unset), and 'fromToken' and 'toToken' are the same asset (a no-op).
   * @throws {ValueError} If 'fromConfidentialBalance' and 'toConfidentialBalance' are set, the recipient is another owner id, and 'toToken' is another asset than 'fromToken'.
   * @throws {OneClickRequestError} If 1Click rejects the request (unsupported pair, amount too low, invalid recipient).
   * @throws {InvalidTokenError} If the from or to token is not supported by 1Click on its chain.
   * @throws {QuoteVerificationError} If the quote is malformed (reason INVALID_RESPONSE), its signature is invalid (INVALID_SIGNATURE) or it does not match the request (QUOTE_MISMATCH).
   * @throws {ConfidentialSwapError} If 1Click refuses a confidential quote.
   * @throws {ConfidentialSwapError} If 'toConfidentialBalance' or 'fromConfidentialBalance' is set with a 'quoteProvider' (reason CONFIDENTIAL_QUOTE_PROVIDER_UNSUPPORTED); nothing is requested.
   * @throws {ConfidentialSwapError} If 'toConfidentialBalance' or 'fromConfidentialBalance' is set without 'apiKey' or 'baseUrl' (reason CONFIDENTIAL_AUTHENTICATION_REQUIRED); nothing is requested.
   * @throws {ConfidentialSwapError} If 'toConfidentialBalance' or 'fromConfidentialBalance' is set, 'confidentialBalance.owner' is not set, and the account cannot own a NEAR Confidential Balance (reason CONFIDENTIAL_OWNER_UNSUPPORTED).
   * @throws {ConfidentialSwapError} If 'fromConfidentialBalance' is set, 'confidentialBalance.owner' is set and the bound account is not that owner (reason CONFIDENTIAL_NOT_OWNER); nothing is requested. Spend with the protocol of the owner account.
   * @throws {ConfidentialSwapError} If 'toConfidentialBalance' or 'fromConfidentialBalance' is set and 1Click requires a NEAR Confidential Balance session for the quote (reason CONFIDENTIAL_SESSION_REQUIRED), or refuses the session even renewed with its refresh token (CONFIDENTIAL_SESSION_EXPIRED); the error has 'reauth': call ensureConfidentialSession on that account and quote again. Nothing is signed.
   * @throws {ProviderError} If the 1Click API (or the quote provider) fails.
   * @throws {ProviderError} If an EVM account's provider fails to return its chain id (reason CHAIN_ID_READ_FAILED).
   * @throws {ProviderError} If the wallet fails the fee estimate with an error that is not a failed simulation of the deposit (a revert, a balance error, a transaction or transfer error): a ProviderError of the wallet passes through unchanged, any other error becomes a ProviderError with reason NETWORK_FEE_ESTIMATE_FAILED and the wallet's error as 'cause'.
   * @throws {ProviderError} If 'useMaxAmount' is set and the wallet fails to read the balance (reason BALANCE_READ_FAILED) or to estimate the gas reserve (NETWORK_FEE_ESTIMATE_FAILED); the wallet's error is the 'cause'.
   * @throws {ProviderRequiredError} If the wallet account is not connected to a provider (the wallet's error, passed through unchanged).
   * @throws {SwidgeError} If the swidge fails with an error: the quoted minimum output is below 'minAmountOut' (reason COULD_NOT_MET_THRESHOLD), the max. amount is zero or the balance does not cover the gas reserve (INSUFFICIENT_BALANCE, INSUFFICIENT_TOKEN_BALANCE), a wallet policy denies the fee estimate (POLICY_VIOLATION), the account has been disposed (ACCOUNT_DISPOSED), or the wallet fails to estimate the gas reserve with a transaction or transfer error (NETWORK_FEE_ESTIMATE_FAILED). The wallet's error is the 'cause'.
   */
  async quoteSwidge (options) {
    refuseIntentsBalance(options)
    if (options.fromConfidentialBalance === true) return this._quoteSpend(options)

    const shield = await this._shieldTarget(options, 'quoteSwidge')
    const resolved = await this._resolveAmountOptions(options)
    const { request, context } = await this._buildQuoteRequest(resolved, true, shield)
    const response = await this._requestQuote(request, context)

    const amountIn = BigInt(response.quote.amountIn)
    this._checkMinAmountOut(resolved, response)

    /** @type {bigint | undefined} */
    let networkFee
    /** @type {NetworkFeeEstimate} */
    let networkFeeEstimate = { available: false, reason: 'UNSUPPORTED' }
    if (context.address !== undefined) {
      const account = /** @type {IWalletAccountReadOnly} */ (this._account)
      const native = isNativeToken(context.originToken)
      try {
        networkFee = await estimateNetworkFee(account, context.originToken, context.address, amountIn)
        if (networkFee !== undefined) networkFeeEstimate = { available: true }
      } catch (error) {
        // Only a failed simulation of the deposit (e.g. the transfer of an unfunded wallet
        // reverts) leaves the quote without the network fee; any other failure is thrown.
        if (isFatalWalletError(error) || !isSimulationFailure(error, native)) {
          throw walletError(error, {
            contract: QUOTE_CONTRACT,
            reason: NearIntentsErrorReason.NETWORK_FEE_ESTIMATE_FAILED,
            native,
            action: `estimate the network fee of the ${context.originToken.symbol} deposit`
          })
        }
        networkFeeEstimate = {
          available: false,
          reason: balanceErrorReason(error, native) ? 'INSUFFICIENT_BALANCE' : 'ESTIMATE_FAILED',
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
      correlationId: correlationIdOf(response)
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
   * address. With 'useMaxAmount', the input amount is the max. amount computed with
   * {@link getMaxSwidgeAmount}. Only an on-chain transaction hash ('hashType' 'transaction') is
   * reported to 1Click and listed in 'transactions'. Without 'apiKey', 'baseUrl' or
   * 'quoteProvider', quotes are keyless and public only. The quote and deposit-submit requests
   * are never retried.
   *
   * With 'toConfidentialBalance', the swidge is a shield: the output goes into the bound
   * account's NEAR Confidential Balance (recipient type CONFIDENTIAL_INTENTS, recipient the owner
   * id, swap type EXACT_INPUT), and the deposit is sent from the account's chain with the same
   * checks. The account's session token, if it has a valid one, is sent with the quote. Read
   * {@link getConfidentialBalances} before it, then confirm it with
   * {@link waitForConfidentialSettlement} and that read as 'before'; with the owner signed in,
   * {@link getSwidgeStatus} also shows its 1Click status.
   *
   * With 'fromConfidentialBalance', the swidge spends from the bound account's NEAR
   * Confidential Balance: a withdraw to 'recipient' on 'toChain', or with 'toConfidentialBalance'
   * a private swap inside the balance or a private send to another owner id. The balance is read
   * fresh first (it needs the session from {@link authenticateConfidentialBalance}) and must hold
   * the amount, else nothing is quoted. With 'useMaxAmount' the input is the whole balance of
   * 'fromToken' from that read; with 'toTokenAmount' (exact-out) the balance must hold some of
   * 'fromToken', and after the live quote it must cover the quoted input, else nothing is
   * signed. Then one live quote (refunds go back into the balance), whose deposit address is marked
   * used; 1Click generates the intent (POST /v0/generate-intent), the module checks that it is
   * exactly a transfer of the quoted input to that deposit address and refuses anything else,
   * the account signs the exact payload string with `account.sign`, and the signed intent is
   * submitted (POST /v0/submit-intent). No chain transaction is sent and nothing is retried. The
   * result has the deposit address as 'id', no 'hash', no 'transactions', 'hashType' 'intent',
   * the 'intentHash' and 'confidentialBalanceBefore'; confirm it with
   * {@link waitForConfidentialSettlement} (with the owner signed in, {@link getSwidgeStatus} also
   * shows its 1Click status).
   *
   * @param {NearIntentsSwidgeOptions} options - The tokens, chains and amount (exact-in, exact-out or max. send) to swidge, and the optional recipient, refund address, slippage, min. output, swap type, confidentiality, shield and spend flags.
   * @param {SwidgeProtocolConfig} [config] - Optional fee caps for this call (maxNetworkFeeBps, maxProtocolFeeBps).
   * @returns {Promise<NearIntentsSwidgeResult>} The swidge execution result: the swidge id, the deposit hash (or for a spend the intent hash), the input and output amounts, the itemised fees, and the deposit address and verified 1Click quote of the deposit.
   * @throws {AccountRequiredError} If no account able to send transactions is bound.
   * @throws {AccountRequiredError} If 'fromConfidentialBalance' is set and no account able to sign is bound.
   * @throws {DisposalError} If the account has been disposed: checked before any quote (and before a spend's signature) when the account exposes 'disposed', otherwise the wallet's error is passed through unchanged.
   * @throws {ValueError} If the swidge options are not valid.
   * @throws {ValueError} If 'toIntentsBalance' is true: moving funds into a public NEAR Intents balance is not supported; nothing is requested.
   * @throws {ValueError} If 'toConfidentialBalance' is set without 'fromConfidentialBalance' (a shield) with 'toTokenAmount' or a swap type other than EXACT_INPUT.
   * @throws {ValueError} If 'toConfidentialBalance' or 'fromConfidentialBalance' is set with 'confidential: false'.
   * @throws {ValueError} If 'toConfidentialBalance' is set without 'fromConfidentialBalance' (a shield) with a 'recipient' other than the owner id.
   * @throws {ValueError} If 'fromConfidentialBalance' is set with more than one of 'fromTokenAmount', 'toTokenAmount' and 'useMaxAmount'.
   * @throws {ValueError} If 'fromConfidentialBalance' is set with the swap type FLEX_INPUT.
   * @throws {ValueError} If 'fromConfidentialBalance' is set with a swap type that does not match the amount option ('EXACT_OUTPUT' needs 'toTokenAmount').
   * @throws {ValueError} If 'fromConfidentialBalance' is set with 'fromChain'.
   * @throws {ValueError} If 'fromConfidentialBalance' is set with 'refundAddress'.
   * @throws {ValueError} If 'fromConfidentialBalance' is set without 'toConfidentialBalance', and 'toChain' is missing.
   * @throws {ValueError} If 'fromConfidentialBalance' is set without 'toConfidentialBalance', and 'recipient' is missing.
   * @throws {ValueError} If 'fromConfidentialBalance' is set and 'fromToken' is not a 1Click asset id.
   * @throws {ValueError} If 'fromConfidentialBalance' and 'toConfidentialBalance' are set without 'toChain', and 'toToken' is not a 1Click asset id.
   * @throws {ValueError} If 'fromConfidentialBalance' and 'toConfidentialBalance' are set with a 'recipient' that is not a NEAR Confidential Balance owner id ('0x' and 40 hex characters, with a valid EIP-55 checksum when in mixed case; a Tron 'T...' address with a valid checksum; or 64 lowercase hex characters).
   * @throws {ValueError} If 'fromConfidentialBalance' and 'toConfidentialBalance' are set with another owner id as 'recipient' that nobody can sign for by an obvious pattern: the zero address or key, a burn address such as 0x...dEaD, a precompile, or one digit repeated.
   * @throws {ValueError} If 'fromConfidentialBalance' and 'toConfidentialBalance' are set with another owner's 0x id as 'recipient' without an EIP-55 checksum (in one letter case, or with no letters), and 'allowUnchecksummedRecipient' is not true.
   * @throws {ValueError} If 'fromConfidentialBalance' and 'toConfidentialBalance' are set, the recipient is the owner id (or unset), and 'fromToken' and 'toToken' are the same asset (a no-op).
   * @throws {ValueError} If 'fromConfidentialBalance' and 'toConfidentialBalance' are set, the recipient is another owner id, and 'toToken' is another asset than 'fromToken'.
   * @throws {ValueError} If the deposit needs a memo the account cannot attach.
   * @throws {OneClickRequestError} If 1Click rejects the request (unsupported pair, amount too low, invalid recipient), or, for a spend, the intent generation.
   * @throws {InvalidTokenError} If the from or to token is not supported by 1Click on its chain.
   * @throws {QuoteVerificationError} If the quote is malformed (reason INVALID_RESPONSE), its signature is invalid (INVALID_SIGNATURE), it does not match the request (QUOTE_MISMATCH) or its deposit address is not valid (INVALID_DEPOSIT_ADDRESS).
   * @throws {QuoteVerificationError} If 'fromConfidentialBalance' is set and the live quote has a deposit memo (reason INVALID_RESPONSE); nothing is signed.
   * @throws {ConfidentialSwapError} If 1Click refuses a confidential quote.
   * @throws {ConfidentialSwapError} If 'toConfidentialBalance' or 'fromConfidentialBalance' is set with a 'quoteProvider' (reason CONFIDENTIAL_QUOTE_PROVIDER_UNSUPPORTED); nothing is requested.
   * @throws {ConfidentialSwapError} If 'toConfidentialBalance' or 'fromConfidentialBalance' is set without 'apiKey' or 'baseUrl' (reason CONFIDENTIAL_AUTHENTICATION_REQUIRED); nothing is requested.
   * @throws {ConfidentialSwapError} If 'toConfidentialBalance' or 'fromConfidentialBalance' is set, 'confidentialBalance.owner' is not set, and the account cannot own a NEAR Confidential Balance (reason CONFIDENTIAL_OWNER_UNSUPPORTED).
   * @throws {ConfidentialSwapError} If 'fromConfidentialBalance' is set, 'confidentialBalance.owner' is set and the bound account is not that owner (reason CONFIDENTIAL_NOT_OWNER); nothing is requested. Spend with the protocol of the owner account.
   * @throws {ConfidentialSwapError} If 'toConfidentialBalance' is set and 1Click requires a NEAR Confidential Balance session for the quote (reason CONFIDENTIAL_SESSION_REQUIRED), or refuses its session (CONFIDENTIAL_SESSION_EXPIRED; the live quote is never asked again, the session is renewed for the next attempt if it can be); the error has 'reauth': call ensureConfidentialSession and swidge again. Nothing is sent.
   * @throws {ConfidentialSwapError} If 'fromConfidentialBalance' is set and no session that stays valid for 10 minutes can be had without a signature: none for this 'baseUrl' and 'apiKey' (reason CONFIDENTIAL_SESSION_REQUIRED), or it cannot be renewed with its refresh token or 1Click refuses it even renewed (CONFIDENTIAL_SESSION_EXPIRED); the error has 'reauth' (call ensureConfidentialSession and swidge again). Thrown before the balance read, or before generate-intent if the session no longer covers the spend: nothing is signed.
   * @throws {ConfidentialSwapError} If 'fromConfidentialBalance' is set, 'cacheSession' is false and 1Click refuses the sign-in of the balance read (reason CONFIDENTIAL_AUTH_REJECTED); nothing is quoted.
   * @throws {ConfidentialSwapError} If 'fromConfidentialBalance' is set and the intent 1Click generated is not exactly a transfer of the quoted input from the balance to the quote's deposit address, signed by the owner, for an allowed verifying contract ('confidentialBalance.verifyingContracts'), with a strict RFC 3339 UTC deadline after now, not after the quote deadline and at most 'confidentialBalance.maxIntentLifetimeMs' from now, a versioned nonce whose deadline is not after the payload deadline, and no memo (or an empty one), as exactly one JSON object with no repeated key and no '\u' escape (reason CONFIDENTIAL_INTENT_REJECTED); nothing is signed.
   * @throws {ConfidentialSwapError} If 'fromConfidentialBalance' is set and 1Click rejects the signed intent before publishing it, with HTTP 400, 401 or 422 (e.g. 'Signed intent simulation failed') (reason CONFIDENTIAL_SUBMIT_REJECTED, 'outcome' 'rejected'): it was not executed and will not execute, and nothing was spent. With 'rejectedBy' 'intent' (HTTP 400 or 422) a new quote is safe; with 'rejectedBy' 'auth' (HTTP 401) the API key or session was refused: fix it before a new quote. The error has the IntentErrorDetails ('outcome', 'rejectedBy', 'id', 'depositAddress', 'intentDeadline', 'quoteResponse' and 'confidentialBalanceBefore') and the 1Click 'status', 'apiMessage' and 'correlationId'; waitForConfidentialSettlement(error) confirms it with one balance read ('NOT_EXECUTED').
   * @throws {QuoteExpiredError} If the quote is past its deadline or older than 'maxQuoteAgeMs'; request a new quote.
   * @throws {QuoteAlreadyUsedError} If a deposit was already sent to the quote's deposit address in this process.
   * @throws {ProviderError} If 'fromConfidentialBalance' is set and the submission of the signed intent fails in a way that does not tell whether 1Click executed it: a timeout, a network error, a 5xx or any HTTP status other than 400, 401 and 422, or a malformed answer (reason INTENT_OUTCOME_UNKNOWN, 'outcome' 'unknown'); the error has the IntentErrorDetails ('outcome', 'id', 'depositAddress', 'intentDeadline', 'correlationId', 'quoteResponse', 'confidentialBalanceBefore', 'support' and 'supportText()'); 1Click may still execute the intent until 'intentDeadline', so check again (waitForConfidentialSettlement(error); with the owner signed in, getSwidgeStatus) before a new quote, and if it stays unresolved open a ticket at the support page ('supportUrl', default https://near.com/support) with error.supportText().
   * @throws {ProviderError} If 'fromConfidentialBalance' is set and the wallet fails to sign the intent, or returns a signature in an unexpected format (reason INTENT_SIGN_FAILED); nothing was submitted.
   * @throws {ProviderError} If 'fromConfidentialBalance' is set with 'cacheSession' false and without 'nonceSalt', and the current salt of intents.near cannot be read from the NEAR RPC for the sign-in (reason NONCE_SALT_READ_FAILED); nothing is signed or quoted.
   * @throws {ProviderError} If the 1Click API (or the quote provider) fails.
   * @throws {ProviderError} If an EVM account's provider fails to return its chain id (reason CHAIN_ID_READ_FAILED).
   * @throws {ProviderError} If the deposit send fails with an error that does not tell whether it was broadcast, or with a wallet error that cannot carry 'id' and 'depositAddress' (reason DEPOSIT_OUTCOME_UNKNOWN); the error has the DepositErrorDetails ('id', 'depositAddress', 'outcome' 'unknown', 'support' and 'supportText()'), check getSwidgeStatus before a new quote, and if it stays unresolved open a ticket at the support page ('supportUrl', default https://near.com/support) with error.supportText(). A wallet ProviderError of the deposit send passes through with the same details.
   * @throws {ProviderRequiredError} If the wallet account is not connected to a provider (the wallet's error, passed through unchanged).
   * @throws {SwidgeError} If the swidge fails with an error: the quoted minimum output is below 'minAmountOut' (COULD_NOT_MET_THRESHOLD), the token balance does not cover the input (INSUFFICIENT_TOKEN_BALANCE), the native balance does not cover the input and gas (INSUFFICIENT_BALANCE), a wallet policy denies a wallet call (POLICY_VIOLATION), or the wallet fails a fee estimate or the deposit send with a transaction or transfer error (NETWORK_FEE_ESTIMATE_FAILED, DEPOSIT_SEND_FAILED). The wallet's error is the 'cause'; an error of the deposit send has the DepositErrorDetails ('id' and 'depositAddress').
   * @throws {SwidgeError} If 'fromConfidentialBalance' and 'fromTokenAmount' are set and the fresh read of the NEAR Confidential Balance holds less than the input of 'fromToken' (reason INSUFFICIENT_TOKEN_BALANCE); nothing is quoted or signed.
   * @throws {SwidgeError} If 'fromConfidentialBalance' and 'toTokenAmount' or 'useMaxAmount' are set and the fresh read of the NEAR Confidential Balance holds none of 'fromToken' (reason INSUFFICIENT_TOKEN_BALANCE); nothing is quoted or signed.
   * @throws {SwidgeError} If 'fromConfidentialBalance' and 'toTokenAmount' are set and that read holds less than the quoted input (reason INSUFFICIENT_TOKEN_BALANCE); nothing is signed.
   * @throws {SwidgeError} If 'fromConfidentialBalance' is set and another spend from the same NEAR Confidential Balance is in progress in this process (reason SPEND_IN_PROGRESS); nothing is requested.
   * @throws {ProviderError} If the wallet fails to read a balance (reason BALANCE_READ_FAILED) or to estimate the deposit's network fee (NETWORK_FEE_ESTIMATE_FAILED) with an error that is not a WDK error; the original error is the 'cause'. WDK errors of the wallet that the base swidge contract declares pass through unchanged.
   * @throws {MaximumFeeExceededError} Only when a fee cap is set ('maxNetworkFeeBps' or 'maxProtocolFeeBps', per call or in the configuration): if the capped fee exceeds it.
   * @throws {MaximumFeeExceededError} Only when a fee cap is set: if a capped fee in another token than the input cannot be priced (1Click has no USD price for it).
   * @throws {MaximumFeeExceededError} Only when 'maxNetworkFeeBps' is set: if the wallet returns no network fee estimate to check it against.
   * @throws {MaximumFeeExceededError} If the wallet's own fee cap refuses the deposit (the wallet's error, passed through unchanged).
   */
  async swidge (options, config = {}) {
    refuseIntentsBalance(options)
    if (options.fromConfidentialBalance === true) return this._spend(options, config)

    if (!this._account || typeof this._account.sendTransaction !== 'function') {
      throw new AccountRequiredError('swidge() requires a wallet account that can send transactions (not read-only).')
    }

    // A disposed account can still read its address and balances, but cannot sign: refuse
    // before a live quote creates a deposit address.
    if (/** @type {DisposableAccount} */ (this._account).disposed === true) {
      throw new DisposalError('The account has been disposed. Nothing was sent.')
    }

    /** @type {FeeCaps} */
    const caps = {
      maxNetworkFeeBps: toFeeCap(config.maxNetworkFeeBps, 'maxNetworkFeeBps') ?? this._feeCaps.maxNetworkFeeBps,
      maxProtocolFeeBps: toFeeCap(config.maxProtocolFeeBps, 'maxProtocolFeeBps') ?? this._feeCaps.maxProtocolFeeBps
    }

    const shield = await this._shieldTarget(options, 'swidge')
    const resolved = await this._resolveAmountOptions(options)
    const useMax = options.useMaxAmount === true

    let prepared = await this._prepareDeposit(resolved, caps, shield)
    let initialFromTokenAmount

    if (prepared.shortfall !== undefined) {
      if (!useMax) throw prepared.shortfall

      // A max send whose balance or gas moved since the max was computed is requoted once,
      // with the max recomputed from the fresh balance and the fee estimate of the real deposit.
      initialFromTokenAmount = prepared.amountIn
      const max = await computeMaxAmount(this._account, prepared.context, {
        multiplier: this._maxAmountFeeMultiplier(undefined),
        knownFee: prepared.networkFee
      })
      if (max <= 0n || max >= prepared.amountIn) throw prepared.shortfall

      prepared = await this._prepareDeposit({ ...resolved, fromTokenAmount: max }, caps, shield)
      if (prepared.shortfall !== undefined) throw prepared.shortfall
    }

    const { context, response, depositAddress, depositMemo, amountIn, networkFee, receivedAt } = prepared
    const quote = response.quote

    // Checked again right before sending; balance and fee checks take time.
    this._checkQuoteFreshness(response, receivedAt)

    // One quote, one send, across every protocol instance of the process. Checked and
    // recorded synchronously, right before the send.
    const depositId = encodeSwidgeId(depositAddress, depositMemo)
    if (!markDepositUsed(depositId, Date.parse(quote.deadline))) throw this._alreadyUsedError(depositAddress, response)
    if (shield !== undefined) markConfidentialId(depositId, Date.parse(quote.deadline))

    const profile = getAccountFeeProfile(this._account)
    let deposit
    try {
      deposit = await this._sendDeposit(context, depositAddress, depositMemo, amountIn)
    } catch (error) {
      throw wrapSendError(error, { native: isNativeToken(context.originToken), id: depositId, depositAddress, quoteResponse: response, supportUrl: this._supportUrl }, SWIDGE_CONTRACT)
    }
    const hash = typeof deposit?.hash === 'string' && deposit.hash !== '' ? deposit.hash : undefined
    const chainHash = profile.hashType === 'transaction' ? hash : undefined

    // A failed deposit report never fails the swidge, and never loses the hash or address.
    let depositSubmitted = false
    /** @type {ProviderError | ValueError | undefined} */
    let depositSubmitError
    if (hash === undefined) {
      depositSubmitError = new ProviderError('The wallet returned no transaction hash; the deposit could not be reported to 1Click.', { reason: NearIntentsErrorReason.MISSING_TX_HASH })
    } else if (chainHash === undefined) {
      // ERC-4337 accounts return a UserOperation hash, Tron gas-free accounts a relay transfer
      // id: neither is the on-chain hash 1Click expects. 1Click still detects the deposit at
      // the deposit address; the integrator can report the real hash with reportDepositTransaction.
      depositSubmitError = new ProviderError(`The wallet returned a ${profile.hashType === 'user-operation' ? 'UserOperation hash' : 'gas-free transfer id'}, not an on-chain transaction hash, so the deposit was not reported to 1Click. 1Click detects it at the deposit address on its own; to speed this up, report the on-chain hash with reportDepositTransaction().`, { reason: NearIntentsErrorReason.NOT_A_CHAIN_TX_HASH })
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

    // The fee the wallet charged replaces the estimate, if the quote had one.
    const fees = typeof deposit?.fee === 'bigint' && networkFee !== undefined
      ? buildFees(this._account, context, response, deposit.fee, this._appFees, false)
      : prepared.fees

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
      correlationId: correlationIdOf(response),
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

    return computeMaxAmount(this._account, { sourceChain, originToken, snapshot }, {
      multiplier: this._maxAmountFeeMultiplier(multiplier),
      contract: QUOTE_CONTRACT
    })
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
   * @throws {TimeoutError} If the swidge is not final after 'timeoutMs'; the error has 'support' and 'supportText()' (check again, then open a ticket at the support page, 'supportUrl').
   * @throws {NoSuchElementError} If 1Click still does not know the id after 'notFoundGraceMs'.
   * @throws {NoSuchElementError} At once if 1Click gives no status for a shield or spend of a NEAR Confidential Balance (a ConfidentialStatusUnavailableError, as getSwidgeStatus throws it). The wait never signs: a session near its expiry or refused once is renewed with its refresh token; when none can be had without a signature, the error has 'reauth', 'progress' (the last status read) and 'resume' (call ensureConfidentialSession on that account, then waitForCompletion(...resume.args)), or use waitForConfidentialSettlement.
   * @throws {ProviderError} If the 1Click API fails with a non-transient error.
   * @throws {ProviderError} If every 1Click answer, after the GET retries, is for another deposit address, or another deposit memo than the id's (OneClickApiError INVALID_RESPONSE): never a final status.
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

    toIntegerOption(intervalMs, 'intervalMs', { unit: ' (ms)' })
    toIntegerOption(timeoutMs, 'timeoutMs', { unit: ' (ms)' })
    toIntegerOption(notFoundGraceMs, 'notFoundGraceMs', { unit: ' (ms)' })

    decodeSwidgeId(id)

    const start = Date.now()

    const aborted = () => new WaitAbortedError(`Waiting for the swidge '${id}' was aborted.`, { cause: signal?.reason })
    /** @type {NearIntentsSwidgeStatusResult | undefined} */
    let lastStatus

    for (;;) {
      if (signal?.aborted) throw aborted()

      let status
      try {
        status = await this._readStatus(id, statusOptions ?? {}, signal)
        lastStatus = status
      } catch (error) {
        if (signal?.aborted) throw aborted()
        const elapsed = Date.now() - start
        // A shield or spend has a status from its quote on (with the session): no grace for them.
        const notYetSeen = error instanceof NoSuchElementError && !(error instanceof ConfidentialStatusUnavailableError) && elapsed < notFoundGraceMs
        const transient = error instanceof OneClickApiError && TRANSIENT_REASONS.has(/** @type {string} */ (error.reason))
        // No session without a signature: stop with the progress and the call that resumes.
        if (error instanceof ConfidentialStatusUnavailableError && error.reauth !== undefined) {
          error.progress = lastStatus
          error.resume = { method: 'waitForCompletion', args: [id, options] }
        }
        if (!notYetSeen && !transient) throw error
      }

      if (status !== undefined) {
        onStatus?.(status)
        if (FINAL_STATUSES.has(status.status)) return status
        if (status.status === 'action-required' && returnOnActionRequired) return status
      }

      const remaining = timeoutMs - (Date.now() - start)
      if (remaining <= 0) {
        const summary = `The swidge '${id}' did not complete within ${timeoutMs} ms${status ? ` (last status: ${status.status})` : ''}.`
        const timeout = new TimeoutError(`${summary}${supportHint(`getSwidgeStatus('${id}') or waitForCompletion('${id}')`, 'error', this._supportUrl)}`)
        throw withSupport(timeout, summary, supportIds({
          id,
          correlationIds: [lastStatus?.correlationId],
          txHashes: lastStatus?.transactions?.map(tx => tx.hash) ?? [],
          rawStatus: lastStatus?.rawStatus,
          statusUpdatedAt: lastStatus?.updatedAt
        }, Date.now()), this._supportUrl)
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
   * to 'refunded' (with 'refundedAmount' and 'refundReason' when 1Click gives them); FAILED to
   * 'failed', with 'support' and 'supportText()' for a ticket at the support page ('supportUrl'); unknown
   * statuses to 'pending' (never final).
   *
   * For the shields and spends of a NEAR Confidential Balance (an id this process quoted as one,
   * or with 'confidential: true'), the account's valid session from
   * {@link authenticateConfidentialBalance} goes with the request as 'Authorization: Bearer',
   * next to the API key: 1Click shows their status only to the owner. The status then maps like a
   * public swap. With
   * 'confidentialBalance.owner' set and another bound account, the owner account's session goes
   * instead, if the owner signed in in this process with the same base url and API key (not with
   * 'cacheSession' false), as for a balance read. A token near its expiry is renewed first with
   * the refresh token, and a token 1Click refuses (HTTP 401) is renewed once and the status asked
   * again, never with a signature. Without a session, 1Click answers 404, which is a
   * ConfidentialStatusUnavailableError with 'reauth' (call {@link ensureConfidentialSession} on
   * that account and ask again) that also points to {@link waitForConfidentialSettlement}; a 404
   * or 403 with the session, or a 401 after the renewal (the session is dropped, 'reauth' set),
   * is one too. No new session is signed for a status read.
   *
   * @param {string} id - The swidge id returned by swidge: the deposit address, or '<address>#<memo>' when the quote had a memo.
   * @param {NearIntentsSwidgeStatusOptions} [options] - The source and destination chains to label the transactions with (default: the chains of the quoted assets), and whether the id is a confidential operation.
   * @returns {Promise<NearIntentsSwidgeStatusResult>} The current swidge status: the WDK status, the raw 1Click status, the source and destination transactions and, for 'action-required', the shortfall to send.
   * @throws {ValueError} If the id is empty or blank.
   * @throws {ValueError} If the id has a memo separator with an empty address or memo.
   * @throws {NoSuchElementError} If 1Click knows no swidge with the given id.
   * @throws {NoSuchElementError} If 1Click gives no status for a shield or spend of a NEAR Confidential Balance (a ConfidentialStatusUnavailableError with the 'id' and 'sessionSent'): a 404 without the owner's session (with 'reauth': call ensureConfidentialSession on that account and ask again, or use waitForConfidentialSettlement), or a 404 or 403 with it (use waitForConfidentialSettlement), or a 401 the session could not be renewed for (the session is dropped; with 'reauth').
   * @throws {ProviderError} If the 1Click API fails to return the status.
   * @throws {ProviderError} If every 1Click answer, after the GET retries, is for another deposit address, or another deposit memo than the id's (OneClickApiError INVALID_RESPONSE): it is never mapped.
   */
  async getSwidgeStatus (id, options = {}) {
    return this._readStatus(id, options)
  }

  /**
   * Reads and maps the status of a swidge, as getSwidgeStatus documents it; the abort signal of a
   * wait ends the request and its retries.
   *
   * @private
   * @param {string} id - The swidge id.
   * @param {NearIntentsSwidgeStatusOptions} options - The chain hints, and whether the id is a confidential operation.
   * @param {AbortSignal} [signal] - The abort signal of a wait (default: none).
   * @returns {Promise<NearIntentsSwidgeStatusResult>} The current swidge status.
   */
  async _readStatus (id, options, signal) {
    const { depositAddress, depositMemo } = decodeSwidgeId(id)

    // 1Click answers the status of a shield or spend only with the owner's session next to the
    // API key. The valid cached session
    // goes with it, like a balance read; a status read never signs a new one. An instance bound
    // to another account than 'confidentialBalance.owner' uses the owner's cached session, under
    // the rules of a balance read. A token near its expiry is renewed first, and a refused one
    // (HTTP 401) once, with the refresh token: never a signature.
    const confidential = options.confidential === true || isConfidentialId(id)
    const holder = confidential ? await this._statusHolder() : undefined
    let session = holder?.account !== undefined ? await optionalSession(holder) : undefined

    let response
    for (let renewed = false; response === undefined;) {
      try {
        response = await this._client.getExecutionStatus(depositAddress, depositMemo, session?.accessToken(), signal)
      } catch (error) {
        if (holder !== undefined && session !== undefined && !renewed && isSessionRefused(error)) {
          renewed = true
          session = await this._renewRefusedSession(holder, session)
          if (session !== undefined) continue
          throw /** @type {ConfidentialStatusUnavailableError} */ (await this._confidentialStatusError(id, error, true, holder))
        }
        if (holder !== undefined && session !== undefined && isSessionRefused(error)) {
          dropSession(/** @type {IWalletAccountReadOnly} */ (holder.account), this._client.sessionScope(), session)
        }
        const unavailable = holder !== undefined ? await this._confidentialStatusError(id, error, session !== undefined, holder) : undefined
        if (unavailable) throw unavailable
        if (error instanceof OneClickApiError && error.status === 404) {
          throw copyApiDetails(new NoSuchElementError(`1Click has no swap for the deposit address '${depositAddress}'.`, { cause: error }), error)
        }
        throw error
      }
    }

    if (typeof response?.status !== 'string') {
      throw new OneClickApiError('1Click API GET /v0/status returned a malformed response: missing status.', {
        reason: NearIntentsErrorReason.INVALID_RESPONSE, method: 'GET', path: '/v0/status', correlationId: correlationIdOf(response)
      })
    }

    const chains = await this._statusChains(options, response.quoteResponse?.quoteRequest)

    return toStatusResult(response, { depositAddress, depositMemo, fromChain: chains.from, toChain: chains.to, supportUrl: this._supportUrl }, Date.now())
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

      return {
        id,
        name: info.name,
        type: info.type,
        nativeToken: info.nativeToken ?? findOptional(() => snapshot.findNative(id))?.symbol ?? '',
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
        fromChain = resolveListedChain(snapshot, options.fromChain, 'fromChain')
        if (!isSourceChainFamily(fromChain)) {
          throw new ValueError(`The chain '${fromChain}' is not supported as a source chain.`)
        }
      }

      if (options.fromToken !== undefined) fromChain ??= await this._resolveSourceChain(snapshot, undefined)

      chain = options.toChain !== undefined
        ? resolveListedChain(snapshot, options.toChain, 'toChain')
        : fromChain
    } catch (error) {
      if (error instanceof ValueError) throw new ProviderError(error.message, { reason: NearIntentsErrorReason.UNSUPPORTED_CHAIN, cause: error })
      throw error
    }

    if (options.fromToken !== undefined) {
      try {
        snapshot.resolve(/** @type {string} */ (fromChain), options.fromToken)
      } catch (error) {
        if (error instanceof ValueError || error instanceof InvalidTokenError) {
          throw new ProviderError(error.message, { reason: NearIntentsErrorReason.UNSUPPORTED_TOKEN, cause: error })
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
      address: isNativeToken(token) ? undefined : contractAddressOf(token),
      assetId: token.assetId,
      priceUsd: typeof token.price === 'number' ? token.price : undefined
    }))
  }

  /**
   * Returns the owner id of the bound account's NEAR Confidential Balance: the id 1Click knows
   * the account by. Works with read-only accounts and sends no request.
   *
   * With 'confidentialBalance.owner', every instance answers with that owner's id, whatever
   * account it is bound to (also none). Without it, the owner is the bound account: EVM accounts
   * (erc191), Solana accounts (raw_ed25519) and Tron accounts (tip191).
   *
   * @returns {Promise<string>} The owner id: the lowercase 0x address for EVM accounts, the 64 hex characters of the public key for Solana accounts, '0x' and the 20 address bytes (without the 0x41 prefix) for Tron accounts.
   * @throws {ReadOnlyAccountRequiredError} If 'confidentialBalance.owner' is not set and no account is bound.
   * @throws {UnsupportedOperationError} If 'confidentialBalance.owner' is not set and the account has no NEAR Confidential Balance signing standard: ERC-4337 smart accounts and Bitcoin, TON, Aptos or unknown accounts.
   */
  async getConfidentialAccountId () {
    return this._ownerId('getConfidentialAccountId')
  }

  /**
   * Opens a NEAR Confidential Balance session for the bound account: signs an authentication
   * payload (an intent with no actions) with the account's message signature,
   * `account.sign(payload)`, and exchanges it with 1Click (POST /v0/auth/authenticate) for a
   * User-Session access token.
   *
   * The access token and the refresh token are kept in memory per account, never on the protocol
   * instance, never returned and never in errors; every protocol instance of the same account
   * with the same 'baseUrl' and 'apiKey' uses them. Their lifetimes are the ones 1Click returns,
   * never fixed ones. The access token is renewed with the refresh token (POST /v0/auth/refresh, no
   * signature) within 5 minutes of its expiry and once after 1Click refuses it, until the
   * refresh token expires (as 1Click sets it, kept at most 30 days), 1Click
   * refuses it, the account is disposed, or {@link clearConfidentialSession} is called. An
   * instance with another 'baseUrl' or 'apiKey' never receives them and needs its own sign-in.
   * With 'cacheSession' false, both are dropped at once. The request is never retried. Prefer
   * {@link ensureConfidentialSession}, which signs only when it must.
   *
   * @example
   * const session = await protocol.authenticateConfidentialBalance()
   * const balances = await protocol.getConfidentialBalances()
   * @returns {Promise<ConfidentialSession>} The owner id, signing standard and expiry of the session.
   * @throws {ConfidentialSwapError} If 'confidentialBalance.owner' is set and the bound account is not that owner (reason CONFIDENTIAL_NOT_OWNER); nothing is signed. Sign in with the protocol of the owner account.
   * @throws {AccountRequiredError} If no account able to sign is bound.
   * @throws {DisposalError} If the account has been disposed: checked before signing when the account exposes 'disposed', otherwise the wallet's error is passed through unchanged.
   * @throws {UnsupportedOperationError} If the account has no NEAR Confidential Balance signing standard: ERC-4337 smart accounts and Bitcoin, TON, Aptos or unknown accounts.
   * @throws {SwidgeError} If a wallet policy denies the signature (reason POLICY_VIOLATION); the wallet's error is the 'cause'.
   * @throws {ProviderError} If the wallet fails to sign, or returns a signature in an unexpected format (reason INTENT_SIGN_FAILED).
   * @throws {ProviderError} If 'confidentialBalance.nonceSalt' is not set and the current salt of intents.near cannot be read from the NEAR RPC (reason NONCE_SALT_READ_FAILED); nothing is signed.
   * @throws {ConfidentialSwapError} If 1Click refuses the signed payload (reason CONFIDENTIAL_AUTH_REJECTED): a failed signature verification (a stale nonce salt, or a signer intents.near does not know or has locked), an invalid nonce or a start time more than 5 minutes off; the 1Click error is the 'cause'.
   * @throws {OneClickApiError} If the 1Click API fails.
   * @throws {OneClickApiError} If the response has no access token (reason INVALID_RESPONSE).
   * @throws {OneClickApiError} If the token lifetime is missing, not a number, or outside 1 minute to 24 hours (reason INVALID_RESPONSE); no session is kept.
   * @throws {OneClickApiError} If the response has no refresh token, or no finite refresh lifetime of at least 1 minute (reason INVALID_RESPONSE); no session is kept.
   * @see https://docs.near-intents.org/integration/distribution-channels/1click-api/authentication
   */
  async authenticateConfidentialBalance () {
    const foreignOwner = await this._foreignOwner()
    if (foreignOwner !== undefined) throw notOwnerError(foreignOwner)

    const session = await openConfidentialSession(this._confidentialRequest('authenticateConfidentialBalance'))
    if (this._config.confidentialBalance?.cacheSession !== false) {
      saveSession(/** @type {IWalletAccount} */ (this._account), this._client.sessionScope(), session)
    }

    return {
      accountId: session.accountId,
      standard: session.standard,
      expiresAt: Math.floor(session.expiresAtMs / MS_PER_SECOND)
    }
  }

  /**
   * Makes sure the NEAR Confidential Balance session of the owner is valid for at least
   * 'minValidityMs', signing at most once. Call it at a moment the app controls (opening the
   * private balance or history screen, before a spend), and after an error with 'reauth'.
   *
   * - The session is valid long enough: returned as is, no request ('cached').
   * - It can be renewed with its refresh token: renewed, no signature ('refreshed'; POST
   *   /v0/auth/refresh, one renewal in flight per session).
   * - Otherwise: one sign-in, one wallet signature ('signed'), as authenticateConfidentialBalance.
   *
   * A renewed token is used even if 1Click gives it a lifetime shorter than 'minValidityMs';
   * 'expiresAt' then reports its real expiry. A short server lifetime never asks for a signature.
   *
   * An instance bound to another account than 'confidentialBalance.owner' never signs: it uses
   * or renews the owner account's session of this process (same 'baseUrl' and 'apiKey'), else
   * throws CONFIDENTIAL_NOT_OWNER naming the owner account, whose protocol must call this method.
   * Tokens never leave the module.
   *
   * @example
   * // Before showing the private balance:
   * await protocol.ensureConfidentialSession()
   * const balances = await protocol.getConfidentialBalances()
   * @param {EnsureConfidentialSessionOptions} [options] - How long the session must stay valid (default: 5 minutes).
   * @returns {Promise<EnsuredConfidentialSession>} The owner id, the expiry of the access token and how the session was had.
   * @throws {ValueError} If 'minValidityMs' is not an integer from 0 to 600000.
   * @throws {ValueError} If 'confidentialBalance.cacheSession' is false: no session is kept to make sure of.
   * @throws {ConfidentialSwapError} If 'confidentialBalance.owner' is set, the bound account is not that owner, and the owner account has no session of this process that can be renewed without a signature (reason CONFIDENTIAL_NOT_OWNER, naming the owner account; with 'reauth'). Nothing is signed.
   * @throws {OneClickApiError} If the renewal fails with a 5xx, a timeout or a network error (retried once) or a malformed answer; the session is kept, nothing is signed. Try again later.
   * @throws {OneClickApiError} If a sign-in is needed and the 1Click API fails it (a 5xx, a timeout or a network error), or answers without a valid access token, refresh token or lifetime (reason INVALID_RESPONSE); the payload was signed, and no session is kept.
   * @throws {AccountRequiredError} If a sign-in is needed and no account able to sign is bound.
   * @throws {DisposalError} If the account has been disposed.
   * @throws {UnsupportedOperationError} If a sign-in is needed and the account has no NEAR Confidential Balance signing standard.
   * @throws {SwidgeError} If a wallet policy denies the signature (reason POLICY_VIOLATION).
   * @throws {ProviderError} If the wallet fails to sign, or returns a signature in an unexpected format (reason INTENT_SIGN_FAILED).
   * @throws {ProviderError} If 'confidentialBalance.nonceSalt' is not set and the current salt of intents.near cannot be read (reason NONCE_SALT_READ_FAILED); nothing is signed.
   * @throws {ConfidentialSwapError} If 1Click refuses the signed payload (reason CONFIDENTIAL_AUTH_REJECTED).
   */
  async ensureConfidentialSession (options = {}) {
    const { minValidityMs = SESSION_RENEW_MARGIN_MS } = options
    if (!(Number.isSafeInteger(minValidityMs) && minValidityMs >= 0 && minValidityMs <= MAX_MIN_VALIDITY_MS)) {
      throw new ValueError(`The 'minValidityMs' option must be an integer from 0 to ${MAX_MIN_VALIDITY_MS} (ms).`)
    }
    if (this._config.confidentialBalance?.cacheSession === false) {
      throw new ValueError("ensureConfidentialSession() needs 'confidentialBalance.cacheSession' true: with false, no session is kept, and every balance read signs its own.")
    }
    if (this._account !== undefined && dropIfDisposed(this._account)) {
      throw new DisposalError('The account has been disposed; its NEAR Confidential Balance session was dropped. Nothing was signed.')
    }

    const foreignOwner = await this._foreignOwner()
    const holder = { ...sessionHolder(this._account, this._client, foreignOwner), minValidityMs, strict: true }
    // The bound account signs in below when no session can be had: no 'reauth' to build for it.
    if (foreignOwner === undefined) holder.reauth = async () => undefined
    try {
      const { session, obtained } = await liveSession(holder)
      return { accountId: session.accountId, expiresAt: Math.floor(session.expiresAtMs / MS_PER_SECOND), obtained }
    } catch (error) {
      if (!(error instanceof ConfidentialSwapError)) throw error
      if (foreignOwner !== undefined) {
        const notOwner = notOwnerError(foreignOwner)
        notOwner.reauth = error.reauth
        throw notOwner
      }
    }

    // One sign-in for all concurrent callers of this account and scope. Without an account, the
    // sign-in throws its AccountRequiredError.
    const signIn = () => this.authenticateConfidentialBalance()
    const session = this._account === undefined ? await signIn() : await shareSignIn(this._account, this._client.sessionScope(), signIn)
    return { accountId: session.accountId, expiresAt: session.expiresAt, obtained: 'signed' }
  }

  /**
   * Retrieves the NEAR Confidential Balance of the bound account (GET /v0/account/balances), read
   * fresh on every call and never cached. Only entries with source 'private' are returned.
   *
   * Uses the account's session (see {@link ensureConfidentialSession}), opened with the same
   * 'baseUrl' and 'apiKey', and never signs: a token within 5 minutes of its expiry is renewed
   * with the refresh token first, and a token 1Click refuses (HTTP 401) is renewed once and the
   * read sent again. With 'cacheSession' false, signs a new session for this call instead.
   *
   * With 'confidentialBalance.owner' and a bound account that is not the owner, reads the
   * owner's balance with the session the owner account opened in this process (same 'baseUrl'
   * and 'apiKey'), renewing it the same way; nothing is signed.
   *
   * @returns {Promise<ConfidentialBalanceEntry[]>} The tokens of the balance with their available amounts (empty if the balance holds nothing).
   * @throws {ConfidentialSwapError} If 'confidentialBalance.owner' is set, the bound account is not the owner, and 'cacheSession' is false (CONFIDENTIAL_NOT_OWNER: only the owner signs).
   * @throws {ConfidentialSwapError} If the account has no NEAR Confidential Balance signing standard (reason CONFIDENTIAL_OWNER_UNSUPPORTED).
   * @throws {ConfidentialSwapError} If no session can be had without a signature: none for this 'baseUrl' and 'apiKey', or no account bound (reason CONFIDENTIAL_SESSION_REQUIRED), or the session cannot be renewed (refresh token expired or refused) or 1Click refuses it even renewed (CONFIDENTIAL_SESSION_EXPIRED; the session is dropped). When an account that can sign is known, the error has 'reauth', the account that signs (with 'confidentialBalance.owner', the owner account, named in the message): call ensureConfidentialSession on it and read again.
   * @throws {ConfidentialSwapError} Only with 'cacheSession' false: if 1Click refuses the signed payload (reason CONFIDENTIAL_AUTH_REJECTED).
   * @throws {ConfidentialSwapError} Only with 'cacheSession' false: if 1Click refuses the session of the read (reason CONFIDENTIAL_SESSION_EXPIRED, no 'reauth'); call again to sign a new one.
   * @throws {DisposalError} If the account has been disposed; its session is dropped.
   * @throws {OneClickApiError} If the 1Click API fails, or returns a malformed balance list.
   * @throws {OneClickApiError} If the renewal of a token that expires within 30 seconds fails with a 5xx, a timeout or a network error (retried once) or a malformed answer; the session is kept.
   * @throws {AccountRequiredError} Only with 'cacheSession' false: if no account able to sign is bound.
   * @throws {SwidgeError} Only with 'cacheSession' false: if a wallet policy denies the signature (reason POLICY_VIOLATION).
   * @throws {ProviderError} Only with 'cacheSession' false: if the wallet fails to sign, or returns a signature in an unexpected format (reason INTENT_SIGN_FAILED).
   * @throws {ProviderError} Only with 'cacheSession' false: if 'nonceSalt' is not set and the current salt of intents.near cannot be read from the NEAR RPC (reason NONCE_SALT_READ_FAILED); nothing is signed.
   */
  async getConfidentialBalances () {
    return readConfidentialBalances(await this._balanceRequest('getConfidentialBalances'))
  }

  /**
   * Waits until the bound account's NEAR Confidential Balance shows that a shield or spend
   * settled: it reads the balance like {@link getConfidentialBalances} every 'intervalMs' and
   * compares it with the read from before the operation ('before', or the
   * 'confidentialBalanceBefore' of a spend result). This is independent of the 1Click status,
   * which {@link getSwidgeStatus} shows only to the signed-in owner and which the 1Click OpenAPI
   * does not document for these operations: the two are separate checks, and the balance is the
   * one the module relies on.
   *
   * What settles, from the verified quote of the result: a shield, a credit of at least the
   * quoted min. output of the destination token; a private swap, a debit of the quoted input of
   * the origin token (for an exact-out spend, any debit) and that credit; a private send or a
   * withdraw, the debit only (the recipient's credit or the arrival on the chain is the caller's
   * to check). Other credits or debits of the same tokens in the meantime blur the comparison.
   *
   * Only reads: nothing is quoted or sent, and nothing is resent on a timeout. Transient API
   * failures (network errors, timeouts, HTTP 429 and 5xx) are retried with backoff and polled
   * through until 'timeoutMs'; the abort signal also ends a read in flight. The wait never signs:
   * a session that nears its expiry mid-wait is renewed with its refresh token; if none can be had
   * without a signature, the wait stops with CONFIDENTIAL_SESSION_REQUIRED or
   * CONFIDENTIAL_SESSION_EXPIRED, with 'reauth', 'progress' (the last observation) and 'resume'
   * (call ensureConfidentialSession on that account, then waitForConfidentialSettlement(...resume.args)).
   * With 'cacheSession' false, one session is signed for the whole wait, never one per poll; if
   * 1Click refuses it, the wait stops with CONFIDENTIAL_SESSION_EXPIRED, 'progress' and 'resume'
   * and no 'reauth' (call waitForConfidentialSettlement(...resume.args) again: it signs a new one).
   *
   * For the error of a spend 1Click rejected (CONFIDENTIAL_SUBMIT_REJECTED), one read settles it:
   * no change of the spend's tokens is 'NOT_EXECUTED', returned at once. A change (which should
   * not happen) sets 'unexpectedAfterRejection' and the support path, and the wait goes on as
   * usual.
   *
   * @example
   * const before = await protocol.getConfidentialBalances()
   * const shield = await protocol.swidge({ fromToken, toToken, toChain: 'near', fromTokenAmount, toConfidentialBalance: true })
   * const outcome = await protocol.waitForConfidentialSettlement(shield, { before })
   * @param {ConfidentialSettlementTarget} result - The result of the shield or spend: a swidge result, a shield deposit of createShieldDeposit, or the error of a spend whose signed intent was submitted (CONFIDENTIAL_SUBMIT_REJECTED or INTENT_OUTCOME_UNKNOWN).
   * @param {ConfidentialSettlementOptions} [options] - The read from before the operation, the polling interval, the timeout and the abort signal (default: the default of each option).
   * @returns {Promise<ConfidentialSettlement>} 'SETTLED' with the observed changes once the balance shows them, else 'TIMEOUT' with the last read after 'timeoutMs' (with 'support' and 'supportText()'); for the error of a rejected spend (CONFIDENTIAL_SUBMIT_REJECTED), 'NOT_EXECUTED' at once if the first read shows no change.
   * @throws {ValueError} If 'intervalMs' or 'timeoutMs' is not a non-negative integer.
   * @throws {ValueError} If the result is not a shield or spend of a NEAR Confidential Balance.
   * @throws {ValueError} If the result is a shield into, or a spend from, the balance of another owner than 'confidentialBalance.owner', or the bound account if it is not set.
   * @throws {ValueError} If 'before' is not set and the result has no 'confidentialBalanceBefore' (a shield): read getConfidentialBalances before the shield and pass it.
   * @throws {ReadOnlyAccountRequiredError} If 'confidentialBalance.owner' is not set and no account is bound.
   * @throws {UnsupportedOperationError} If 'confidentialBalance.owner' is not set and the account has no NEAR Confidential Balance signing standard.
   * @throws {ConfidentialSwapError} If the balance cannot be read with a session had without a signature (reasons as for getConfidentialBalances); the error has 'progress' and 'resume', and 'reauth' when an account that can sign is known: call ensureConfidentialSession on that account, then waitForConfidentialSettlement(...error.resume.args). With 'cacheSession' false there is no 'reauth': call waitForConfidentialSettlement(...error.resume.args) again.
   * @throws {DisposalError} If the account has been disposed.
   * @throws {OneClickApiError} If the 1Click API fails with a non-transient error, or with a transient one and no read succeeded before 'timeoutMs'.
   * @throws {AccountRequiredError} Only with 'cacheSession' false: if no account able to sign is bound.
   * @throws {SwidgeError} Only with 'cacheSession' false: if a wallet policy denies the signature (reason POLICY_VIOLATION).
   * @throws {ProviderError} Only with 'cacheSession' false: if the wallet fails to sign (reason INTENT_SIGN_FAILED).
   * @throws {ProviderError} Only with 'cacheSession' false: if 'nonceSalt' is not set and the current salt of intents.near cannot be read (reason NONCE_SALT_READ_FAILED); nothing is signed.
   * @throws {WaitAbortedError} If the 'signal' option aborts the wait; the signal's reason is the 'cause'.
   */
  async waitForConfidentialSettlement (result, options = {}) {
    const { intervalMs = DEFAULT_WAIT_INTERVAL_MS, timeoutMs = DEFAULT_WAIT_TIMEOUT_MS, signal } = options
    toIntegerOption(intervalMs, 'intervalMs', { unit: ' (ms)' })
    toIntegerOption(timeoutMs, 'timeoutMs', { unit: ' (ms)' })

    const accountId = await this._ownerId('waitForConfidentialSettlement')
    const plan = planSettlement(result.quoteResponse, accountId)
    const before = options.before ?? /** @type {NearIntentsSwidgeResultExtras} */ (result).confidentialBalanceBefore
    if (before === undefined) {
      throw new ValueError("waitForConfidentialSettlement() needs the balance from before the shield: read getConfidentialBalances() before swidge() or the payment of the shield deposit, and pass it as 'before'.")
    }

    const start = Date.now()
    const aborted = () => new WaitAbortedError(`Waiting for the NEAR Confidential Balance operation '${result.id}' was aborted.`, { cause: signal?.reason })
    // A spend 1Click rejected before publishing it will not execute: one read confirms nothing moved.
    const rejected = result instanceof ConfidentialSwapError && result.reason === ConfidentialSwapErrorReason.SUBMIT_REJECTED
    let reads = 0
    /** @type {Omit<ConfidentialSettlement, 'status'> | undefined} */
    let last
    /** @type {unknown} */
    let lastError
    /** @type {true | undefined} */
    let unexpectedAfterRejection

    if (signal?.aborted) throw aborted()
    const request = { ...await this._balanceRequest('waitForConfidentialSettlement'), signal }
    // With 'cacheSession' false, sign one session for the whole wait, never one per poll.
    if (this._config.confidentialBalance?.cacheSession === false && request.foreignOwner === undefined) {
      request.accessToken = await openReadSession(request)
    }

    for (;;) {
      if (signal?.aborted) throw aborted()

      try {
        const balances = await readConfidentialBalances(request)
        reads++
        const seen = observeSettlement(plan, before, balances)
        last = { operation: plan.operation, id: result.id, debit: seen.debit, credit: seen.credit, balances, reads }
        if (rejected && reads === 1) {
          if ((seen.debit?.observed ?? 0n) === 0n && (seen.credit?.observed ?? 0n) === 0n) {
            return { status: 'NOT_EXECUTED', ...last }
          }
          // 1Click said it rejected the intent, yet the balance moved: flag it, and wait as usual.
          unexpectedAfterRejection = true
        }
        if (unexpectedAfterRejection) last.unexpectedAfterRejection = true
        if (seen.settled) return this._settlementOutcome('SETTLED', last, result)
      } catch (error) {
        if (signal?.aborted) throw aborted()
        // No session without a signature (a wait never signs): stop with the progress and the
        // call that resumes.
        if (error instanceof ConfidentialSwapError && SESSION_REASONS.has(/** @type {string} */ (error.reason))) {
          error.progress = last
          error.resume = { method: 'waitForConfidentialSettlement', args: [result, { ...options, before }] }
        }
        if (!(error instanceof OneClickApiError && TRANSIENT_REASONS.has(/** @type {string} */ (error.reason)))) throw error
        lastError = error
      }

      const remaining = timeoutMs - (Date.now() - start)
      if (remaining <= 0) {
        if (last === undefined) throw lastError
        return this._settlementOutcome('TIMEOUT', last, result)
      }

      if (await sleep(Math.min(intervalMs, remaining), signal)) throw aborted()
    }
  }

  /**
   * Requests a live shield quote into the bound account's NEAR Confidential Balance for another
   * account or wallet to pay: a different account of the host app (e.g. its Tron or Bitcoin
   * account) or an external wallet sends 'amountIn' of 'fromToken' to 'depositAddress' on
   * 'fromChain'. The bound account is the owner; it signs nothing and sends nothing. Works with
   * read-only accounts. Read {@link getConfidentialBalances} before the payment, then confirm it
   * with {@link waitForConfidentialSettlement}; with the owner signed in, {@link getSwidgeStatus}
   * also shows its 1Click status.
   *
   * The quote is EXACT_INPUT, with recipient type CONFIDENTIAL_INTENTS and the owner id as
   * recipient, and is verified like a swidge quote (signature, echoed request, amounts, deposit
   * address, age). The account's session token, if it has a valid one, is sent with the quote.
   * The deposit address is marked used in this process: pay it once. The quote request is never
   * retried.
   *
   * With 'confidentialBalance.owner', the deposit goes into that owner's balance whatever account
   * is bound (also none), and the owner's session token is sent if the owner account opened one.
   *
   * @example
   * const deposit = await protocol.createShieldDeposit({
   *   fromChain: 'tron',
   *   fromToken: 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t', // USDT on Tron
   *   toToken: 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t',
   *   fromTokenAmount: 5_000_000n,
   *   refundAddress: await tronAccount.getAddress()
   * })
   * await tronAccount.transfer({ token: deposit.fromTokenAddress, recipient: deposit.depositAddress, amount: deposit.amountIn })
   * @param {ShieldDepositOptions} options - The chain, token and exact amount of the payment, the token the balance receives, and the refund address on the paying chain.
   * @returns {Promise<ShieldDeposit>} The deposit address, memo, token and exact amount to pay, the expected output, the fees, the expiry and the verified quote.
   * @throws {ReadOnlyAccountRequiredError} If 'confidentialBalance.owner' is not set and no account is bound.
   * @throws {DisposalError} If the account has been disposed.
   * @throws {ValueError} If 'refundAddress' is blank.
   * @throws {ValueError} If 'fromTokenAmount' is not a positive integer amount.
   * @throws {ValueError} If 'slippage' is not a decimal from 0 to below 1.
   * @throws {ValueError} If 'fromChain' or 'toChain' is not supported by 1Click, or 'fromChain' is not a supported source chain.
   * @throws {ValueError} If 'fromToken' or 'toToken' is empty or a malformed 1Click asset id.
   * @throws {ValueError} If the refund address is not valid on 'fromChain'.
   * @throws {ConfidentialSwapError} If a 'quoteProvider' is configured (reason CONFIDENTIAL_QUOTE_PROVIDER_UNSUPPORTED); nothing is requested.
   * @throws {ConfidentialSwapError} If neither 'apiKey' nor 'baseUrl' is configured (reason CONFIDENTIAL_AUTHENTICATION_REQUIRED); nothing is requested.
   * @throws {ConfidentialSwapError} If 'confidentialBalance.owner' is not set and the account cannot own a NEAR Confidential Balance (reason CONFIDENTIAL_OWNER_UNSUPPORTED).
   * @throws {ConfidentialSwapError} If 1Click requires a NEAR Confidential Balance session for the quote (reason CONFIDENTIAL_SESSION_REQUIRED) or refuses its session (CONFIDENTIAL_SESSION_EXPIRED; the live quote is never asked again); the error has 'reauth': call ensureConfidentialSession on that account and try again.
   * @throws {OneClickRequestError} If 1Click rejects the request (unsupported pair, amount too low).
   * @throws {InvalidTokenError} If a token is not supported by 1Click on its chain.
   * @throws {QuoteVerificationError} If the quote is malformed (reason INVALID_RESPONSE), its signature is invalid (INVALID_SIGNATURE; quotes with Bitcoin on either side currently fail here), it does not match the request (QUOTE_MISMATCH) or its deposit address is not valid on 'fromChain' (INVALID_DEPOSIT_ADDRESS).
   * @throws {QuoteExpiredError} If the quote is already past its deadline or older than 'maxQuoteAgeMs'.
   * @throws {QuoteAlreadyUsedError} If 1Click returned a deposit address that was already used in this process.
   * @throws {OneClickApiError} If the 1Click API fails.
   */
  async createShieldDeposit (options) {
    toPositiveBigInt(options.fromTokenAmount, 'fromTokenAmount')
    if (options.refundAddress.trim() === '') {
      throw new ValueError("The 'refundAddress' option of createShieldDeposit() must not be blank: it receives refunds on the paying chain.")
    }

    checkShieldSetup({ authenticated: this._authenticated, quoteProvider: this._config.quoteProvider }, 'createShieldDeposit', 'shield into')

    if (this._account !== undefined && dropIfDisposed(this._account)) {
      throw new DisposalError('The account has been disposed. Nothing was quoted.')
    }

    const recipient = await this._shieldRecipient(undefined, 'createShieldDeposit')
    const { fromChain, fromToken, toToken, toChain, fromTokenAmount, refundAddress, slippage } = options
    const { request, context } = await this._buildQuoteRequest(
      { fromChain, fromToken, toToken, toChain, fromTokenAmount, refundAddress, slippage }, false, { recipient, external: true })

    const response = await this._requestQuote(request, context)
    const { depositAddress, depositMemo } = this._readQuoteDeposit(response, context)
    this._checkQuoteFreshness(response, Date.now())

    const id = encodeSwidgeId(depositAddress, depositMemo)
    if (!markDepositUsed(id, Date.parse(/** @type {string} */ (response.quote.deadline)))) {
      throw this._alreadyUsedError(depositAddress, response)
    }
    markConfidentialId(id, Date.parse(/** @type {string} */ (response.quote.deadline)))

    const quote = response.quote
    return {
      id,
      depositAddress,
      depositMemo,
      fromChain: context.sourceChain,
      fromToken: context.originToken.assetId,
      fromTokenAddress: isNativeToken(context.originToken) ? undefined : contractAddressOf(context.originToken),
      amountIn: BigInt(quote.amountIn),
      toToken: context.destinationToken.assetId,
      toTokenAmount: BigInt(quote.amountOut),
      toTokenAmountMin: BigInt(quote.minAmountOut),
      recipient,
      fees: buildFees(this._account, context, response, undefined, this._appFees),
      expiry: Math.floor(Date.parse(/** @type {string} */ (quote.deadline)) / MS_PER_SECOND),
      correlationId: correlationIdOf(response),
      quoteResponse: response
    }
  }

  /**
   * Drops the NEAR Confidential Balance sessions of the bound account, for every protocol
   * instance of the account, whatever its 'baseUrl' and 'apiKey'. Safe to call when there is no
   * session or no account.
   *
   * @returns {void} Nothing; the account has no session afterwards.
   */
  clearConfidentialSession () {
    if (this._account !== undefined) dropAllSessions(this._account)
  }

  /**
   * Builds the outcome of a settlement wait. A 'TIMEOUT', and a 'SETTLED' that contradicts a
   * rejection, carry the support path.
   *
   * @private
   * @param {'SETTLED' | 'TIMEOUT'} status - 'SETTLED' if the last read showed the expected change, 'TIMEOUT' if the wait ended without it.
   * @param {Omit<ConfidentialSettlement, 'status'>} last - The last observation.
   * @param {ConfidentialSettlementTarget} result - The shield or spend waited for.
   * @returns {ConfidentialSettlement} The status and the last observation, with 'support' and 'supportText()' for a 'TIMEOUT' or a change after a rejection.
   */
  _settlementOutcome (status, last, result) {
    /** @type {ConfidentialSettlement} */
    const outcome = { status, ...last }
    if (status === 'SETTLED' && last.unexpectedAfterRejection !== true) return outcome

    const target = /** @type {Partial<NearIntentsSwidgeResultExtras & IntentErrorDetails>} */ (result)
    const summary = status === 'TIMEOUT'
      ? `The NEAR Confidential Balance did not show the expected change of the ${last.operation} '${last.id}' within the wait (${last.reads} reads): it may be pending, refunded or failed.`
      : `1Click rejected the signed intent of the ${last.operation} '${last.id}', yet the NEAR Confidential Balance changed as if it settled.`
    return withSupport(outcome, summary, supportIds({
      id: last.id,
      quoteResponse: target.quoteResponse,
      correlationIds: [target.correlationId],
      intentHashes: [target.intentHash],
      intentDeadline: target.intentDeadline
    }, Date.now()), this._supportUrl)
  }

  /**
   * Maps a failed status request of a shield or spend to a ConfidentialStatusUnavailableError:
   * a 404, or, with the owner's session, a 401 (the session was renewed once and is dropped) or a
   * 403. When no session can be had without a signature, the error carries 'reauth'.
   *
   * @private
   * @param {string} id - The swidge id of the shield or spend.
   * @param {unknown} error - The error of the status request.
   * @param {boolean} sessionSent - True if the owner's session went with the request.
   * @param {SessionHolder} holder - The session holder of the status request.
   * @returns {Promise<ConfidentialStatusUnavailableError | undefined>} The error to throw, or undefined if the error is not one of these.
   */
  async _confidentialStatusError (id, error, sessionSent, holder) {
    if (!(error instanceof OneClickApiError)) return undefined

    const foreignOwner = holder.foreignOwner
    const confirm = 'confirm it with waitForConfidentialSettlement(), which reads the balance'
    const owner = foreignOwner !== undefined ? `the owner of this private balance, ${describeOwner(foreignOwner)}` : 'this account'
    const signIn = foreignOwner !== undefined
      ? 'call ensureConfidentialSession() on the protocol of that account (one wallet signature, at a moment the app chooses)'
      : 'call ensureConfidentialSession() (one wallet signature, at a moment the app chooses)'
    let message
    let reauth
    if (error.status === 404 && !sessionSent) {
      reauth = await holder.reauth()
      const action = reauth !== undefined ? `${signIn} and ask again, or ` : ''
      message = `1Click shows the status of the NEAR Confidential Balance operation '${id}' only with its owner's session, and ${foreignOwner !== undefined ? `${owner},` : owner} has none for this 'baseUrl' and 'apiKey' that can be had without a signature: ${action}${confirm}.`
    } else if (sessionSent && (error.status === 404 || error.status === 403)) {
      message = `1Click has no status for the NEAR Confidential Balance operation '${id}' with this owner's session: ${confirm}.`
    } else if (sessionSent && error.status === 401) {
      reauth = await holder.reauth()
      message = `1Click no longer accepts the NEAR Confidential Balance session of ${owner}, and it could not be renewed without a signature: ${signIn} and ask for the status of '${id}' again, or ${confirm}.`
    } else {
      return undefined
    }

    return copyApiDetails(new ConfidentialStatusUnavailableError(message, { id, sessionSent, cause: error, reauth }), error)
  }

  /**
   * Renews a session 1Click refused (HTTP 401) once, without a signature (see liveSession).
   *
   * @private
   * @param {SessionHolder} holder - The session holder of the request.
   * @param {StoredSession} session - The refused session.
   * @returns {Promise<StoredSession | undefined>} The renewed session, or undefined if it cannot be renewed (it is dropped).
   */
  async _renewRefusedSession (holder, session) {
    try {
      return (await liveSession(holder, session)).session
    } catch (error) {
      if (error instanceof ConfidentialSwapError) return undefined
      throw error
    }
  }

  /**
   * Returns the account, client, settings, salt source and method of a NEAR Confidential Balance
   * request.
   *
   * @private
   * @param {string} method - The calling public method, named in the errors.
   * @returns {ConfidentialRequest} The request context.
   */
  _confidentialRequest (method) {
    const saltSource = { fetch: resolveFetch(this._config.fetch), cacheScope: this._cacheScope, timeoutMs: this._client.timeoutMs, retryDelayMs: this._client.retryDelayMs }
    return { account: this._account, client: this._client, settings: this._config.confidentialBalance ?? {}, saltSource, method }
  }

  /**
   * Checks the shield options and setup and returns the NEAR Confidential Balance a swidge or
   * quote delivers into, if 'toConfidentialBalance' is set. Sends no request.
   *
   * @private
   * @param {NearIntentsSwidgeOptions} options - The swidge options as the caller passed them.
   * @param {string} method - The calling public method, named in the errors.
   * @returns {Promise<ShieldTarget | undefined>} The shield target, or undefined if the swidge is not a shield.
   */
  async _shieldTarget (options, method) {
    if (options.toConfidentialBalance !== true) return undefined

    checkShieldOptions(options)
    checkShieldSetup({ authenticated: this._authenticated, quoteProvider: this._config.quoteProvider }, method, 'shield into')

    return { recipient: await this._shieldRecipient(options.recipient, method), external: false }
  }

  /**
   * Returns the owner id a shield delivers into: the id of 'confidentialBalance.owner' if set,
   * else the bound account's.
   *
   * @private
   * @param {string | undefined} recipient - The 'recipient' option, if set; it must be the owner id.
   * @param {string} method - The calling public method, named in the errors.
   * @returns {Promise<string>} The owner id.
   */
  async _shieldRecipient (recipient, method) {
    const owner = this._config.confidentialBalance?.owner
    if (owner !== undefined) return checkShieldRecipient(owner.accountId, recipient)
    return getShieldRecipient(this._account, recipient, method)
  }

  /**
   * Returns the owner id of the instance: the id of 'confidentialBalance.owner' if set, else the
   * bound account's. Sends no request.
   *
   * @private
   * @param {string} method - The calling public method, named in the errors.
   * @returns {Promise<string>} The owner id.
   */
  async _ownerId (method) {
    const owner = this._config.confidentialBalance?.owner
    if (owner !== undefined) return owner.accountId
    return (await getConfidentialOwner(this._account, method)).accountId
  }

  /**
   * Returns 'confidentialBalance.owner' if it is set and the bound account is not that owner.
   *
   * @private
   * @returns {Promise<ConfidentialOwnerRef | undefined>} The configured owner, or undefined if none is set or the bound account is the owner.
   */
  async _foreignOwner () {
    const owner = this._config.confidentialBalance?.owner
    if (owner === undefined || await isOwnerAccount(this._account, owner)) return undefined
    return owner
  }

  /**
   * Returns the request of a balance read: with the owner's session if the bound account is not
   * the configured owner.
   *
   * @private
   * @param {string} method - The calling public method, named in the errors.
   * @returns {Promise<ConfidentialRequest>} The request context.
   */
  async _balanceRequest (method) {
    return { ...this._confidentialRequest(method), foreignOwner: await this._foreignOwner() }
  }

  /**
   * Returns the session holder a shield or spend quote, or the status request of a shield or
   * spend, may use, under the rules of a balance read: the bound account; or, if the bound account
   * is not the configured owner, the owner's account through the owner-id index. With
   * 'cacheSession' false, no session is kept: none (and no 'reauth'). Signs nothing.
   *
   * @private
   * @returns {Promise<SessionHolder>} The holder.
   */
  async _statusHolder () {
    const holder = sessionHolder(this._account, this._client, await this._foreignOwner())
    if (this._config.confidentialBalance?.cacheSession === false) return { ...holder, account: undefined, reauth: async () => undefined }
    return holder
  }

  /**
   * Checks the options and setup of a spend from a NEAR Confidential Balance and returns the
   * owner of the balance. Sends no request.
   *
   * @private
   * @param {NearIntentsSwidgeOptions} options - The swidge options as the caller passed them.
   * @param {string} method - The calling public method, named in the errors.
   * @returns {Promise<ConfidentialOwner>} The owner: signing standard, address and owner id.
   * @throws {ValueError} If the options do not fit a spend (see checkSpendOptions).
   * @throws {ConfidentialSwapError} If a 'quoteProvider' is configured (reason CONFIDENTIAL_QUOTE_PROVIDER_UNSUPPORTED).
   * @throws {ConfidentialSwapError} If neither 'apiKey' nor 'baseUrl' is configured (reason CONFIDENTIAL_AUTHENTICATION_REQUIRED).
   * @throws {ConfidentialSwapError} If 'confidentialBalance.owner' is set and the bound account is not that owner (reason CONFIDENTIAL_NOT_OWNER).
   * @throws {ReadOnlyAccountRequiredError} If no account is bound.
   * @throws {ConfidentialSwapError} If the account cannot own a NEAR Confidential Balance (reason CONFIDENTIAL_OWNER_UNSUPPORTED).
   * @throws {ValueError} If a spend into a NEAR Confidential Balance has a 'recipient' that is not an owner id.
   * @throws {ValueError} If a private send goes to an owner id nobody can sign for by an obvious pattern (see isBurnOwnerId).
   * @throws {ValueError} If a private send goes to another owner's 0x id without an EIP-55 checksum, and 'allowUnchecksummedRecipient' is not true.
   */
  async _spendOwner (options, method) {
    checkSpendOptions(options)
    checkShieldSetup({ authenticated: this._authenticated, quoteProvider: this._config.quoteProvider }, method, 'spend from')
    const foreignOwner = await this._foreignOwner()
    if (foreignOwner !== undefined) throw notOwnerError(foreignOwner)
    const owner = await getBalanceOwner(this._account, method, 'spend from')
    checkSendRecipient(options, owner)
    return owner
  }

  /**
   * Plans a spend from the owner's NEAR Confidential Balance: validates the amount options and
   * settings, and resolves the tokens and the recipient. The quote request is built once the
   * amount is known (with 'useMaxAmount', from the balance read).
   *
   * @private
   * @param {NearIntentsSwidgeOptions} options - The checked swidge options of the spend.
   * @param {boolean} dry - True for a dry quote, which creates no deposit address.
   * @param {ConfidentialOwner} owner - The owner of the balance.
   * @returns {Promise<SpendPlan>} The resolved tokens, the swap type, the amount (undefined for a max. spend) and the request builder.
   * @throws {ValueError} If 'fromTokenAmount' or 'toTokenAmount' is not a positive integer amount.
   * @throws {ValueError} If 'minAmountOut' is not a positive integer amount.
   * @throws {ValueError} If the slippage is not a decimal from 0 to below 1.
   * @throws {ValueError} If 'recipient' is blank.
   * @throws {ValueError} If 'fromToken' is not a 1Click asset id.
   * @throws {ValueError} If 'toChain' is not set and 'toToken' is not a 1Click asset id.
   * @throws {ValueError} If 'toChain' is not listed by 1Click.
   * @throws {ValueError} If a spend into the owner's own balance has the same asset on both sides.
   * @throws {ValueError} If a private send to another owner has another asset on the destination side.
   * @throws {ValueError} If a withdraw's recipient is not a valid address on the destination chain.
   * @throws {InvalidTokenError} If a token is not listed by 1Click (on 'toChain', if set).
   * @throws {OneClickApiError} If the 1Click API fails to return the token list.
   */
  async _planSpend (options, dry, owner) {
    const swapType = impliedSwapType(undefined, options.toTokenAmount === undefined)
    /** @type {bigint | undefined} */
    let amount
    if (swapType === 'EXACT_OUTPUT') amount = toPositiveBigInt(/** @type {number | bigint} */ (options.toTokenAmount), 'toTokenAmount')
    else if (options.useMaxAmount !== true) amount = toPositiveBigInt(/** @type {number | bigint} */ (options.fromTokenAmount), 'fromTokenAmount')
    if (options.minAmountOut !== undefined) toPositiveBigInt(options.minAmountOut, 'minAmountOut')

    const slippageBps = this._toSlippageBps(options.slippage ?? this._config.defaultSlippage ?? DEFAULT_SLIPPAGE,
      options.slippage !== undefined ? 'slippage' : 'defaultSlippage')

    if (options.recipient?.trim() === '') throw new ValueError("The 'recipient' option must not be empty.")

    const snapshot = await this._getSnapshot()
    const tokens = resolveSpendTokens(snapshot, options, owner)

    return {
      tokens,
      swapType,
      amount,
      build: (requestAmount) => buildSpendRequest(snapshot, tokens, owner, {
        dry,
        swapType,
        amount: requestAmount,
        slippageBps,
        deadlineMs: this._config.deadlineMs,
        referral: this._referral,
        appFees: this._appFees,
        quoteWaitingTimeMs: this._config.quoteWaitingTimeMs
      })
    }
  }

  /**
   * Quotes a spend from the bound account's NEAR Confidential Balance: a dry quote, a preview
   * that needs no session and reads no balance.
   *
   * @private
   * @param {NearIntentsSwidgeOptions} options - The swidge options, with 'fromConfidentialBalance'.
   * @returns {Promise<NearIntentsSwidgeQuote>} The quoted spend, with no network fee.
   */
  async _quoteSpend (options) {
    if (options.useMaxAmount === true) {
      throw new ValueError("quoteSwidge() cannot quote 'useMaxAmount' for a spend from a NEAR Confidential Balance: the max. is the balance, which a quote does not read. Quote the amount getConfidentialBalances() returns instead.")
    }

    const owner = await this._spendOwner(options, 'quoteSwidge')
    const plan = await this._planSpend(options, true, owner)
    const { request, context } = plan.build(/** @type {bigint} */ (plan.amount))
    const response = await this._requestQuote(request, context)

    this._checkMinAmountOut(options, response)
    const amountIn = BigInt(response.quote.amountIn)

    return {
      fromTokenAmount: amountIn,
      toTokenAmount: BigInt(response.quote.amountOut),
      toTokenAmountMin: BigInt(response.quote.minAmountOut),
      fees: buildFees(this._account, context, response, undefined, this._appFees),
      estimatedDuration: typeof response.quote.timeEstimate === 'number' ? response.quote.timeEstimate : undefined,
      expiry: toUnixSeconds(response.quote.deadline ?? request.deadline),
      minAmountIn: isIntegerString(response.quote.minAmountIn) ? BigInt(response.quote.minAmountIn) : amountIn,
      swapType: context.swapType,
      confidential: true,
      confidentiality: 'basic',
      networkFeeMode: 'sponsored',
      appFeesEchoed: echoedAppFees(response),
      networkFeeEstimate: { available: false, reason: 'UNSUPPORTED' },
      correlationId: correlationIdOf(response)
    }
  }

  /**
   * Executes a spend from the bound account's NEAR Confidential Balance: a fresh balance read,
   * one live quote, the deposit address marked used, then the intent generated, verified, signed
   * with `account.sign` and submitted, each once.
   *
   * @private
   * @param {NearIntentsSwidgeOptions} options - The swidge options, with 'fromConfidentialBalance'.
   * @param {SwidgeProtocolConfig} config - The fee caps of the call.
   * @returns {Promise<NearIntentsSwidgeResult>} The spend result: the deposit address as id, the intent hash, no chain transaction.
   */
  async _spend (options, config) {
    const account = /** @type {IWalletAccount | undefined} */ (this._account)
    if (account === undefined || typeof account.sign !== 'function') {
      throw new AccountRequiredError('swidge() with fromConfidentialBalance requires a wallet account that can sign (not read-only).')
    }

    if (dropIfDisposed(account)) {
      throw new DisposalError('The account has been disposed. Nothing was signed.')
    }

    /** @type {FeeCaps} */
    const caps = {
      maxNetworkFeeBps: toFeeCap(config.maxNetworkFeeBps, 'maxNetworkFeeBps') ?? this._feeCaps.maxNetworkFeeBps,
      maxProtocolFeeBps: toFeeCap(config.maxProtocolFeeBps, 'maxProtocolFeeBps') ?? this._feeCaps.maxProtocolFeeBps
    }

    const owner = await this._spendOwner(options, 'swidge')
    return withSpendLock(owner, () => this._runSpend(options, caps, account, owner))
  }

  /**
   * Runs a checked spend, while it holds the spend lock of its owner: the plan, a fresh balance
   * read, one live quote, the deposit address marked used, then the intent generated, verified,
   * signed and submitted, each once.
   *
   * @private
   * @param {NearIntentsSwidgeOptions} options - The checked swidge options, with 'fromConfidentialBalance'.
   * @param {FeeCaps} caps - The fee caps of the call.
   * @param {IWalletAccount} account - The bound account, able to sign.
   * @param {ConfidentialOwner} owner - The owner of the balance.
   * @returns {Promise<NearIntentsSwidgeResult>} The spend result: the deposit address as id, the intent hash, no chain transaction.
   */
  async _runSpend (options, caps, account, owner) {
    const plan = await this._planSpend(options, false, owner)

    // A live quote creates a deposit address: read the balance fresh, and stop first if it
    // cannot cover the input. A max. spend takes the whole balance of the token from this read;
    // an exact-out spend needs some of it now, and the quoted input below.
    // The session must cover the whole spend: a token closer to its expiry is renewed first,
    // without a signature, or the spend stops here with nothing quoted or signed.
    const cached = this._config.confidentialBalance?.cacheSession !== false
    const { entries, accessToken } = await readBalancesWithSession({ ...this._confidentialRequest('swidge'), minValidityMs: cached ? SPEND_SESSION_MS : undefined })
    const originToken = plan.tokens.originToken
    let amount = plan.amount
    if (amount === undefined) amount = requirePrivateBalance(entries, originToken)
    else if (plan.swapType === 'EXACT_OUTPUT') requirePrivateBalance(entries, originToken)
    else checkPrivateBalance(entries, originToken, amount)

    const { request, context } = plan.build(amount)
    const response = await this._requestQuote(request, context, cached ? undefined : accessToken)
    const receivedAt = Date.now()
    const quote = response.quote

    // The deposit address of a spend is a NEAR Intents account; a signed transfer carries no memo.
    const { depositAddress, depositMemo } = this._readQuoteDeposit(response, { sourceChain: NEAR_CHAIN })
    if (depositMemo !== undefined) {
      throw quoteError('the spend quote has a deposit memo, which the signed transfer cannot carry', QuoteVerificationErrorReason.INVALID_RESPONSE, response)
    }

    this._checkQuoteFreshness(response, receivedAt)
    this._checkMinAmountOut(options, response)

    const amountIn = BigInt(quote.amountIn)
    // The signed transfer is the quoted input: an exact-out spend learns it only now.
    if (plan.swapType === 'EXACT_OUTPUT') checkQuotedInputCovered(entries, originToken, amountIn)

    const fees = buildFees(account, context, response, undefined, this._appFees)
    checkFeeCaps(caps, fees, context, amountIn)

    // Before generate-intent: the session still covers the tracking of the spend (renewed without
    // a signature if needed), or the spend stops with nothing signed.
    if (cached) {
      await liveSession({ ...sessionHolder(account, this._client, undefined), minValidityMs: SESSION_RENEW_MARGIN_MS, strict: true, outcome: 'Nothing was signed; the live quote is not used (get a new one after the sign-in).' })
    }

    // One quote, one signed intent: mark the deposit address used before anything is signed.
    if (!markDepositUsed(depositAddress, Date.parse(/** @type {string} */ (quote.deadline)))) {
      throw this._alreadyUsedError(depositAddress, response)
    }
    markConfidentialId(depositAddress, Date.parse(/** @type {string} */ (quote.deadline)))

    const settings = this._config.confidentialBalance ?? {}
    const intent = await generateSpendIntent(this._client, owner, response, depositAddress, {
      maxLifetimeMs: settings.maxIntentLifetimeMs ?? DEFAULT_MAX_INTENT_LIFETIME_MS,
      verifyingContracts: settings.verifyingContracts ?? DEFAULT_VERIFYING_CONTRACTS
    })
    this._checkQuoteFreshness(response, receivedAt)
    // A failed submission carries the quote and this snapshot, so waitForConfidentialSettlement(error) works.
    const confidentialBalanceBefore = balanceSnapshot(entries, [originToken.assetId, response.quoteRequest.destinationAsset])
    const submitted = await submitSpendIntent(this._client, account, owner, intent, depositAddress, { quoteResponse: response, confidentialBalanceBefore }, this._supportUrl)

    return {
      id: depositAddress,
      hash: undefined,
      hashType: 'intent',
      fees,
      transactions: [],
      fromTokenAmount: amountIn,
      toTokenAmount: BigInt(quote.amountOut),
      toTokenAmountMin: BigInt(quote.minAmountOut),
      depositAddress,
      depositMemo: undefined,
      swapType: context.swapType,
      minAmountIn: isIntegerString(quote.minAmountIn) ? BigInt(quote.minAmountIn) : amountIn,
      confidential: true,
      confidentiality: 'basic',
      networkFeeMode: 'sponsored',
      appFeesEchoed: echoedAppFees(response),
      depositSubmitted: true,
      depositSubmitError: undefined,
      correlationId: submitted.correlationId ?? correlationIdOf(response),
      quoteSignature: response.signature,
      quoteResponse: response,
      expiry: Math.floor(Date.parse(/** @type {string} */ (quote.deadline)) / MS_PER_SECOND),
      estimatedDuration: typeof quote.timeEstimate === 'number' ? quote.timeEstimate : undefined,
      requoted: false,
      initialFromTokenAmount: undefined,
      intentHash: submitted.intentHash,
      confidentialBalanceBefore
    }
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
   * Determines the source chain with {@link resolveSourceChain}: the 'fromChain' option, else
   * the 'fromChain' configuration, else the chain of the bound account.
   *
   * @private
   * @param {TokenSnapshot} snapshot - The token list snapshot to look the chain up in.
   * @param {string | number} [fromChainOption] - The per-call 'fromChain' option, if set (default: none).
   * @returns {Promise<string>} The 1Click source chain id.
   * @throws {ValueError} If the source chain cannot be determined.
   * @throws {ValueError} If the source chain is not listed by 1Click.
   * @throws {ValueError} If the source chain is not a supported source chain.
   * @throws {ValueError} If the source chain does not match the account's chain family.
   * @throws {ProviderError} If an EVM account's provider fails to return its chain id (reason CHAIN_ID_READ_FAILED).
   */
  async _resolveSourceChain (snapshot, fromChainOption) {
    return resolveSourceChain({
      snapshot,
      fromChain: fromChainOption ?? this._config.fromChain,
      account: this._account,
      cache: this._sourceChainCache
    })
  }

  /**
   * Returns the multiple of the network fee estimate a max. send keeps for gas.
   *
   * @private
   * @param {number} [multiplier] - The validated per-call 'feeMultiplier' option, if set (default: none).
   * @returns {number} The option, else the 'maxAmountFeeMultiplier' configuration, else 1.5.
   */
  _maxAmountFeeMultiplier (multiplier) {
    return multiplier ?? this._config.maxAmountFeeMultiplier ?? DEFAULT_MAX_AMOUNT_FEE_MULTIPLIER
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
   * @param {ShieldTarget} [shield] - The NEAR Confidential Balance the quote delivers into, for a shield (default: none, the output goes to an address on the destination chain).
   * @returns {Promise<QuoteRequestPlan>} The request body and its resolved chains, tokens and settings.
   */
  async _buildQuoteRequest (options, dry, shield) {
    const hasIn = options.fromTokenAmount !== undefined
    // A shield is always EXACT_INPUT: 1Click does not deliver FLEX_INPUT swaps into a NEAR
    // Confidential Balance (the options were checked before).
    const swapType = shield ? 'EXACT_INPUT' : this._resolveSwapType(options.swapType, hasIn)

    const amount = hasIn
      ? toPositiveBigInt(options.fromTokenAmount, 'fromTokenAmount')
      : toPositiveBigInt(/** @type {number | bigint} */ (options.toTokenAmount), 'toTokenAmount')

    if (options.minAmountOut !== undefined) toPositiveBigInt(options.minAmountOut, 'minAmountOut')

    const slippageBps = this._toSlippageBps(options.slippage ?? this._config.defaultSlippage ?? DEFAULT_SLIPPAGE,
      options.slippage !== undefined ? 'slippage' : 'defaultSlippage')

    // An explicit choice (call, then config) wins; otherwise confidential whenever an
    // authenticated path is configured, public in pure keyless mode (1Click answers keyless
    // confidential quotes with 401).
    const confidential = shield !== undefined || (options.confidential ?? this._config.confidential ?? this._authenticated)

    const snapshot = await this._getSnapshot()
    // Another account pays a shield deposit from createShieldDeposit: its chain need not match
    // the bound account's family.
    const sourceChain = shield?.external
      ? await resolveSourceChain({ snapshot, fromChain: options.fromChain, account: undefined, cache: {} })
      : await this._resolveSourceChain(snapshot, options.fromChain)
    const destinationChain = options.toChain === undefined
      ? sourceChain
      : resolveListedChain(snapshot, options.toChain, 'toChain')

    const originToken = snapshot.resolve(sourceChain, options.fromToken)
    if (!shield?.external) this._checkAccountCanDeposit(originToken)
    const destinationToken = this._resolveDestinationToken(snapshot, options, originToken, sourceChain, destinationChain)

    // A shield usually keeps the asset (USDT in, USDT held in the balance).
    if (shield === undefined && originToken.assetId === destinationToken.assetId) {
      throw new ValueError('The source and destination token are the same asset.')
    }

    const address = this._account ? await this._account.getAddress() : undefined

    for (const name of /** @type {const} */ (['recipient', 'refundAddress'])) {
      if (options[name]?.trim() === '') {
        throw new ValueError(`The '${name}' option must not be empty.`)
      }
    }

    const recipient = shield?.recipient ?? this._resolveRecipient(options, address, sourceChain, destinationChain)

    const refundTo = options.refundAddress ?? address
    if (refundTo === undefined) {
      throw new ReadOnlyAccountRequiredError("Quoting without an account requires the 'refundAddress' option.")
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
      recipientType: shield ? CONFIDENTIAL_INTENTS_TYPE : 'DESTINATION_CHAIN',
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
   * Resolves the recipient of a swidge's output on the destination chain: the 'recipient'
   * option, else the account's address when it has the destination chain's address format.
   *
   * @private
   * @param {ResolvedSwidgeOptions} options - The swidge options, with the optional 'recipient'.
   * @param {string | undefined} address - The account address, if an account is bound.
   * @param {string} sourceChain - The 1Click source chain id.
   * @param {string} destinationChain - The 1Click destination chain id.
   * @returns {string} The recipient address, valid on the destination chain.
   * @throws {ValueError} If no recipient is given and the account's address cannot be used.
   * @throws {ValueError} If the recipient is not a valid address on the destination chain.
   */
  _resolveRecipient (options, address, sourceChain, destinationChain) {
    const sameAddressFormat = getChainInfo(sourceChain).type === getChainInfo(destinationChain).type
    const recipient = options.recipient ?? (sameAddressFormat ? address : undefined)
    if (recipient === undefined) {
      throw new ValueError(address === undefined
        ? "The 'recipient' option is required when no account is bound."
        : `The 'recipient' option is required: the account's address cannot receive on '${destinationChain}'.`)
    }

    // Catch typos and wrong-chain addresses before 1Click sees them.
    if (!isValidAddress(destinationChain, recipient)) {
      throw new ValueError(`The recipient '${recipient}' is not a valid address on '${destinationChain}'.`)
    }
    return recipient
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
    if (requested === undefined && hasIn && this._config.swapType === 'FLEX_INPUT') return 'FLEX_INPUT'

    if (requested === 'FLEX_INPUT') {
      if (!hasIn) throw new ValueError("A FLEX_INPUT swap needs 'fromTokenAmount'.")
      return 'FLEX_INPUT'
    }

    return impliedSwapType(requested, hasIn)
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
      const equivalent = isBridge ? findOptional(() => snapshot.findEquivalent(originToken, destinationChain)) : undefined
      if (equivalent) return equivalent
      throw error
    }
  }

  /**
   * Requests a quote from the quote provider, if one is configured, or the 1Click API, and
   * verifies the response against the request. A shield or spend quote (never sent to a quote
   * provider) carries a NEAR Confidential Balance session token: the given one, else the
   * account's, if one can be had without a signature (renewed with the refresh token near its
   * expiry).
   *
   * If 1Click refuses the session of a dry quote, the session is renewed once (no signature) and
   * the dry quote asked once more. A live quote is never sent twice (each opens a deposit
   * address): the session is renewed for the next attempt, and the sign-in error thrown.
   *
   * @private
   * @param {OneClickQuoteRequest} request - The body to send to POST /v0/quote, and to verify the response against.
   * @param {QuoteContext} context - The resolved chains and tokens of the request.
   * @param {string} [sessionToken] - The access token to send with a shield or spend quote, for a spend with 'cacheSession' false (default: the account's usable session, if any).
   * @returns {Promise<OneClickQuoteResponse>} The quote response, once its signature, echoed request and amounts are verified.
   */
  async _requestQuote (request, context, sessionToken) {
    let response

    if (request.recipientType === CONFIDENTIAL_INTENTS_TYPE || request.depositType === CONFIDENTIAL_INTENTS_TYPE) {
      // The session is optional for a shield quote and a spend preview: without a usable one, the
      // quote has no Bearer.
      const holder = await this._statusHolder()
      let session = sessionToken === undefined && holder.account !== undefined ? await optionalSession(holder) : undefined
      let accessToken = sessionToken ?? session?.accessToken()
      for (let renewed = false; response === undefined;) {
        try {
          response = await this._client.getQuote(request, accessToken)
        } catch (error) {
          const problem = sessionDemand(error, accessToken !== undefined)
          if (problem === undefined) {
            if (error instanceof OneClickRequestError) throw mapQuoteRejection(error, request, context)
            throw error
          }
          if (session !== undefined && !renewed) {
            renewed = true
            session = await this._renewRefusedSession(holder, session)
            if (session !== undefined && request.dry) {
              accessToken = session.accessToken()
              continue
            }
          } else if (session !== undefined) {
            dropSession(/** @type {IWalletAccountReadOnly} */ (holder.account), this._client.sessionScope(), session)
          }
          const outcome = request.dry ? 'Nothing was sent.' : 'Nothing was signed or sent, and the live quote was not asked again (each one opens a deposit address).'
          throw await signInError(sessionToken === undefined ? holder : { ...holder, reauth: async () => undefined }, accessToken !== undefined, problem, outcome, error)
        }
      }
    } else if (this._config.quoteProvider !== undefined) {
      try {
        response = await this._config.quoteProvider(JSON.parse(JSON.stringify(request)))
      } catch (error) {
        const confidentialError = mapConfidentialRejection(error, request)
        if (confidentialError) throw confidentialError
        if (isDeclared(error, QUOTE_REQUEST_CONTRACT)) throw error
        throw new ProviderError(`The quoteProvider failed: ${errorMessage(error)}`, {
          reason: NearIntentsErrorReason.QUOTE_PROVIDER_ERROR, cause: error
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
   * @param {ShieldTarget} [shield] - The NEAR Confidential Balance the swidge delivers into, for a shield (default: none).
   * @returns {Promise<PreparedDeposit>} The checked deposit, or the balance error that stopped it.
   */
  async _prepareDeposit (options, caps, shield) {
    const { request, context } = await this._buildQuoteRequest(options, false, shield)

    // A live quote creates a deposit address: stop first if the balance cannot cover the input
    // (a max send then requotes with the fresh max).
    const account = /** @type {IWalletAccountReadOnly} */ (this._account)
    const precheck = await precheckBalance(account, context)
    if (precheck !== undefined) {
      return { context, amountIn: context.amount, shortfall: precheck }
    }

    const response = await this._requestQuote(request, context)
    const receivedAt = Date.now()
    const quote = response.quote

    const { depositAddress, depositMemo } = this._readQuoteDeposit(response, context)

    // Attach the memo where the account can, else refuse before sending.
    if (depositMemo !== undefined) this._checkMemoSupport(context, depositMemo)

    this._checkQuoteFreshness(response, receivedAt)

    if (isDepositUsed(encodeSwidgeId(depositAddress, depositMemo))) {
      throw this._alreadyUsedError(depositAddress, response)
    }

    // The deposit amount is always the quoted amountIn.
    const amountIn = BigInt(quote.amountIn)

    this._checkMinAmountOut(options, response)

    let networkFee
    try {
      networkFee = await estimateNetworkFee(account, context.originToken, depositAddress, amountIn, depositMemo)
    } catch (error) {
      throw walletError(error, {
        contract: SWIDGE_CONTRACT,
        reason: NearIntentsErrorReason.NETWORK_FEE_ESTIMATE_FAILED,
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

    const shortfall = await checkBalances(account, context, amountIn, networkFee)
    if (shortfall !== undefined) return { context, amountIn, networkFee, shortfall }

    return { context, response, depositAddress, depositMemo, amountIn, networkFee, fees, receivedAt }
  }

  /**
   * Reads the deposit address and memo of a verified live quote, and checks the address and the
   * deadline.
   *
   * @private
   * @param {OneClickQuoteResponse} response - The verified live quote response.
   * @param {Pick<QuoteContext, 'sourceChain'>} context - The source chain the deposit is made on.
   * @returns {QuoteDeposit} The deposit address and, if the quote has one, the memo.
   * @throws {QuoteVerificationError} If the quote has no deposit address or no valid deadline (reason INVALID_RESPONSE).
   * @throws {QuoteVerificationError} If the deposit address is not valid on the source chain (reason INVALID_DEPOSIT_ADDRESS).
   */
  _readQuoteDeposit (response, context) {
    const quote = response.quote

    if (typeof quote.depositAddress !== 'string' || quote.depositAddress.trim() === '') {
      throw quoteError('the live quote has no deposit address', QuoteVerificationErrorReason.INVALID_RESPONSE, response)
    }

    const depositAddress = quote.depositAddress
    if (!isValidAddress(context.sourceChain, depositAddress)) {
      throw quoteError(`the deposit address '${depositAddress}' is not a valid '${context.sourceChain}' address`, QuoteVerificationErrorReason.INVALID_DEPOSIT_ADDRESS, response)
    }

    if (!Number.isFinite(Date.parse(/** @type {string} */ (quote.deadline)))) {
      throw quoteError('the live quote has no valid deadline', QuoteVerificationErrorReason.INVALID_RESPONSE, response)
    }

    const depositMemo = typeof quote.depositMemo === 'string' && quote.depositMemo !== '' ? quote.depositMemo : undefined
    return { depositAddress, depositMemo }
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
    const correlationId = correlationIdOf(response)
    const suffix = `${correlationId ? ` (correlationId: ${correlationId})` : ''} Nothing was sent; request a new quote.`

    if (now >= Date.parse(/** @type {string} */ (response.quote.deadline))) {
      throw new QuoteExpiredError(`The 1Click quote expired at ${response.quote.deadline}.${suffix}`, { reason: NearIntentsErrorReason.QUOTE_EXPIRED, correlationId })
    }

    const maxAge = this._config.maxQuoteAgeMs ?? DEFAULT_MAX_QUOTE_AGE_MS
    const issuedAt = Date.parse(response.timestamp)
    const age = Math.max(now - receivedAt, Number.isFinite(issuedAt) ? now - issuedAt : 0)

    if (age > maxAge) {
      throw new QuoteExpiredError(`The 1Click quote is ${Math.round(age / MS_PER_SECOND)} s old, more than 'maxQuoteAgeMs' (${maxAge} ms).${suffix}`, { reason: NearIntentsErrorReason.QUOTE_STALE, correlationId })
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
    const correlationId = correlationIdOf(response)
    return new QuoteAlreadyUsedError(`A deposit was already sent to the 1Click deposit address '${depositAddress}': one quote, one send. Nothing was sent; request a new quote.`, { correlationId })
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
      throw new ValueError(`The 1Click deposit memo '${memo.slice(0, MEMO_PREVIEW_LENGTH)}' cannot be sent safely as a TON text comment. Nothing was sent.`)
    }
  }

  /**
   * Checks the quoted minimum output against the 'minAmountOut' option, if it is set.
   *
   * @private
   * @param {Pick<SwidgeCommonOptions, 'minAmountOut'>} options - The swidge options, with the optional 'minAmountOut'.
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

    return account.transfer({ token: contractAddressOf(context.originToken), recipient: depositAddress, amount })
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
        from ??= findOptional(() => snapshot.findByAssetId(quoteRequest.originAsset))?.blockchain
        to ??= findOptional(() => snapshot.findByAssetId(quoteRequest.destinationAsset))?.blockchain
      } catch (error) {
        // Labels are optional; a failed token list request must not hide the status.
        if (!(error instanceof OneClickApiError)) throw error
      }
    }

    return { from, to }
  }
}
