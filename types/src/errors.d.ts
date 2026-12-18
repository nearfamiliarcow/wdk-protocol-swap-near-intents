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

import { NoSuchElementError, ProviderError, ValueError, WdkError } from '@tetherto/wdk-wallet/protocols'

import type { ProviderErrorReason } from '@tetherto/wdk-wallet'
import type {
  ConfidentialBalanceEntry,
  ConfidentialSettlement,
  ConfidentialSettlementOptions,
  ConfidentialSettlementTarget,
  NearIntentsSwidgeStatusResult,
  OneClickQuoteResponse,
  WaitForCompletionOptions
} from './near-intents-swidge-protocol.js'
import type { ConfidentialOwnerFamily } from './confidential-owner.js'
import type { SupportInfo } from './support.js'

/**
 * The reasons this module sets on the errors it throws or returns, besides the reasons of the
 * WDK error enums and of {@link QuoteVerificationErrorReason} and {@link ConfidentialSwapErrorReason}.
 */
export const NearIntentsErrorReason: {
  /** An EVM account's provider failed to return its chain id (ProviderError). */
  readonly CHAIN_ID_READ_FAILED: 'CHAIN_ID_READ_FAILED'
  /** The wallet failed to read a balance (ProviderError). */
  readonly BALANCE_READ_FAILED: 'BALANCE_READ_FAILED'
  /** The wallet failed to estimate the network fee of a deposit or the gas reserve of a max. send (ProviderError or SwidgeError). */
  readonly NETWORK_FEE_ESTIMATE_FAILED: 'NETWORK_FEE_ESTIMATE_FAILED'
  /** The wallet reported that the deposit send failed: the deposit was not made (SwidgeError). */
  readonly DEPOSIT_SEND_FAILED: 'DEPOSIT_SEND_FAILED'
  /** The deposit send failed with an error that does not tell whether the deposit was broadcast (ProviderError). */
  readonly DEPOSIT_OUTCOME_UNKNOWN: 'DEPOSIT_OUTCOME_UNKNOWN'
  /** The wallet returned no hash for the deposit, so it was not reported to 1Click (ProviderError). */
  readonly MISSING_TX_HASH: 'MISSING_TX_HASH'
  /** The wallet returned a UserOperation hash or a gas-free transfer id, not an on-chain hash, so the deposit was not reported to 1Click (ProviderError). */
  readonly NOT_A_CHAIN_TX_HASH: 'NOT_A_CHAIN_TX_HASH'
  /** The configured quote provider failed (ProviderError). */
  readonly QUOTE_PROVIDER_ERROR: 'QUOTE_PROVIDER_ERROR'
  /** A chain filter of getSupportedTokens is unknown or not a supported source chain (ProviderError). */
  readonly UNSUPPORTED_CHAIN: 'UNSUPPORTED_CHAIN'
  /** The 'fromToken' filter of getSupportedTokens is not supported on the source chain (ProviderError). */
  readonly UNSUPPORTED_TOKEN: 'UNSUPPORTED_TOKEN'
  /** A wallet policy denied a wallet call (SwidgeError). */
  readonly POLICY_VIOLATION: 'POLICY_VIOLATION'
  /** The account has been disposed (SwidgeError). */
  readonly ACCOUNT_DISPOSED: 'ACCOUNT_DISPOSED'
  /** A deposit was already sent to the quote's deposit address in this process (QuoteAlreadyUsedError). */
  readonly QUOTE_ALREADY_USED: 'QUOTE_ALREADY_USED'
  /** The live quote is past its deadline (QuoteExpiredError). */
  readonly QUOTE_EXPIRED: 'QUOTE_EXPIRED'
  /** The live quote is older than 'maxQuoteAgeMs' (QuoteExpiredError). */
  readonly QUOTE_STALE: 'QUOTE_STALE'
  /** 1Click answered HTTP 404 (OneClickApiError). */
  readonly NOT_FOUND: 'NOT_FOUND'
  /** 1Click answered HTTP 429 (OneClickApiError). */
  readonly RATE_LIMITED: 'RATE_LIMITED'
  /** 1Click returned a malformed response or an unexpected HTTP status (OneClickApiError). */
  readonly INVALID_RESPONSE: 'INVALID_RESPONSE'
  /** The wallet failed to sign a NEAR Confidential Balance payload, or returned a signature in an unexpected format (ProviderError or SwidgeError). */
  readonly INTENT_SIGN_FAILED: 'INTENT_SIGN_FAILED'
  /** The submission of a signed NEAR Confidential Balance intent failed without telling whether 1Click executed it (ProviderError). */
  readonly INTENT_OUTCOME_UNKNOWN: 'INTENT_OUTCOME_UNKNOWN'
  /** Another spend from the same NEAR Confidential Balance is in progress in this process; nothing was requested (SwidgeError). */
  readonly SPEND_IN_PROGRESS: 'SPEND_IN_PROGRESS'
  /** The current salt of intents.near could not be read from the NEAR RPC for a sign-in; nothing was signed (ProviderError). */
  readonly NONCE_SALT_READ_FAILED: 'NONCE_SALT_READ_FAILED'
  /** The wallet failed to return the address of the account resolveConfidentialOwner chose as the owner (ProviderError). */
  readonly OWNER_READ_FAILED: 'OWNER_READ_FAILED'
}

