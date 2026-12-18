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

import { SwidgeProtocol, ProviderError, ValueError } from '@tetherto/wdk-wallet/protocols'

import type { IWalletAccount, IWalletAccountReadOnly } from '@tetherto/wdk-wallet'
import type { IntentErrorDetails } from './errors.js'
import type { SupportInfo } from './support.js'
import type {
  SwidgeCommonOptions,
  SwidgeExactInOptions,
  SwidgeExactOutOptions,
  SwidgeFee,
  SwidgeProtocolConfig,
  SwidgeQuote,
  SwidgeResult,
  SwidgeStatusOptions,
  SwidgeStatusResult,
  SwidgeSupportedChain,
  SwidgeSupportedToken,
  SwidgeSupportedTokensOptions
} from '@tetherto/wdk-wallet/protocols'

import type { ConfidentialOwnerRef } from './confidential-owner.js'

/** An app fee charged on a swidge, as sent to and returned by 1Click. */
export type AppFee = {
  /** The NEAR Intents account that receives the fee. */
  recipient: string
  /** The fee, in basis points of the input amount (an integer from 0). */
  fee: number
}

/** An app fee to charge on every swidge, as configured. */
export type AppFeeOption = {
  /** The NEAR Intents account that receives the fee (not blank). */
  recipient: string
  /** The fee, in basis points of the input amount (an integer from 0). */
  fee: number | bigint
}

/**
 * The body of a 1Click quote request (POST /v0/quote).
 *
 * @see https://docs.near-intents.org/integration/distribution-channels/1click-api/swap-types
 */
export type OneClickQuoteRequest = {
  /** True for a dry quote, which creates no deposit address. */
  dry: boolean
  /** The 1Click swap type. */
  swapType: NearIntentsSwapType
  /** The slippage tolerance, in basis points. */
  slippageTolerance: number
  /** The 1Click asset id of the input token. */
  originAsset: string
  /** Where the deposit is made: the source chain, or the bound account's NEAR Confidential Balance ('CONFIDENTIAL_INTENTS') for a spend from it. */
  depositType: 'ORIGIN_CHAIN' | 'CONFIDENTIAL_INTENTS'
  /** The 1Click asset id of the output token. */
  destinationAsset: string
  /** The amount, in base units, as a decimal string: the input for exact-in and flex-input swaps, the output for exact-out swaps. */
  amount: string
  /** The address on the source chain that receives refunds, or the owner id for a spend from a NEAR Confidential Balance. */
  refundTo: string
  /** Where refunds are paid: the source chain, or back into the NEAR Confidential Balance ('CONFIDENTIAL_INTENTS') for a spend from it. */
  refundType: 'ORIGIN_CHAIN' | 'CONFIDENTIAL_INTENTS'
  /** The address on the destination chain that receives the output, or the owner id of the NEAR Confidential Balance for a shield or a private swap. */
  recipient: string
  /** Where the output is paid: the destination chain, or a NEAR Confidential Balance ('CONFIDENTIAL_INTENTS') for a shield or a private swap. */
  recipientType: 'DESTINATION_CHAIN' | 'CONFIDENTIAL_INTENTS'
  /** When the deposit address stops accepting deposits (ISO 8601). */
  deadline: string
  /** The referral tag: 'tether-wdk' or '<appname>-tether-wdk'. */
  referral: string
  /** The confidentiality mode of the swap. */
  confidentiality: NearIntentsConfidentiality
  /** The app fees, if any are configured. */
  appFees?: AppFee[]
  /** How long 1Click waits for solver quotes, in ms, if configured. */
  quoteWaitingTimeMs?: number
  /** The deposit mode, as 1Click echoes it ('SIMPLE' when the request has none). */
  depositMode?: 'SIMPLE' | 'MEMO'
}

/** The quote part of a 1Click quote response. Amounts are decimal strings in base units. */
export type OneClickQuote = {
  /** The input amount (for exact-out swaps, the max. input). */
  amountIn: string
  /** The input amount in whole tokens. */
  amountInFormatted?: string
  /** The input amount in USD. */
  amountInUsd?: string
  /** The smallest deposit 1Click swaps. */
  minAmountIn?: string
  /** The quoted output amount. */
  amountOut: string
  /** The quoted output amount in whole tokens. */
  amountOutFormatted?: string
  /** The quoted output amount in USD. */
  amountOutUsd?: string
  /** The output guaranteed after slippage. */
  minAmountOut: string
  /** The estimated duration of the swap, in seconds. */
  timeEstimate?: number
  /** The one-time deposit address (live quotes only). */
  depositAddress?: string
  /** The memo the deposit must carry, on chains that need one. */
  depositMemo?: string
  /** When the deposit address stops accepting deposits (ISO 8601, live quotes only). */
  deadline?: string
  /** When the deposit address becomes inactive (ISO 8601, live quotes only). */
  timeWhenInactive?: string
  /** The fee 1Click charges on a refund. */
  refundFee?: string
  /** The fee 1Click charges to pay out the output. */
  withdrawFee?: string
}

/**
 * A 1Click quote response (POST /v0/quote), signed by 1Click.
 *
 * @see https://docs.near-intents.org/integration/distribution-channels/1click-api/verify-quote-signature
 */
export type OneClickQuoteResponse = {
  /** The 1Click correlation id, for support requests. */
  correlationId?: string
  /** When 1Click issued the quote (ISO 8601); part of the signed message. */
  timestamp?: string
  /** The 1Click signature of the quote ('ed25519:<base58>'). */
  signature: string
  /** The request, as 1Click echoes it. */
  quoteRequest: OneClickQuoteRequest
  /** The quoted amounts, deposit address, deadline and fees. */
  quote: OneClickQuote
}