/**
 * The reasons this module sets on the errors it throws or returns, besides the reasons of the
 * WDK error enums and of {@link QuoteVerificationErrorReason} and {@link ConfidentialSwapErrorReason}.
 */
export type NearIntentsErrorReason = (typeof NearIntentsErrorReason)[keyof typeof NearIntentsErrorReason]

/** The path of a 1Click API endpoint the module calls. */
export type OneClickApiPath = '/v0/tokens' | '/v0/quote' | '/v0/status' | '/v0/deposit/submit' | '/v0/auth/authenticate' | '/v0/auth/refresh' | '/v0/account/balances' | '/v0/generate-intent' | '/v0/submit-intent'

/**
 * The swidge a failed deposit send belongs to, set on the error swidge throws once the deposit
 * send was attempted.
 */
export type DepositErrorDetails = {
  /** The swidge id of the deposit, to pass to getSwidgeStatus. */
  id: string
  /** The 1Click deposit address the deposit was sent to. */
  depositAddress: string
  /** Set on a ProviderError of the deposit send (reason DEPOSIT_OUTCOME_UNKNOWN, or the wallet's own ProviderError passed through): the deposit may have been broadcast. */
  outcome?: 'unknown'
  /** With 'outcome' only: the support page and what support needs to find the deposit. */
  support?: SupportInfo
  /** With 'outcome' only: renders a plain ticket body from 'support'. */
  supportText?: () => string
}

/**
 * The outcome of a submission that failed: 'rejected' if 1Click refused the signed intent before
 * publishing it (it was not executed and will not execute), 'unknown' if the failure does not
 * tell whether 1Click executed it (a 5xx, a timeout, a network error, a malformed answer).
 */
export type SubmitOutcome = 'rejected' | 'unknown'

/**
 * Who refused a rejected submission: 'auth' if 1Click refused the authentication (HTTP 401: the
 * API key or session was not accepted, so the intent was not accepted either; fix the credentials
 * before a new quote), 'intent' if it refused the signed intent itself (HTTP 400 or 422; a new
 * quote is safe).
 */
export type SubmitRejectedBy = 'auth' | 'intent'

/**
 * The spend a submitted NEAR Confidential Balance intent belongs to, set on the error swidge
 * throws once the signed intent was submitted.
 */
export type IntentErrorDetails = {
  /** 'rejected' (ConfidentialSwapError CONFIDENTIAL_SUBMIT_REJECTED: not executed, nothing spent) or 'unknown' (ProviderError INTENT_OUTCOME_UNKNOWN: check again, then open a support ticket). */
  outcome: SubmitOutcome
  /** With 'outcome' 'rejected' only: 'auth' for HTTP 401 (the API key or session was refused: fix it before a new quote), else 'intent'. */
  rejectedBy?: SubmitRejectedBy
  /** The swidge id of the spend (its deposit address); check the balance (with the owner signed in, getSwidgeStatus is a second check). */
  id: string
  /** The 1Click deposit address the signed intent transfers to. */
  depositAddress: string
  /** The deadline of the signed intent, as its payload writes it (RFC 3339 UTC): until then 1Click can still execute it. */
  intentDeadline: string
  /** The 1Click correlation id of the failed submission, else of the generated intent, if known. */
  correlationId?: string
  /** The verified quote of the spend, as on a spend result: pass the error to waitForConfidentialSettlement to see from the balance whether the spend settled. */
  quoteResponse: OneClickQuoteResponse
  /** The amounts of the origin and destination tokens in the balance read before the live quote, as on a spend result; waitForConfidentialSettlement compares with them. */
  confidentialBalanceBefore: ConfidentialBalanceEntry[]
  /** With 'outcome' 'unknown' only: the support page and what support needs to find the spend. */
  support?: SupportInfo
  /** With 'outcome' 'unknown' only: renders a plain ticket body from 'support'. */
  supportText?: () => string
}

/** The details of a failed 1Click request. */
export type OneClickErrorDetails = {
  /** The HTTP method of the failed request. */
  method: 'GET' | 'POST'
  /** The API path of the failed request, without host and query string. */
  path: OneClickApiPath
  /** The HTTP status code, if a response was received. */
  status?: number
  /** The 1Click correlation id, if the response had one. */
  correlationId?: string
  /** The response body, truncated to 500 characters, if there was one. */
  body?: string
  /** The 'message' field of the 1Click error response, if it had one. */
  apiMessage?: string
}

/** The options of a {@link OneClickApiError}. */
export type OneClickApiErrorOptions = {
  /** The reason: a ProviderErrorReason value, or 'NOT_FOUND', 'RATE_LIMITED' or 'INVALID_RESPONSE'. */
  reason: ProviderErrorReason | 'NOT_FOUND' | 'RATE_LIMITED' | 'INVALID_RESPONSE'
  /** The HTTP method of the failed request. */
  method: 'GET' | 'POST'
  /** The API path of the failed request, without host and query string. */
  path: OneClickApiPath
  /** The HTTP status code, if a response was received. */
  status?: number
  /** The 1Click correlation id, if the response had one. */
  correlationId?: string
  /** The response body, truncated to 500 characters, if there was one. */
  body?: string
  /** The 'message' field of the 1Click error response, if it had one. */
  apiMessage?: string
  /** The error that made the request fail, if any. */
  cause?: unknown
}

/** The options of a {@link OneClickRequestError}. */
export type OneClickRequestErrorOptions = {
  /** The HTTP method of the rejected request. */
  method: 'GET' | 'POST'
  /** The API path of the rejected request, without host and query string. */
  path: OneClickApiPath
  /** The HTTP status code of the rejection, if known. */
  status?: number
  /** The 1Click correlation id, if the response had one. */
  correlationId?: string
  /** The response body, truncated to 500 characters, if there was one. */
  body?: string
  /** The 'message' field of the 1Click error response, if it had one. */
  apiMessage?: string
  /** The rejection this error rewords, if any. */
  cause?: unknown
}

/** The options of a {@link QuoteVerificationError}. */
export type QuoteVerificationErrorOptions = {
  /** The reason, a {@link QuoteVerificationErrorReason} value. */
  reason: QuoteVerificationErrorReason
  /** The 1Click correlation id of the quote, if it had one. */
  correlationId?: string
  /** The error that made the check fail, if any. */
  cause?: unknown
}

/** The options of a {@link QuoteExpiredError}. */
export type QuoteExpiredErrorOptions = {
  /** 'QUOTE_EXPIRED' if the quote is past its deadline, 'QUOTE_STALE' if it is older than 'maxQuoteAgeMs'. */
  reason: 'QUOTE_EXPIRED' | 'QUOTE_STALE'
  /** The 1Click correlation id of the quote, if it had one. */
  correlationId?: string
}

/** The options of a {@link QuoteAlreadyUsedError}. */
export type QuoteAlreadyUsedErrorOptions = {
  /** The 1Click correlation id of the quote, if it had one. */
  correlationId?: string
}

/** The options of a {@link ConfidentialSwapError}. */
export type ConfidentialSwapErrorOptions = {
  /** The reason, a {@link ConfidentialSwapErrorReason} value. */
  reason: ConfidentialSwapErrorReason
  /** The rejection of 1Click or of the quote provider, if any. */
  cause?: unknown
  /** The account that must sign in again, for CONFIDENTIAL_SESSION_REQUIRED and CONFIDENTIAL_SESSION_EXPIRED when no session can be had without a signature (default: none). */
  reauth?: ConfidentialReauth
}

/**
 * The account that must sign in before a NEAR Confidential Balance request can go on: call
 * ensureConfidentialSession() on the protocol bound to it, then try again.
 */