/**
 * A function that fetches a 1Click quote on the integrator's backend: it receives the complete
 * quote request body built by the module and resolves with the 1Click quote response, unchanged.
 *
 * @param request - The quote request body, with the referral set.
 * @returns The 1Click quote response, as 1Click returned it.
 */
export type QuoteProvider = (request: OneClickQuoteRequest) => Promise<OneClickQuoteResponse>

/**
 * A function called with every status that waitForCompletion polls.
 *
 * @param status - The status returned by the latest poll.
 * @returns Nothing; a thrown error stops the wait with that error.
 */
export type SwidgeStatusListener = (status: NearIntentsSwidgeStatusResult) => void

/**
 * The configuration of the NEAR Intents swidge protocol.
 *
 * @see https://docs.near-intents.org/integration/distribution-channels/1click-api/authentication
 */
export type NearIntentsSwidgeProtocolConfig = {
  /** The 1Click partner key (JWT), sent as 'X-API-Key'. */
  apiKey?: string
  /** The 1Click API base url, e.g. the integrator's proxy that adds the key (default: 'https://1click.chaindefuser.com'). */
  baseUrl?: string
  /** The fetch function used for every 1Click request and for the NEAR RPC read of the intents.near salt (default: the global fetch). */
  fetch?: typeof fetch
  /** Fetches quotes on the integrator's backend instead of the 1Click API; status, token and deposit-submit requests still go to the 1Click API. */
  quoteProvider?: QuoteProvider
  /** The integrator's app name: the 1Click referral becomes '<appname>-tether-wdk' (default referral: 'tether-wdk'). */
  appName?: string
  /** The app fees charged on every swidge; in total at most 475 bps keyless and 500 bps with 'apiKey', 'baseUrl' or 'quoteProvider'. */
  appFees?: AppFeeOption[]
  /** The source chain: a WDK blockchain name ('arbitrum'), a 1Click chain id ('arb') or an EVM chain id (42161) (default: detected from the account). */
  fromChain?: string | number
  /** The slippage tolerance, as a decimal from 0 to below 1 (default: 0.01, i.e. 1%). */
  defaultSlippage?: number
  /** How long the deposit address of a live quote accepts deposits, in ms, a positive integer (default: 30 minutes; 2 hours for Bitcoin-family source chains). */
  deadlineMs?: number
  /** How long 1Click waits for solver quotes, in ms, a non-negative integer (default: the 1Click default). */
  quoteWaitingTimeMs?: number
  /** True for confidential ('basic') swaps, false for public ones (default: true with 'apiKey', 'baseUrl' or 'quoteProvider', false otherwise). */
  confidential?: boolean
  /** The swap type of swidges with 'fromTokenAmount' (default: 'EXACT_INPUT'). */
  swapType?: 'EXACT_INPUT' | 'FLEX_INPUT'
  /** The timeout of every 1Click request and of the NEAR RPC salt read of a sign-in, in ms, a non-negative integer (default: 15000). */
  timeoutMs?: number
  /** The max. number of retries of a failed GET request, a non-negative integer (default: 2). */
  retries?: number
  /** The base delay of the exponential retry backoff, in ms, a non-negative integer (default: 300). */
  retryDelayMs?: number
  /** How long the 1Click token list is cached, in ms, a non-negative integer (default: 600000). */
  tokenCacheTtlMs?: number
  /** The max. network fee of a swidge, in bps of the input amount (default: no cap). */
  maxNetworkFeeBps?: number | bigint
  /** The max. protocol fee of a swidge, in bps of the input amount (default: no cap). */
  maxProtocolFeeBps?: number | bigint
  /** The 1Click quote signing public key, 'ed25519:<base58>' (default: the key of the 1Click SDK). */
  quoteSigningPublicKey?: string
  /** The max. age of a live quote when its deposit is sent or, for a spend from the NEAR Confidential Balance, when its intent is signed, in ms, a positive integer (default: 120000). */
  maxQuoteAgeMs?: number
  /** The multiple of the network fee estimate a max. send keeps for gas, from 1 to 100 (default: 1.5). */
  maxAmountFeeMultiplier?: number
  /** The settings of the account's NEAR Confidential Balance session (default: the default of each setting). */
  confidentialBalance?: NearIntentsConfidentialBalanceConfig
  /** The support page every uncertain outcome points to ('support.url', 'supportText()' and the error messages), an https url without credentials, e.g. the app's own help page (default: 'https://near.com/support'). */
  supportUrl?: string
}

/** The settings of the NEAR Confidential Balance session of the bound account. */
export type NearIntentsConfidentialBalanceConfig = {
  /** How long the signed authentication payload is valid, in ms, an integer from 1 to 3600000 (default: 300000). */
  sessionDeadlineMs?: number
  /** The intents.near salt written into the payload nonce, as 8 hex characters; set, it skips the NEAR RPC read (default: the current salt of intents.near, read from 'nearRpcUrl' at sign-in and cached for 5 minutes). */
  nonceSalt?: string
  /** The NEAR RPC the current salt of intents.near is read from (view 'current_salt'): an https url without credentials, or a list of 1 to 5, tried in order; a url that answers HTTP 429 or 5xx, times out or cannot be reached is retried once, then the next is tried (default: ['https://rpc.fastnear.com', 'https://rpc.mainnet.near.org']). */
  nearRpcUrl?: string | string[]
  /** True to keep the access token in memory per account until it expires; false to sign a new session for every balance read and keep no token (default: true). */
  cacheSession?: boolean
  /** The longest time from now to the deadline of a spend intent the account signs, in ms, an integer from 1 to 345600000; a later deadline is refused, and so is one after the quote deadline (default: 345600000, 96 hours). */
  maxIntentLifetimeMs?: number
  /** The verifying contracts a spend intent may name, a non-empty list; any other is refused (default: ['intents.near', 'intents.far']). */
  verifyingContracts?: ConfidentialVerifyingContract[]
  /** The one owner of the wallet's private balance, as resolveConfidentialOwner returns it; pass the same value to the protocol of every chain. The owner account's instance signs in and spends; every other instance shields into the owner's balance, reads it with the owner's session and refuses sign-ins and spends with CONFIDENTIAL_NOT_OWNER. Changing it hides the old owner's balance (default: none, the bound account is the owner). */
  owner?: ConfidentialOwnerRef
}

/** The intents contract a NEAR Confidential Balance spend intent may name as its verifying contract: 'intents.near' or 'intents.far'. */
export type ConfidentialVerifyingContract = 'intents.near' | 'intents.far'

/** The signing standard of a NEAR Confidential Balance owner: 'erc191' (EVM accounts), 'raw_ed25519' (Solana accounts) or 'tip191' (Tron accounts). */
export type ConfidentialSigningStandard = 'erc191' | 'raw_ed25519' | 'tip191'

/** A NEAR Confidential Balance session of the bound account. */
export type ConfidentialSession = {
  /** The owner id the session was opened for, as getConfidentialAccountId returns it. */
  accountId: string
  /** The signing standard the account signed the authentication payload with. */
  standard: ConfidentialSigningStandard
  /** Unix timestamp (seconds) at which the access token expires. */
  expiresAt: number
}

/** The options of ensureConfidentialSession. */
export type EnsureConfidentialSessionOptions = {
  /** How long the access token must stay valid, in ms, an integer from 0 to 600000 (10 minutes, the spend window); a token closer to its expiry is renewed. A renewed token is used even if 1Click gives it a shorter lifetime, and 'expiresAt' reports its real expiry; that never asks for a signature (default: 300000, 5 minutes). */
  minValidityMs?: number
}

/** A NEAR Confidential Balance session that ensureConfidentialSession made sure of. */
export type EnsuredConfidentialSession = {
  /** The owner id of the session, as getConfidentialAccountId returns it. */
  accountId: string
  /** Unix timestamp (seconds) at which the access token expires; the module renews it with the refresh token, without a signature, when a request needs it and until the refresh token expires. */
  expiresAt: number
  /** How the session was had: 'cached' (valid long enough, no request), 'refreshed' (renewed with the refresh token, no signature) or 'signed' (a new sign-in, one wallet signature). */
  obtained: 'cached' | 'refreshed' | 'signed'
}

/** A token held in a NEAR Confidential Balance. */
export type ConfidentialBalanceEntry = {
  /** The 1Click asset id of the token, e.g. 'nep141:usdt.tether-token.near'. */
  token: string
  /** The available amount, in base units. */
  amount: bigint
}

/** The 1Click swap type: 'EXACT_INPUT' (exact input amount), 'EXACT_OUTPUT' (exact output amount) or 'FLEX_INPUT' (any deposit from 'minAmountIn' up is swapped). */
export type NearIntentsSwapType = 'EXACT_INPUT' | 'EXACT_OUTPUT' | 'FLEX_INPUT'

/** The 1Click confidentiality mode of a swap: 'basic' (confidential settlement) or 'public'. */
export type NearIntentsConfidentiality = 'basic' | 'public'

/** What the 'hash' of a deposit identifies: an on-chain transaction, an ERC-4337 UserOperation, or a Tron gas-free relay transfer. 'intent' marks a spend from a NEAR Confidential Balance: the deposit is a signed intent, so there is no 'hash', and 'intentHash' identifies it. */
export type DepositHashType = 'transaction' | 'user-operation' | 'gasfree-transfer' | 'intent'

/** The NEAR Intents specific swidge options. */
export type NearIntentsSwidgeExtraOptions = {
  /** The source chain, a WDK blockchain name, 1Click chain id or EVM chain id (default: the 'fromChain' configuration, else the chain detected from the account). */
  fromChain?: string | number
  /** The 1Click swap type: 'FLEX_INPUT' needs 'fromTokenAmount'; 'EXACT_INPUT' and 'EXACT_OUTPUT' must match the amount option (default: 'EXACT_INPUT' or the 'swapType' configuration with 'fromTokenAmount', 'EXACT_OUTPUT' with 'toTokenAmount'). */
  swapType?: NearIntentsSwapType
  /** True for a confidential ('basic') swap, false for a public one (default: the 'confidential' configuration). */
  confidential?: boolean
  /** True to deliver the output into a NEAR Confidential Balance instead of an address on 'toChain': a shield into the bound account's balance (the deposit is sent from the account's chain as usual; exact-in with 'fromTokenAmount' or 'useMaxAmount', 'recipient' unset or the owner id), or with 'fromConfidentialBalance' a private swap inside the balance ('recipient' unset or the owner id, another token) or a private send to the balance of the owner id in 'recipient' (the same token). Needs 'apiKey' or 'baseUrl' (default: false). */
  toConfidentialBalance?: boolean
  /** True to spend from the bound account's NEAR Confidential Balance instead of sending from its chain: the account signs a 1Click intent with `account.sign`, and no chain transaction is sent. 'fromToken' is the 1Click asset id the balance holds (as getConfidentialBalances returns it). Without 'toConfidentialBalance' it is a withdraw to 'recipient' on 'toChain' (both required). Exact-in, exact-out ('toTokenAmount') or, on swidge only, the whole balance of 'fromToken' ('useMaxAmount'); not FLEX_INPUT. Needs 'apiKey' or 'baseUrl'; 'fromChain' and 'refundAddress' do not apply (refunds go back into the balance) (default: false). */
  fromConfidentialBalance?: boolean
  /** True to move the output into a public NEAR Intents balance (1Click recipient type INTENTS); not supported (default: false). */
  toIntentsBalance?: boolean
  /** True to allow a private send to another owner's 0x id (EVM or Tron owner) without an EIP-55 checksum (default: false). */
  allowUnchecksummedRecipient?: boolean
}