export type ConfidentialReauth = {
  /** The owner id of the balance. */
  ownerId: string
  /** The wallet family of the account that signs. */
  family: ConfidentialOwnerFamily
  /** The account index of the account that signs, when the module knows it (from 'confidentialBalance.owner'; WDK accounts do not report their index). */
  accountIndex?: number
}

/**
 * How to resume a waitForCompletion that stopped because no session could be had without a
 * signature: after ensureConfidentialSession(), call 'method' on the same protocol with 'args'.
 */
export type CompletionWaitResume = {
  /** The wait to call again. */
  method: 'waitForCompletion'
  /** The swidge id and the options of the wait that stopped. */
  args: [string, WaitForCompletionOptions]
}

/**
 * How to resume a waitForConfidentialSettlement that stopped because no session could be had
 * without a signature: after ensureConfidentialSession(), call 'method' on the same protocol with
 * 'args'.
 */
export type SettlementWaitResume = {
  /** The wait to call again. */
  method: 'waitForConfidentialSettlement'
  /** The shield or spend the wait confirms, and the options of the wait that stopped, with 'before' set. */
  args: [ConfidentialSettlementTarget, ConfidentialSettlementOptions]
}

/** How to resume a wait that stopped because no session could be had without a signature. */
export type WaitResume = CompletionWaitResume | SettlementWaitResume

/** The options of a {@link WaitAbortedError}. */
export type WaitAbortedErrorOptions = {
  /** The reason of the abort signal. */
  cause?: unknown
}

/** The options of a {@link ConfidentialStatusUnavailableError}. */
export type ConfidentialStatusUnavailableErrorOptions = {
  /** The swidge id of the shield or spend. */
  id: string
  /** True if the owner's session went with the status request (default: false). */
  sessionSent?: boolean
  /** The 1Click error (404, or 401 or 403 with the session), if any. */
  cause?: unknown
  /** The account that must sign in again, when the owner has no session that can be had without a signature (default: none). */
  reauth?: ConfidentialReauth
}

/**
 * An error that represents a failed call to the 1Click API: the API could not be reached, timed
 * out, answered with an unexpected HTTP status, or returned a malformed body.
 */
export class OneClickApiError extends ProviderError {
  /**
   * Creates a new 1Click API error.
   *
   * @param message - The human-readable description of the failure.
   * @param options - The error's reason, request details and cause.
   */
  constructor (message: string, options: OneClickApiErrorOptions)
  /** The HTTP method of the failed request. */
  method: 'GET' | 'POST'
  /** The API path of the failed request, without host and query string. */
  path: OneClickApiPath
  /** The HTTP status code, if a response was received. */
  status: number | undefined
  /** The 1Click correlation id, if the response had one. */
  correlationId: string | undefined
  /** The response body, truncated to 500 characters, if there was one. */
  body: string | undefined
  /** The 'message' field of the 1Click error response, if it had one. */
  apiMessage: string | undefined
  /** The delay the API asked for before a retry (HTTP Retry-After), in ms, if it sent one. */
  retryAfterMs: number | undefined
}

/**
 * An error that represents a request the 1Click API rejected as invalid (HTTP 400 or 422), for
 * example an unsupported pair, an amount that is too low or a recipient in the wrong format.
 */
export class OneClickRequestError extends ValueError {
  /**
   * Creates a new 1Click request error.
   *
   * @param message - The human-readable description of the failure.
   * @param options - The error's request details and cause.
   */
  constructor (message: string, options: OneClickRequestErrorOptions)
  /** The HTTP method of the rejected request. */
  method: 'GET' | 'POST'
  /** The API path of the rejected request, without host and query string. */
  path: OneClickApiPath
  /** The HTTP status code of the rejection, if known. */
  status: number | undefined
  /** The 1Click correlation id, if the response had one. */
  correlationId: string | undefined
  /** The response body, truncated to 500 characters, if there was one. */
  body: string | undefined
  /** The 'message' field of the 1Click error response, if it had one. */
  apiMessage: string | undefined
}