/** The options of {@link NearIntentsSwidgeProtocol#createShieldDeposit}. */
export type ShieldDepositOptions = {
  /** The chain the deposit is paid on: a WDK blockchain name, 1Click chain id or EVM chain id. */
  fromChain: string | number
  /** The token paid: 'native', a contract address or a 1Click asset id on 'fromChain'. */
  fromToken: string
  /** The token the NEAR Confidential Balance receives: 'native', a contract address or a 1Click asset id on 'toChain'. */
  toToken: string
  /** The chain of 'toToken' (default: 'fromChain'). */
  toChain?: string | number
  /** The exact amount to pay, in base units. */
  fromTokenAmount: number | bigint
  /** The address on 'fromChain' that receives refunds: usually the paying account's address. */
  refundAddress: string
  /** The slippage tolerance, as a decimal from 0 to below 1 (default: the 'defaultSlippage' configuration, else 0.01). */
  slippage?: number
}

/** A shield deposit: a live 1Click quote into the bound account's NEAR Confidential Balance, for another account or wallet to pay. */
export type ShieldDeposit = {
  /** The swidge id: the deposit address, or '<address>#<memo>'. 1Click shows the status of a shield only to the signed-in owner (getSwidgeStatus); waitForConfidentialSettlement confirms it from the balance. */
  id: string
  /** The one-time 1Click deposit address to pay. */
  depositAddress: string
  /** The memo the payment must carry, if the quote has one. */
  depositMemo?: string
  /** The 1Click id of the chain the payment is made on. */
  fromChain: string
  /** The 1Click asset id of the token to pay. */
  fromToken: string
  /** The contract address of the token to pay, or undefined for the native token. */
  fromTokenAddress?: string
  /** The exact amount to pay, in base units. */
  amountIn: bigint
  /** The 1Click asset id the NEAR Confidential Balance receives. */
  toToken: string
  /** The expected amount the NEAR Confidential Balance receives, in base units. */
  toTokenAmount: bigint
  /** The amount the NEAR Confidential Balance receives at least, after slippage, in base units. */
  toTokenAmountMin: bigint
  /** The owner id of the NEAR Confidential Balance that receives the output. */
  recipient: string
  /** The itemised 1Click and app fees; the payer's network fee is not included. */
  fees: SwidgeFee[]
  /** Unix timestamp (seconds) of the quote deadline; later payments are refunded. */
  expiry: number
  /** The 1Click correlation id, for support requests. */
  correlationId?: string
  /** The verified 1Click quote response. */
  quoteResponse: OneClickQuoteResponse
}

/** The amount options of a max. send. */
export type NearIntentsSwidgeMaxAmountOptions = {
  /** Spends the max. amount of 'fromToken'. */
  useMaxAmount: true
  /** Not applicable: the max. amount is the input. */
  fromTokenAmount?: never
  /** Not applicable: a max. send is exact-in. */
  toTokenAmount?: never
}

/** The options of a NEAR Intents swidge: the common base options, one amount option (exact-in, exact-out or max. send) and the NEAR Intents specific options. */
export type NearIntentsSwidgeOptions = SwidgeCommonOptions & (SwidgeExactInOptions | SwidgeExactOutOptions | NearIntentsSwidgeMaxAmountOptions) & NearIntentsSwidgeExtraOptions

/** The options of {@link NearIntentsSwidgeProtocol#getMaxSwidgeAmount}. */
export type MaxSwidgeAmountOptions = {
  /** The source token: 'native', a contract address or a 1Click asset id. */
  fromToken: string
  /** The source chain (default: the 'fromChain' configuration, else the chain detected from the account). */
  fromChain?: string | number
  /** The multiple of the network fee estimate kept for gas, from 1 to 100 (default: the 'maxAmountFeeMultiplier' configuration, else 1.5). */
  feeMultiplier?: number
}

/** The options of {@link NearIntentsSwidgeProtocol#waitForCompletion}. */
export type WaitForCompletionOptions = {
  /** The polling interval, in ms, a non-negative integer (default: 5000). */
  intervalMs?: number
  /** How long to wait for a final status, in ms, a non-negative integer (default: 3600000). */
  timeoutMs?: number
  /** A signal that stops the wait. */
  signal?: AbortSignal
  /** How long an unknown swidge id counts as pending, in ms, a non-negative integer (default: 120000). */
  notFoundGraceMs?: number
  /** True to return on 'action-required', false to keep polling until a final status (default: true). */
  returnOnActionRequired?: boolean
  /** Called with every polled status. */
  onStatus?: SwidgeStatusListener
  /** The chain hints passed to every getSwidgeStatus call. */
  statusOptions?: NearIntentsSwidgeStatusOptions
}

/** The NEAR Intents specific options of {@link NearIntentsSwidgeProtocol#getSwidgeStatus}. */
export type NearIntentsSwidgeStatusExtraOptions = {
  /** True if the id is a shield or a spend of a NEAR Confidential Balance, for ids this process did not quote: the account's session goes with the request, and a 1Click 404 throws ConfidentialStatusUnavailableError (default: false; ids this process quoted are known). */
  confidential?: boolean
}

/** The options of {@link NearIntentsSwidgeProtocol#getSwidgeStatus}: the base chain hints plus the NEAR Intents specific options. */
export type NearIntentsSwidgeStatusOptions = SwidgeStatusOptions & NearIntentsSwidgeStatusExtraOptions

/** The kind of a NEAR Confidential Balance operation: 'shield' (a deposit from a chain into the balance), 'private-swap' (from one token of the balance to another), 'private-send' (to the balance of another owner id) or 'withdraw' (to an address on a chain). */
export type ConfidentialOperation = 'shield' | 'private-swap' | 'private-send' | 'withdraw'

/** An expected and an observed change of one token in a NEAR Confidential Balance. */
export type ConfidentialBalanceChange = {
  /** The 1Click asset id. */
  token: string
  /** The expected change, in base units: the quoted input for a debit (for an exact-out spend, which may get part of it back, any debit settles), the quoted min. output for a credit. */
  expected: bigint
  /** The observed change since the read before the operation, in base units: the decrease for a debit, the increase for a credit (negative if it moved the other way). */
  observed: bigint
}

/** The outcome of a settlement wait: 'SETTLED', 'TIMEOUT' or 'NOT_EXECUTED'. */
export type ConfidentialSettlementState = 'SETTLED' | 'TIMEOUT' | 'NOT_EXECUTED'

/** The outcome of {@link NearIntentsSwidgeProtocol#waitForConfidentialSettlement}. */
export type ConfidentialSettlement = {
  /** 'SETTLED' if the balance shows every expected change; 'TIMEOUT' if it does not after 'timeoutMs' (the operation may be pending, refunded or failed); 'NOT_EXECUTED' for the error of a spend 1Click rejected (CONFIDENTIAL_SUBMIT_REJECTED) whose first read shows no change. */
  status: ConfidentialSettlementState
  /** Set if 1Click rejected the spend (CONFIDENTIAL_SUBMIT_REJECTED) and the balance changed anyway: the wait went on as usual; report it with 'supportText()'. */
  unexpectedAfterRejection?: true
  /** On 'TIMEOUT', and with 'unexpectedAfterRejection': the support page and what support needs to find the operation. */
  support?: SupportInfo
  /** With 'support': renders a plain ticket body from it (not enumerable). */
  supportText?: () => string
  /** The kind of operation. */
  operation: ConfidentialOperation
  /** The swidge id of the operation. */
  id: string
  /** The debit of the origin token, for a spend. */
  debit?: ConfidentialBalanceChange
  /** The credit of the destination token, for a shield or a private swap. */
  credit?: ConfidentialBalanceChange
  /** The last read of the NEAR Confidential Balance. */
  balances: ConfidentialBalanceEntry[]
  /** How many times the balance was read. */
  reads: number
}

/** The options of {@link NearIntentsSwidgeProtocol#waitForConfidentialSettlement}. */
export type ConfidentialSettlementOptions = {
  /** The NEAR Confidential Balance read before the operation, from getConfidentialBalances (default: the result's 'confidentialBalanceBefore'; a shield has none, so it needs this option). */
  before?: ConfidentialBalanceEntry[]
  /** The polling interval, in ms, a non-negative integer (default: 5000). */
  intervalMs?: number
  /** How long to wait for the expected changes, in ms, a non-negative integer (default: 3600000). */
  timeoutMs?: number
  /** A signal that stops the wait. */
  signal?: AbortSignal
}

/** A shield or spend of a NEAR Confidential Balance to confirm: the result of swidge with 'toConfidentialBalance' or 'fromConfidentialBalance', a shield deposit of createShieldDeposit, or the error of a spend whose signed intent was submitted ('CONFIDENTIAL_SUBMIT_REJECTED' or 'INTENT_OUTCOME_UNKNOWN', which carry the spend's quote and the balance read before it). */
export type ConfidentialSettlementTarget = NearIntentsSwidgeResult | ShieldDeposit | IntentErrorDetails

/** A network fee estimate that is included in the quote's 'fees'. */
export type NetworkFeeEstimateAvailable = {
  /** The 'fees' have a 'network' entry. */
  available: true
}

/** A network fee estimate that is missing from the quote's 'fees'. */
export type NetworkFeeEstimateUnavailable = {
  /** The 'fees' have no 'network' entry. */
  available: false
  /** Why: the balance does not cover the simulated deposit ('INSUFFICIENT_BALANCE'), the simulated deposit failed with a revert or a transaction or transfer error ('ESTIMATE_FAILED'), or no account is bound, the wallet returned no fee, or the quote spends from a NEAR Confidential Balance, which sends no chain transaction and has no network fee ('UNSUPPORTED'). */
  reason: 'INSUFFICIENT_BALANCE' | 'ESTIMATE_FAILED' | 'UNSUPPORTED'
  /** The wallet's error, for 'INSUFFICIENT_BALANCE' and 'ESTIMATE_FAILED'. */
  cause?: unknown
}

/** The outcome of the network fee estimate of a quote. */
export type NetworkFeeEstimate = NetworkFeeEstimateAvailable | NetworkFeeEstimateUnavailable

/** How the account pays the deposit's network fee: 'native' (the chain's gas token), 'token' (a gasless account pays in a token) or 'sponsored' (a sponsor pays; also a spend from a NEAR Confidential Balance, whose signed intent 1Click executes without a fee from the account). */
export type NetworkFeeMode = 'native' | 'token' | 'sponsored'

/**
 * The NEAR Intents specific fields of a swidge quote.
 *
 * @see https://docs.near-intents.org/resources/fees
 */
export type NearIntentsSwidgeQuoteExtras = {
  /** The smallest deposit 1Click swaps, in base units. */
  minAmountIn: bigint
  /** The 1Click swap type of the quote. */
  swapType: NearIntentsSwapType
  /** True if the swap is confidential ('basic'). */
  confidential: boolean
  /** The 1Click confidentiality mode of the quote. */
  confidentiality: NearIntentsConfidentiality
  /** How the account pays the deposit's network fee. */
  networkFeeMode: NetworkFeeMode
  /** The app fees as 1Click returned them in the quote (empty if none). */
  appFeesEchoed: AppFee[]
  /** Whether 'fees' includes the network fee of the deposit, and why not. */
  networkFeeEstimate: NetworkFeeEstimate
  /** The 1Click correlation id, for support requests. */
  correlationId?: string
}