/** The reasons of a {@link QuoteVerificationError}. */
export const QuoteVerificationErrorReason: {
  /** The response is not a usable quote: missing fields, non-integer amounts, no deposit address or no valid deadline. */
  readonly INVALID_RESPONSE: 'INVALID_RESPONSE'
  /** The 1Click signature is missing or does not match the quote. */
  readonly INVALID_SIGNATURE: 'INVALID_SIGNATURE'
  /** The echoed request or the quoted amounts do not match the request. */
  readonly QUOTE_MISMATCH: 'QUOTE_MISMATCH'
  /** The deposit address is not a valid address on the source chain. */
  readonly INVALID_DEPOSIT_ADDRESS: 'INVALID_DEPOSIT_ADDRESS'
}

/** The reasons of a {@link QuoteVerificationError}. */
export type QuoteVerificationErrorReason = (typeof QuoteVerificationErrorReason)[keyof typeof QuoteVerificationErrorReason]

/**
 * An error that represents a quote that failed the checks done before any deposit: its
 * signature, its echoed request, its amounts or its deposit address.
 */
export class QuoteVerificationError extends ProviderError {
  /**
   * Creates a new quote verification error.
   *
   * @param message - The human-readable description of the failure.
   * @param options - The error's reason, correlation id and cause.
   */
  constructor (message: string, options: QuoteVerificationErrorOptions)
  /** The 1Click correlation id of the quote, if it had one. */
  correlationId: string | undefined
}

/**
 * An error that represents a live quote that is past its deadline (reason 'QUOTE_EXPIRED') or
 * older than the 'maxQuoteAgeMs' configuration (reason 'QUOTE_STALE').
 */
export class QuoteExpiredError extends ProviderError {
  /**
   * Creates a new quote expired error.
   *
   * @param message - The human-readable description of the failure.
   * @param options - The error's reason and correlation id.
   */
  constructor (message: string, options: QuoteExpiredErrorOptions)
  /** The 1Click correlation id of the quote, if it had one. */
  correlationId: string | undefined
}

/**
 * An error that represents a live quote whose deposit address already received a deposit from
 * this process (reason 'QUOTE_ALREADY_USED'): each quote allows one send.
 */
export class QuoteAlreadyUsedError extends ProviderError {
  /**
   * Creates a new quote already used error.
   *
   * @param message - The human-readable description of the failure.
   * @param options - The error's correlation id (default: none).
   */
  constructor (message: string, options?: QuoteAlreadyUsedErrorOptions)
  /** The 1Click correlation id of the quote, if it had one. */
  correlationId: string | undefined
}

/** The reasons of a {@link ConfidentialSwapError}. */
export const ConfidentialSwapErrorReason: {
  /** 1Click quotes confidential swaps for authenticated partners only. */
  readonly AUTHENTICATION_REQUIRED: 'CONFIDENTIAL_AUTHENTICATION_REQUIRED'
  /** 1Click rejected confidentiality for a FLEX_INPUT swap. */
  readonly FLEX_INPUT_UNSUPPORTED: 'CONFIDENTIAL_FLEX_INPUT_UNSUPPORTED'
  /** The account has no NEAR Confidential Balance session. */
  readonly SESSION_REQUIRED: 'CONFIDENTIAL_SESSION_REQUIRED'
  /** The NEAR Confidential Balance session of the account has expired. */
  readonly SESSION_EXPIRED: 'CONFIDENTIAL_SESSION_EXPIRED'
  /** 1Click refused the signed authentication payload of the account. */
  readonly AUTH_REJECTED: 'CONFIDENTIAL_AUTH_REJECTED'
  /** The account's wallet family has no signing standard for a NEAR Confidential Balance. */
  readonly OWNER_UNSUPPORTED: 'CONFIDENTIAL_OWNER_UNSUPPORTED'
  /** The bound account is not the owner set in 'confidentialBalance.owner': it can shield into the owner's balance and read it, but only the owner account signs in and spends. */
  readonly NOT_OWNER: 'CONFIDENTIAL_NOT_OWNER'
  /** The stored owner record of resolveConfidentialOwner does not match the wallet: its account at the record's family and index derives another owner id (another seed or wallet). */
  readonly OWNER_MISMATCH: 'CONFIDENTIAL_OWNER_MISMATCH'
  /** A NEAR Confidential Balance flow was requested with a 'quoteProvider', which cannot carry the session token. */
  readonly QUOTE_PROVIDER_UNSUPPORTED: 'CONFIDENTIAL_QUOTE_PROVIDER_UNSUPPORTED'
  /** The intent 1Click generated for a spend from a NEAR Confidential Balance is not exactly the expected transfer: the module refused to sign it. */
  readonly INTENT_REJECTED: 'CONFIDENTIAL_INTENT_REJECTED'
  /** 1Click rejected the signed intent of a spend before publishing it (HTTP 400, 401 or 422, e.g. 'Signed intent simulation failed' or a failed signature check): it was not executed and will not execute, nothing was spent ('outcome' 'rejected'). */
  readonly SUBMIT_REJECTED: 'CONFIDENTIAL_SUBMIT_REJECTED'
}