/** A NEAR Intents swidge quote: the base swidge quote plus the NEAR Intents specific fields. */
export type NearIntentsSwidgeQuote = SwidgeQuote & NearIntentsSwidgeQuoteExtras

/** The NEAR Intents specific fields of a swidge result. */
export type NearIntentsSwidgeResultExtras = {
  /** The 1Click deposit address the input was sent to. */
  depositAddress: string
  /** The memo the deposit carried, if the quote had one. */
  depositMemo?: string
  /** The 1Click swap type of the quote. */
  swapType: NearIntentsSwapType
  /** The smallest deposit 1Click swaps, in base units; a smaller deposit is refunded. */
  minAmountIn: bigint
  /** True if the swap is confidential ('basic'). */
  confidential: boolean
  /** The 1Click confidentiality mode of the quote. */
  confidentiality: NearIntentsConfidentiality
  /** How the account paid the deposit's network fee. */
  networkFeeMode: NetworkFeeMode
  /** The app fees as 1Click returned them in the quote (empty if none). */
  appFeesEchoed: AppFee[]
  /** What 'hash' identifies: an on-chain transaction, an ERC-4337 UserOperation or a Tron gas-free transfer; 'intent' for a spend from a NEAR Confidential Balance, which has no 'hash'. */
  hashType: DepositHashType
  /** True if the deposit was reported to 1Click: the deposit hash (POST /v0/deposit/submit), or for a spend from a NEAR Confidential Balance the signed intent (POST /v0/submit-intent). */
  depositSubmitted: boolean
  /** The hash of the signed intent 1Click accepted, for a spend from a NEAR Confidential Balance only. */
  intentHash?: string
  /** For a spend from a NEAR Confidential Balance only: the amounts of the origin and destination tokens in the fresh balance read taken before the live quote, which waitForConfidentialSettlement compares with. */
  confidentialBalanceBefore?: ConfidentialBalanceEntry[]
  /** Why the deposit hash was not reported, if it was not: a ProviderError with reason MISSING_TX_HASH (the wallet returned no hash) or NOT_A_CHAIN_TX_HASH (the wallet returned a UserOperation hash or a gas-free transfer id), or the error of the report: a OneClickApiError if the 1Click API failed, a OneClickRequestError if 1Click rejected it. */
  depositSubmitError?: ProviderError | ValueError
  /** The 1Click correlation id, for support requests: of the quote, or for a spend from a NEAR Confidential Balance of the intent submission. */
  correlationId?: string
  /** The 1Click signature of the quote. */
  quoteSignature: string
  /** The verified 1Click quote response. */
  quoteResponse: OneClickQuoteResponse
  /** Unix timestamp (seconds) of the quote deadline; later deposits are refunded. */
  expiry: number
  /** The estimated duration of the swap after the deposit confirms, in seconds. */
  estimatedDuration?: number
  /** True if a max. send was quoted again because the balance or gas no longer covered the first quote. */
  requoted: boolean
  /** The input amount of the first quote, if the max. send was quoted again. */
  initialFromTokenAmount?: bigint
}

/** A NEAR Intents swidge result: the base swidge result plus the NEAR Intents specific fields. */
export type NearIntentsSwidgeResult = SwidgeResult & NearIntentsSwidgeResultExtras

/** The action a swidge in the 'action-required' status needs: the deposit address received less than the quote requires. */
export type NearIntentsActionRequired = {
  /** The deposit is incomplete. */
  reason: 'INCOMPLETE_DEPOSIT'
  /** The amount the deposit address must receive, in base units. */
  requiredAmount: bigint
  /** The amount the deposit address received so far, in base units. */
  depositedAmount: bigint
  /** The missing amount, in base units. */
  shortfall: bigint
  /** Unix timestamp (seconds) by which the shortfall must arrive, if known. */
  deadline?: number
  /** The 1Click deposit address the shortfall must be sent to. */
  depositAddress: string
  /** The memo the shortfall transfer must carry, if the quote had one. */
  depositMemo?: string
}

/** The NEAR Intents specific fields of a swidge status. */
export type NearIntentsSwidgeStatusExtras = {
  /** The status as 1Click reported it, e.g. 'PENDING_DEPOSIT' or 'SUCCESS'. */
  rawStatus: string
  /** True if 'status' is 'expired': a status the module derives from 'PENDING_DEPOSIT' and the quote deadline. */
  derived?: boolean
  /** When 1Click last updated the status (ISO 8601). */
  updatedAt?: string
  /** The 1Click correlation id, for support requests. */
  correlationId?: string
  /** The 1Click swap type, if 1Click returned the quote. */
  swapType?: NearIntentsSwapType
  /** The smallest deposit 1Click swaps, in base units, if 1Click returned the quote. */
  minAmountIn?: bigint
  /** The amount the deposit address received, in base units, if 1Click reported it. */
  depositedAmount?: bigint
  /** The amount refunded to the refund address, in base units, if 1Click reported it. */
  refundedAmount?: bigint
  /** The 1Click refund reason, or 'DEPOSIT_BELOW_MIN_AMOUNT_IN' for a FLEX_INPUT deposit below 'minAmountIn' refunded without a reason. */
  refundReason?: string
  /** The action the swidge needs, if the status is 'action-required'. */
  actionRequired?: NearIntentsActionRequired
  /** If the status is 'failed': the support page and what support needs to find the swidge. */
  support?: SupportInfo
  /** With 'support': renders a plain ticket body from it (not enumerable). */
  supportText?: () => string
}

/** A NEAR Intents swidge status: the base swidge status plus the NEAR Intents specific fields. */
export type NearIntentsSwidgeStatusResult = SwidgeStatusResult & NearIntentsSwidgeStatusExtras

/** The NEAR Intents specific fields of a supported chain. */
export type NearIntentsSupportedChainExtras = {
  /** True if the module can deposit from the chain (EVM chains, Bitcoin, Solana, TON, Tron, Aptos). */
  sourceSupported: boolean
}

/** A chain listed by 1Click: the base supported chain plus the NEAR Intents specific fields. */
export type NearIntentsSupportedChain = SwidgeSupportedChain & NearIntentsSupportedChainExtras

/** The NEAR Intents specific fields of a supported token. */
export type NearIntentsSupportedTokenExtras = {
  /** The 1Click asset id of the token. */
  assetId: string
  /** The USD price of one whole token, if 1Click has one. */
  priceUsd?: number
}

/** A token listed by 1Click: the base supported token plus the NEAR Intents specific fields. */
export type NearIntentsSupportedToken = SwidgeSupportedToken & NearIntentsSupportedTokenExtras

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
   * @param account - The wallet account to use to interact with the protocol.
   * @param config - The NEAR Intents protocol configuration.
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
  constructor (account?: undefined, config?: NearIntentsSwidgeProtocolConfig)

  /**
   * Creates a new read-only swidge protocol. Quotes, status and discovery work with it.
   *
   * @param account - The wallet account to use to interact with the protocol.
   * @param config - The NEAR Intents protocol configuration.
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
  constructor (account: IWalletAccountReadOnly, config?: NearIntentsSwidgeProtocolConfig)

  /**
   * Creates a new swidge protocol.
   *
   * @param account - The wallet account to use to interact with the protocol.
   * @param config - The NEAR Intents protocol configuration.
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
  constructor (account: IWalletAccount, config?: NearIntentsSwidgeProtocolConfig)

  /** The NEAR Intents protocol configuration, without the API key. */
  protected _config: Omit<NearIntentsSwidgeProtocolConfig, 'apiKey'>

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
   * @param options - The tokens, chains and amount (exact-in, exact-out or max. send) to quote, and the optional recipient, refund address, slippage, min. output, swap type, confidentiality, shield and spend flags.
   * @returns The quoted swidge details: the input and output amounts, the itemised fees, the expiry, and the swap type, confidentiality and network fee estimate of the quote.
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
  quoteSwidge (options: NearIntentsSwidgeOptions): Promise<NearIntentsSwidgeQuote>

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
   * @param options - The tokens, chains and amount (exact-in, exact-out or max. send) to swidge, and the optional recipient, refund address, slippage, min. output, swap type, confidentiality, shield and spend flags.
   * @param config - Optional fee caps for this call (maxNetworkFeeBps, maxProtocolFeeBps).
   * @returns The swidge execution result: the swidge id, the deposit hash (or for a spend the intent hash), the input and output amounts, the itemised fees, and the deposit address and verified 1Click quote of the deposit.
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
  swidge (options: NearIntentsSwidgeOptions, config?: SwidgeProtocolConfig): Promise<NearIntentsSwidgeResult>

  /**
   * Computes the max. amount of a token the bound account can swidge. When the network fee is
   * paid from that token (native gas on a native send, or a gasless account paying its fee in
   * the same token), it is the balance minus the fee estimate times the fee multiplier, never
   * negative; otherwise it is the full balance. Works with read-only accounts.
   *
   * @param options - The source token, and optionally the source chain and fee multiplier.
   * @returns The max. amount, in base units.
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
  getMaxSwidgeAmount (options: MaxSwidgeAmountOptions): Promise<bigint>

  /**
   * Reports the on-chain transaction hash of a deposit to 1Click (POST /v0/deposit/submit), for
   * deposits swidge could not report: ERC-4337 and Tron gas-free wallets return an operation id
   * instead of the on-chain hash ('hashType').
   *
   * @param id - The swidge id returned by swidge: the deposit address, or '<address>#<memo>' when the quote had a memo.
   * @param txHash - The on-chain hash of the deposit transaction.
   * @returns Resolves once 1Click accepted the report.
   * @throws {ValueError} If the id is empty or blank.
   * @throws {ValueError} If the id has a memo separator with an empty address or memo.
   * @throws {ValueError} If the transaction hash is empty or blank.
   * @throws {OneClickRequestError} If 1Click rejects the report.
   * @throws {ProviderError} If the 1Click API fails.
   */
  reportDepositTransaction (id: string, txHash: string): Promise<void>

  /**
   * Polls the status of a swidge until it is final ('completed', 'refunded', 'failed',
   * 'expired') or, by default, 'action-required'. A 404 counts as pending during
   * 'notFoundGraceMs' (1Click may not have seen the deposit yet). Transient API failures
   * (network errors, timeouts, HTTP 429 and 5xx) are polled through until 'timeoutMs'.
   *
   * @param id - The swidge id returned by swidge: the deposit address, or '<address>#<memo>' when the quote had a memo.
   * @param options - The polling interval, timeout, abort signal, status listener and chain hints of the wait (default: the default of each option).
   * @returns The last polled status: a final one, or 'action-required' when 'returnOnActionRequired' is true.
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
  waitForCompletion (id: string, options?: WaitForCompletionOptions): Promise<NearIntentsSwidgeStatusResult>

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
   * @param id - The swidge id returned by swidge: the deposit address, or '<address>#<memo>' when the quote had a memo.
   * @param options - The source and destination chains to label the transactions with (default: the chains of the quoted assets), and whether the id is a confidential operation.
   * @returns The current swidge status: the WDK status, the raw 1Click status, the source and destination transactions and, for 'action-required', the shortfall to send.
   * @throws {ValueError} If the id is empty or blank.
   * @throws {ValueError} If the id has a memo separator with an empty address or memo.
   * @throws {NoSuchElementError} If 1Click knows no swidge with the given id.
   * @throws {NoSuchElementError} If 1Click gives no status for a shield or spend of a NEAR Confidential Balance (a ConfidentialStatusUnavailableError with the 'id' and 'sessionSent'): a 404 without the owner's session (with 'reauth': call ensureConfidentialSession on that account and ask again, or use waitForConfidentialSettlement), or a 404 or 403 with it (use waitForConfidentialSettlement), or a 401 the session could not be renewed for (the session is dropped; with 'reauth').
   * @throws {ProviderError} If the 1Click API fails to return the status.
   * @throws {ProviderError} If every 1Click answer, after the GET retries, is for another deposit address, or another deposit memo than the id's (OneClickApiError INVALID_RESPONSE): it is never mapped.
   */
  getSwidgeStatus (id: string, options?: NearIntentsSwidgeStatusOptions): Promise<NearIntentsSwidgeStatusResult>

  /**
   * Retrieves the chains supported by the provider for swidge operations.
   *
   * The chains are those of the 1Click token list. Every listed chain is a valid destination;
   * 'sourceSupported' marks the chains the module can deposit from.
   *
   * @returns The chains of the 1Click token list, in list order.
   * @throws {ProviderError} If the 1Click API fails to return the token list.
   */
  getSupportedChains (): Promise<NearIntentsSupportedChain[]>

  /**
   * Retrieves the tokens supported by the provider for swidge operations.
   *
   * With 'toChain', the result is the tokens that can be received on that chain; with only
   * 'fromChain' or 'fromToken', the tokens that can be sent from the source chain; otherwise every
   * listed token. 1Click routes any listed token to any other, so a route filter narrows the
   * result by chain only.
   *
   * @param options - The chain and route filters (default: none, every listed token).
   * @returns The supported tokens; 'token' is the 1Click asset id, accepted by quoteSwidge and swidge.
   * @throws {ProviderError} If the 1Click API fails to return the token list.
   * @throws {ProviderError} If an EVM account's provider fails to return its chain id (reason CHAIN_ID_READ_FAILED).
   * @throws {ProviderError} If a chain filter is unknown, 'fromChain' is not a supported source chain, or the source chain cannot be determined (reason UNSUPPORTED_CHAIN; the ValueError is the 'cause').
   * @throws {ProviderError} If 'fromToken' is not supported on the source chain (reason UNSUPPORTED_TOKEN; the InvalidTokenError or ValueError is the 'cause').
   */
  getSupportedTokens (options?: SwidgeSupportedTokensOptions): Promise<NearIntentsSupportedToken[]>

  /**
   * Returns the owner id of the bound account's NEAR Confidential Balance: the id 1Click knows
   * the account by. Works with read-only accounts and sends no request.
   *
   * With 'confidentialBalance.owner', every instance answers with that owner's id, whatever
   * account it is bound to (also none). Without it, the owner is the bound account: EVM accounts
   * (erc191), Solana accounts (raw_ed25519) and Tron accounts (tip191).
   *
   * @returns The owner id: the lowercase 0x address for EVM accounts, the 64 hex characters of the public key for Solana accounts, '0x' and the 20 address bytes (without the 0x41 prefix) for Tron accounts.
   * @throws {ReadOnlyAccountRequiredError} If 'confidentialBalance.owner' is not set and no account is bound.
   * @throws {UnsupportedOperationError} If 'confidentialBalance.owner' is not set and the account has no NEAR Confidential Balance signing standard: ERC-4337 smart accounts and Bitcoin, TON, Aptos or unknown accounts.
   */
  getConfidentialAccountId (): Promise<string>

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
   * @returns The owner id, signing standard and expiry of the session.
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
  authenticateConfidentialBalance (): Promise<ConfidentialSession>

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
   * @param options - How long the session must stay valid (default: 5 minutes).
   * @returns The owner id, the expiry of the access token and how the session was had.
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
  ensureConfidentialSession (options?: EnsureConfidentialSessionOptions): Promise<EnsuredConfidentialSession>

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
   * @returns The tokens of the balance with their available amounts (empty if the balance holds nothing).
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
  getConfidentialBalances (): Promise<ConfidentialBalanceEntry[]>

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
   * @param result - The result of the shield or spend: a swidge result, a shield deposit of createShieldDeposit, or the error of a spend whose signed intent was submitted (CONFIDENTIAL_SUBMIT_REJECTED or INTENT_OUTCOME_UNKNOWN).
   * @param options - The read from before the operation, the polling interval, the timeout and the abort signal (default: the default of each option).
   * @returns 'SETTLED' with the observed changes once the balance shows them, else 'TIMEOUT' with the last read after 'timeoutMs' (with 'support' and 'supportText()'); for the error of a rejected spend (CONFIDENTIAL_SUBMIT_REJECTED), 'NOT_EXECUTED' at once if the first read shows no change.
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
  waitForConfidentialSettlement (result: ConfidentialSettlementTarget, options?: ConfidentialSettlementOptions): Promise<ConfidentialSettlement>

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
   * @param options - The chain, token and exact amount of the payment, the token the balance receives, and the refund address on the paying chain.
   * @returns The deposit address, memo, token and exact amount to pay, the expected output, the fees, the expiry and the verified quote.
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
  createShieldDeposit (options: ShieldDepositOptions): Promise<ShieldDeposit>

  /**
   * Drops the NEAR Confidential Balance sessions of the bound account, for every protocol
   * instance of the account, whatever its 'baseUrl' and 'apiKey'. Safe to call when there is no
   * session or no account.
   *
   * @returns Nothing; the account has no session afterwards.
   */
  clearConfidentialSession (): void
}