/** The reasons of a {@link ConfidentialSwapError}. */
export type ConfidentialSwapErrorReason = (typeof ConfidentialSwapErrorReason)[keyof typeof ConfidentialSwapErrorReason]

/**
 * An error that represents a confidential operation 1Click refused or the module could not
 * start: a confidential quote that needs a partner key or a swap type 1Click does not support
 * confidentially, a NEAR Confidential Balance request without a valid session, or a spend from a
 * NEAR Confidential Balance whose generated intent the module refused or whose signed intent
 * 1Click refused.
 */
export class ConfidentialSwapError extends ProviderError {
  /**
   * Creates a new confidential swap error.
   *
   * @param message - The human-readable description of the failure.
   * @param options - The error's reason and cause.
   */
  constructor (message: string, options: ConfidentialSwapErrorOptions)
  /** The HTTP method of the rejected request, if known. */
  method: 'GET' | 'POST' | undefined
  /** The API path of the rejected request, without host and query string, if known. */
  path: OneClickApiPath | undefined
  /** The HTTP status code of the rejection, if known. */
  status: number | undefined
  /** The 1Click correlation id of the rejection, if known. */
  correlationId: string | undefined
  /** The response body of the rejection, truncated to 500 characters, if known. */
  body: string | undefined
  /** The 'message' field of the 1Click error response, if known. */
  apiMessage: string | undefined
  /** The account that must sign in again (CONFIDENTIAL_SESSION_REQUIRED or CONFIDENTIAL_SESSION_EXPIRED, when no session can be had without a signature): call ensureConfidentialSession() on its protocol and try again. Undefined otherwise. */
  reauth: ConfidentialReauth | undefined
  /** For a settlement wait that stopped for a sign-in: the last observation of the balance, if a read succeeded. Undefined otherwise. */
  progress: Omit<ConfidentialSettlement, 'status'> | undefined
  /** For a wait that stopped for a sign-in: the call that resumes it. Undefined otherwise. */
  resume: WaitResume | undefined
}

/**
 * An error that represents a wait for a swidge to complete that the caller aborted with the
 * abort signal of the wait.
 */
export class WaitAbortedError extends WdkError {
  /**
   * Creates a new wait aborted error.
   *
   * @param message - The human-readable description of the failure.
   * @param options - The error's cause: the reason of the abort signal (default: none).
   */
  constructor (message: string, options?: WaitAbortedErrorOptions)
}

/**
 * An error that tells the caller that 1Click gave no status for a NEAR Confidential Balance
 * operation (a shield or a spend). A {@link NoSuchElementError}, as the base status contract
 * declares.
 */
export class ConfidentialStatusUnavailableError extends NoSuchElementError {
  /**
   * Creates a new confidential status unavailable error.
   *
   * @param message - The human-readable description of the failure.
   * @param options - The swidge id, whether the owner's session was sent, and the 1Click error as 'cause'.
   */
  constructor (message: string, options: ConfidentialStatusUnavailableErrorOptions)

  /** The swidge id of the shield or spend 1Click gave no status for. */
  id: string

  /**
   * True if the owner's session went with the status request: signing in again does not help
   * unless 1Click refused the session (HTTP 401); confirm from the balance.
   */
  sessionSent: boolean

  /** The account that must sign in again, when the owner has no session that can be had without a signature: call ensureConfidentialSession() on its protocol and ask again. Undefined otherwise. */
  reauth: ConfidentialReauth | undefined

  /** For waitForCompletion stopped for a sign-in: the last status it read, if any. Undefined otherwise. */
  progress: NearIntentsSwidgeStatusResult | undefined

  /** For waitForCompletion stopped for a sign-in: the call that resumes it. Undefined otherwise. */
  resume: WaitResume | undefined
}
