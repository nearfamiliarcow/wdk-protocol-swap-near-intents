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

import { NoSuchElementError, ProviderError, ValueError, WdkError } from '@tetherto/wdk-wallet/protocols'

/** @typedef {import('@tetherto/wdk-wallet').ProviderErrorReason} ProviderErrorReason */
/** @typedef {import('./support.js').SupportInfo} SupportInfo */
/** @typedef {import('./near-intents-swidge-protocol.js').OneClickQuoteResponse} OneClickQuoteResponse */
/** @typedef {import('./near-intents-swidge-protocol.js').ConfidentialBalanceEntry} ConfidentialBalanceEntry */
/** @typedef {import('./near-intents-swidge-protocol.js').ConfidentialSettlement} ConfidentialSettlement */
/** @typedef {import('./near-intents-swidge-protocol.js').ConfidentialSettlementTarget} ConfidentialSettlementTarget */
/** @typedef {import('./near-intents-swidge-protocol.js').ConfidentialSettlementOptions} ConfidentialSettlementOptions */
/** @typedef {import('./near-intents-swidge-protocol.js').NearIntentsSwidgeStatusResult} NearIntentsSwidgeStatusResult */
/** @typedef {import('./near-intents-swidge-protocol.js').WaitForCompletionOptions} WaitForCompletionOptions */
/** @typedef {import('./confidential-owner.js').ConfidentialOwnerFamily} ConfidentialOwnerFamily */

/**
 * The max. number of characters of a response body kept on an error.
 *
 * @internal
 * @type {number}
 */
export const MAX_ERROR_BODY_LENGTH = 500

/**
 * The hint of a sign-in 1Click refuses as 'signature verification failed' or 'invalid salt': its
 * reading of any intents.near rejection of the payload.
 */
const SALT_HINT = " The nonce salt may be stale (a wrong 'confidentialBalance.nonceSalt', or intents.near rotated its salt: sign in again to read it anew), or intents.near does not know the signer's public key or has locked the account."

/** The max. depth of the 'cause' chain read when looking for a balance error. */
const MAX_CAUSE_DEPTH = 3

/**
 * The reasons this module sets on the errors it throws or returns, besides the reasons of the
 * WDK error enums and of {@link QuoteVerificationErrorReason} and {@link ConfidentialSwapErrorReason}.
 *
 * @readonly
 * @enum {string}
 */
export const NearIntentsErrorReason = {
  /** An EVM account's provider failed to return its chain id (ProviderError). */
  CHAIN_ID_READ_FAILED: 'CHAIN_ID_READ_FAILED',
  /** The wallet failed to read a balance (ProviderError). */
  BALANCE_READ_FAILED: 'BALANCE_READ_FAILED',
  /** The wallet failed to estimate the network fee of a deposit or the gas reserve of a max. send (ProviderError or SwidgeError). */
  NETWORK_FEE_ESTIMATE_FAILED: 'NETWORK_FEE_ESTIMATE_FAILED',
  /** The wallet reported that the deposit send failed: the deposit was not made (SwidgeError). */
  DEPOSIT_SEND_FAILED: 'DEPOSIT_SEND_FAILED',
  /** The deposit send failed with an error that does not tell whether the deposit was broadcast (ProviderError). */
  DEPOSIT_OUTCOME_UNKNOWN: 'DEPOSIT_OUTCOME_UNKNOWN',
  /** The wallet returned no hash for the deposit, so it was not reported to 1Click (ProviderError). */
  MISSING_TX_HASH: 'MISSING_TX_HASH',
  /** The wallet returned a UserOperation hash or a gas-free transfer id, not an on-chain hash, so the deposit was not reported to 1Click (ProviderError). */
  NOT_A_CHAIN_TX_HASH: 'NOT_A_CHAIN_TX_HASH',
  /** The configured quote provider failed (ProviderError). */
  QUOTE_PROVIDER_ERROR: 'QUOTE_PROVIDER_ERROR',
  /** A chain filter of getSupportedTokens is unknown or not a supported source chain (ProviderError). */
  UNSUPPORTED_CHAIN: 'UNSUPPORTED_CHAIN',
  /** The 'fromToken' filter of getSupportedTokens is not supported on the source chain (ProviderError). */
  UNSUPPORTED_TOKEN: 'UNSUPPORTED_TOKEN',
  /** A wallet policy denied a wallet call (SwidgeError). */
  POLICY_VIOLATION: 'POLICY_VIOLATION',
  /** The account has been disposed (SwidgeError). */
  ACCOUNT_DISPOSED: 'ACCOUNT_DISPOSED',
  /** A deposit was already sent to the quote's deposit address in this process (QuoteAlreadyUsedError). */
  QUOTE_ALREADY_USED: 'QUOTE_ALREADY_USED',
  /** The live quote is past its deadline (QuoteExpiredError). */
  QUOTE_EXPIRED: 'QUOTE_EXPIRED',
  /** The live quote is older than 'maxQuoteAgeMs' (QuoteExpiredError). */
  QUOTE_STALE: 'QUOTE_STALE',
  /** 1Click answered HTTP 404 (OneClickApiError). */
  NOT_FOUND: 'NOT_FOUND',
  /** 1Click answered HTTP 429 (OneClickApiError). */
  RATE_LIMITED: 'RATE_LIMITED',
  /** 1Click returned a malformed response or an unexpected HTTP status (OneClickApiError). */
  INVALID_RESPONSE: 'INVALID_RESPONSE',
  /** The wallet failed to sign a NEAR Confidential Balance payload, or returned a signature in an unexpected format (ProviderError or SwidgeError). */
  INTENT_SIGN_FAILED: 'INTENT_SIGN_FAILED',
  /** The submission of a signed NEAR Confidential Balance intent failed without telling whether 1Click executed it (ProviderError). */
  INTENT_OUTCOME_UNKNOWN: 'INTENT_OUTCOME_UNKNOWN',
  /** Another spend from the same NEAR Confidential Balance is in progress in this process; nothing was requested (SwidgeError). */
  SPEND_IN_PROGRESS: 'SPEND_IN_PROGRESS',
  /** The current salt of intents.near could not be read from the NEAR RPC for a sign-in; nothing was signed (ProviderError). */
  NONCE_SALT_READ_FAILED: 'NONCE_SALT_READ_FAILED',
  /** The wallet failed to return the address of the account resolveConfidentialOwner chose as the owner (ProviderError). */
  OWNER_READ_FAILED: 'OWNER_READ_FAILED'
}

/**
 * The path of a 1Click API endpoint the module calls.
 *
 * @typedef {'/v0/tokens' | '/v0/quote' | '/v0/status' | '/v0/deposit/submit' | '/v0/auth/authenticate' | '/v0/auth/refresh' | '/v0/account/balances' | '/v0/generate-intent' | '/v0/submit-intent'} OneClickApiPath
 */

/**
 * The swidge a failed deposit send belongs to, set on the error swidge throws once the deposit
 * send was attempted.
 *
 * @typedef {Object} DepositErrorDetails
 * @property {string} id - The swidge id of the deposit, to pass to getSwidgeStatus.
 * @property {string} depositAddress - The 1Click deposit address the deposit was sent to.
 * @property {'unknown'} [outcome] - Set on a ProviderError of the deposit send (reason DEPOSIT_OUTCOME_UNKNOWN, or the wallet's own ProviderError passed through): the deposit may have been broadcast.
 * @property {SupportInfo} [support] - With 'outcome' only: the support page and what support needs to find the deposit.
 * @property {() => string} [supportText] - With 'outcome' only: renders a plain ticket body from 'support'.
 */

/**
 * The outcome of a submission that failed: 'rejected' if 1Click refused the signed intent before
 * publishing it (it was not executed and will not execute), 'unknown' if the failure does not
 * tell whether 1Click executed it (a 5xx, a timeout, a network error, a malformed answer).
 *
 * @typedef {'rejected' | 'unknown'} SubmitOutcome
 */

/**
 * Who refused a rejected submission: 'auth' if 1Click refused the authentication (HTTP 401: the
 * API key or session was not accepted, so the intent was not accepted either; fix the credentials
 * before a new quote), 'intent' if it refused the signed intent itself (HTTP 400 or 422; a new
 * quote is safe).
 *
 * @typedef {'auth' | 'intent'} SubmitRejectedBy
 */

/**
 * The spend a submitted NEAR Confidential Balance intent belongs to, set on the error swidge
 * throws once the signed intent was submitted.
 *
 * @typedef {Object} IntentErrorDetails
 * @property {SubmitOutcome} outcome - 'rejected' (ConfidentialSwapError CONFIDENTIAL_SUBMIT_REJECTED: not executed, nothing spent) or 'unknown' (ProviderError INTENT_OUTCOME_UNKNOWN: check again, then open a support ticket).
 * @property {SubmitRejectedBy} [rejectedBy] - With 'outcome' 'rejected' only: 'auth' for HTTP 401 (the API key or session was refused: fix it before a new quote), else 'intent'.
 * @property {string} id - The swidge id of the spend (its deposit address); check the balance (with the owner signed in, getSwidgeStatus is a second check).
 * @property {string} depositAddress - The 1Click deposit address the signed intent transfers to.
 * @property {string} intentDeadline - The deadline of the signed intent, as its payload writes it (RFC 3339 UTC): until then 1Click can still execute it.
 * @property {string} [correlationId] - The 1Click correlation id of the failed submission, else of the generated intent, if known.
 * @property {OneClickQuoteResponse} quoteResponse - The verified quote of the spend, as on a spend result: pass the error to waitForConfidentialSettlement to see from the balance whether the spend settled.
 * @property {ConfidentialBalanceEntry[]} confidentialBalanceBefore - The amounts of the origin and destination tokens in the balance read before the live quote, as on a spend result; waitForConfidentialSettlement compares with them.
 * @property {SupportInfo} [support] - With 'outcome' 'unknown' only: the support page and what support needs to find the spend.
 * @property {() => string} [supportText] - With 'outcome' 'unknown' only: renders a plain ticket body from 'support'.
 */

/**
 * The details of a failed 1Click request.
 *
 * @typedef {Object} OneClickErrorDetails
 * @property {'GET' | 'POST'} method - The HTTP method of the failed request.
 * @property {OneClickApiPath} path - The API path of the failed request, without host and query string.
 * @property {number} [status] - The HTTP status code, if a response was received.
 * @property {string} [correlationId] - The 1Click correlation id, if the response had one.
 * @property {string} [body] - The response body, truncated to 500 characters, if there was one.
 * @property {string} [apiMessage] - The 'message' field of the 1Click error response, if it had one.
 */

/**
 * The options of a {@link OneClickApiError}.
 *
 * @typedef {Object} OneClickApiErrorOptions
 * @property {ProviderErrorReason | 'NOT_FOUND' | 'RATE_LIMITED' | 'INVALID_RESPONSE'} reason - The reason: a ProviderErrorReason value, or 'NOT_FOUND', 'RATE_LIMITED' or 'INVALID_RESPONSE'.
 * @property {'GET' | 'POST'} method - The HTTP method of the failed request.
 * @property {OneClickApiPath} path - The API path of the failed request, without host and query string.
 * @property {number} [status] - The HTTP status code, if a response was received.
 * @property {string} [correlationId] - The 1Click correlation id, if the response had one.
 * @property {string} [body] - The response body, truncated to 500 characters, if there was one.
 * @property {string} [apiMessage] - The 'message' field of the 1Click error response, if it had one.
 * @property {unknown} [cause] - The error that made the request fail, if any.
 */

/**
 * The options of a {@link OneClickRequestError}.
 *
 * @typedef {Object} OneClickRequestErrorOptions
 * @property {'GET' | 'POST'} method - The HTTP method of the rejected request.
 * @property {OneClickApiPath} path - The API path of the rejected request, without host and query string.
 * @property {number} [status] - The HTTP status code of the rejection, if known.
 * @property {string} [correlationId] - The 1Click correlation id, if the response had one.
 * @property {string} [body] - The response body, truncated to 500 characters, if there was one.
 * @property {string} [apiMessage] - The 'message' field of the 1Click error response, if it had one.
 * @property {unknown} [cause] - The rejection this error rewords, if any.
 */

/**
 * The options of a {@link QuoteVerificationError}.
 *
 * @typedef {Object} QuoteVerificationErrorOptions
 * @property {QuoteVerificationErrorReason} reason - The reason, a {@link QuoteVerificationErrorReason} value.
 * @property {string} [correlationId] - The 1Click correlation id of the quote, if it had one.
 * @property {unknown} [cause] - The error that made the check fail, if any.
 */

/**
 * The options of a {@link QuoteExpiredError}.
 *
 * @typedef {Object} QuoteExpiredErrorOptions
 * @property {'QUOTE_EXPIRED' | 'QUOTE_STALE'} reason - 'QUOTE_EXPIRED' if the quote is past its deadline, 'QUOTE_STALE' if it is older than 'maxQuoteAgeMs'.
 * @property {string} [correlationId] - The 1Click correlation id of the quote, if it had one.
 */

/**
 * The options of a {@link QuoteAlreadyUsedError}.
 *
 * @typedef {Object} QuoteAlreadyUsedErrorOptions
 * @property {string} [correlationId] - The 1Click correlation id of the quote, if it had one.
 */

/**
 * The options of a {@link ConfidentialSwapError}.
 *
 * @typedef {Object} ConfidentialSwapErrorOptions
 * @property {ConfidentialSwapErrorReason} reason - The reason, a {@link ConfidentialSwapErrorReason} value.
 * @property {unknown} [cause] - The rejection of 1Click or of the quote provider, if any.
 * @property {ConfidentialReauth} [reauth] - The account that must sign in again, for CONFIDENTIAL_SESSION_REQUIRED and CONFIDENTIAL_SESSION_EXPIRED when no session can be had without a signature (default: none).
 */

/**
 * The account that must sign in before a NEAR Confidential Balance request can go on: call
 * ensureConfidentialSession() on the protocol bound to it, then try again.
 *
 * @typedef {Object} ConfidentialReauth
 * @property {string} ownerId - The owner id of the balance.
 * @property {ConfidentialOwnerFamily} family - The wallet family of the account that signs.
 * @property {number} [accountIndex] - The account index of the account that signs, when the module knows it (from 'confidentialBalance.owner'; WDK accounts do not report their index).
 */

/**
 * How to resume a waitForCompletion that stopped because no session could be had without a
 * signature: after ensureConfidentialSession(), call 'method' on the same protocol with 'args'.
 *
 * @typedef {Object} CompletionWaitResume
 * @property {'waitForCompletion'} method - The wait to call again.
 * @property {[string, WaitForCompletionOptions]} args - The swidge id and the options of the wait that stopped.
 */

/**
 * How to resume a waitForConfidentialSettlement that stopped because no session could be had
 * without a signature: after ensureConfidentialSession(), call 'method' on the same protocol with
 * 'args'.
 *
 * @typedef {Object} SettlementWaitResume
 * @property {'waitForConfidentialSettlement'} method - The wait to call again.
 * @property {[ConfidentialSettlementTarget, ConfidentialSettlementOptions]} args - The shield or spend the wait confirms, and the options of the wait that stopped, with 'before' set.
 */

/**
 * How to resume a wait that stopped because no session could be had without a signature.
 *
 * @typedef {CompletionWaitResume | SettlementWaitResume} WaitResume
 */

/**
 * The options of a {@link WaitAbortedError}.
 *
 * @typedef {Object} WaitAbortedErrorOptions
 * @property {unknown} [cause] - The reason of the abort signal.
 */

/**
 * The options of a {@link ConfidentialStatusUnavailableError}.
 *
 * @typedef {Object} ConfidentialStatusUnavailableErrorOptions
 * @property {string} id - The swidge id of the shield or spend.
 * @property {boolean} [sessionSent] - True if the owner's session went with the status request (default: false).
 * @property {unknown} [cause] - The 1Click error (404, or 401 or 403 with the session), if any.
 * @property {ConfidentialReauth} [reauth] - The account that must sign in again, when the owner has no session that can be had without a signature (default: none).
 */

/**
 * A thrown value, as far as its class names are read: its 'name'.
 *
 * @internal
 * @typedef {Object} NamedErrorShape
 * @property {unknown} [name] - The name of the error, if it has one.
 */

/**
 * A nested error, as far as the balance check reads it: its message.
 *
 * @internal
 * @typedef {Object} NestedErrorShape
 * @property {unknown} [message] - The message of the nested error, searched for balance wording.
 */

/**
 * The 'info' of an ethers error, as far as the balance check reads it: the RPC error.
 *
 * @internal
 * @typedef {Object} EthersErrorInfoShape
 * @property {NestedErrorShape} [error] - The RPC error ethers received, if any.
 */

/**
 * An error, or a value thrown as one, as far as the balance check reads it: WDK reasons, ethers
 * codes and nested messages.
 *
 * @internal
 * @typedef {Object} WalletErrorShape
 * @property {unknown} [reason] - The WDK error reason, if any.
 * @property {unknown} [code] - The ethers error code, if any.
 * @property {unknown} [message] - The error message, searched for balance wording.
 * @property {unknown} [shortMessage] - The short ethers message, if any.
 * @property {EthersErrorInfoShape} [info] - The ethers error info, if any.
 * @property {NestedErrorShape} [error] - A nested RPC error, if any.
 * @property {WalletErrorShape} [cause] - The error's cause, if any.
 */

/**
 * Copies the details of a 1Click request onto an error.
 *
 * @param {Error} error - The error that receives the details.
 * @param {OneClickErrorDetails} details - The method, path, status, correlation id, body and API message to copy.
 * @returns {void} Nothing; the details are set on the error.
 */
function assignDetails (error, details) {
  const target = /** @type {OneClickErrorDetails} */ (/** @type {unknown} */ (error))
  target.method = details.method
  target.path = details.path
  target.status = details.status
  target.correlationId = details.correlationId
  target.body = details.body
  target.apiMessage = details.apiMessage
}

/**
 * An error that represents a failed call to the 1Click API: the API could not be reached, timed
 * out, answered with an unexpected HTTP status, or returned a malformed body.
 */
export class OneClickApiError extends ProviderError {
  /**
   * Creates a new 1Click API error.
   *
   * @param {string} message - The human-readable description of the failure.
   * @param {OneClickApiErrorOptions} options - The error's reason, request details and cause.
   */
  constructor (message, options) {
    super(message, { reason: options.reason, cause: options.cause })

    this.name = 'OneClickApiError'

    /**
     * The HTTP method of the failed request.
     *
     * @type {'GET' | 'POST'}
     */
    this.method = options.method

    /**
     * The API path of the failed request, without host and query string.
     *
     * @type {OneClickApiPath}
     */
    this.path = options.path

    /**
     * The HTTP status code, if a response was received.
     *
     * @type {number | undefined}
     */
    this.status = options.status

    /**
     * The 1Click correlation id, if the response had one.
     *
     * @type {string | undefined}
     */
    this.correlationId = options.correlationId

    /**
     * The response body, truncated to 500 characters, if there was one.
     *
     * @type {string | undefined}
     */
    this.body = options.body

    /**
     * The 'message' field of the 1Click error response, if it had one.
     *
     * @type {string | undefined}
     */
    this.apiMessage = options.apiMessage

    /**
     * The delay the API asked for before a retry (HTTP Retry-After), in ms, if it sent one.
     *
     * @type {number | undefined}
     */
    this.retryAfterMs = undefined
  }
}

/**
 * An error that represents a request the 1Click API rejected as invalid (HTTP 400 or 422), for
 * example an unsupported pair, an amount that is too low or a recipient in the wrong format.
 */
export class OneClickRequestError extends ValueError {
  /**
   * Creates a new 1Click request error.
   *
   * @param {string} message - The human-readable description of the failure.
   * @param {OneClickRequestErrorOptions} options - The error's request details and cause.
   */
  constructor (message, options) {
    super(message, { cause: options.cause })

    this.name = 'OneClickRequestError'

    /**
     * The HTTP method of the rejected request.
     *
     * @type {'GET' | 'POST'}
     */
    this.method = options.method

    /**
     * The API path of the rejected request, without host and query string.
     *
     * @type {OneClickApiPath}
     */
    this.path = options.path

    /**
     * The HTTP status code of the rejection, if known.
     *
     * @type {number | undefined}
     */
    this.status = options.status

    /**
     * The 1Click correlation id, if the response had one.
     *
     * @type {string | undefined}
     */
    this.correlationId = options.correlationId

    /**
     * The response body, truncated to 500 characters, if there was one.
     *
     * @type {string | undefined}
     */
    this.body = options.body

    /**
     * The 'message' field of the 1Click error response, if it had one.
     *
     * @type {string | undefined}
     */
    this.apiMessage = options.apiMessage
  }
}

/**
 * The reasons of a {@link QuoteVerificationError}.
 *
 * @readonly
 * @enum {string}
 */
export const QuoteVerificationErrorReason = {
  /** The response is not a usable quote: missing fields, non-integer amounts, no deposit address or no valid deadline. */
  INVALID_RESPONSE: 'INVALID_RESPONSE',
  /** The 1Click signature is missing or does not match the quote. */
  INVALID_SIGNATURE: 'INVALID_SIGNATURE',
  /** The echoed request or the quoted amounts do not match the request. */
  QUOTE_MISMATCH: 'QUOTE_MISMATCH',
  /** The deposit address is not a valid address on the source chain. */
  INVALID_DEPOSIT_ADDRESS: 'INVALID_DEPOSIT_ADDRESS'
}

/**
 * An error that represents a quote that failed the checks done before any deposit: its
 * signature, its echoed request, its amounts or its deposit address.
 */
export class QuoteVerificationError extends ProviderError {
  /**
   * Creates a new quote verification error.
   *
   * @param {string} message - The human-readable description of the failure.
   * @param {QuoteVerificationErrorOptions} options - The error's reason, correlation id and cause.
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
 * An error that represents a live quote that is past its deadline (reason 'QUOTE_EXPIRED') or
 * older than the 'maxQuoteAgeMs' configuration (reason 'QUOTE_STALE').
 */
export class QuoteExpiredError extends ProviderError {
  /**
   * Creates a new quote expired error.
   *
   * @param {string} message - The human-readable description of the failure.
   * @param {QuoteExpiredErrorOptions} options - The error's reason and correlation id.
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
 * An error that represents a live quote whose deposit address already received a deposit from
 * this process (reason 'QUOTE_ALREADY_USED'): each quote allows one send.
 */
export class QuoteAlreadyUsedError extends ProviderError {
  /**
   * Creates a new quote already used error.
   *
   * @param {string} message - The human-readable description of the failure.
   * @param {QuoteAlreadyUsedErrorOptions} [options] - The error's correlation id (default: none).
   */
  constructor (message, options = {}) {
    super(message, { reason: NearIntentsErrorReason.QUOTE_ALREADY_USED })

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
 * The reasons of a {@link ConfidentialSwapError}.
 *
 * @readonly
 * @enum {string}
 */
export const ConfidentialSwapErrorReason = {
  /** 1Click quotes confidential swaps for authenticated partners only. */
  AUTHENTICATION_REQUIRED: 'CONFIDENTIAL_AUTHENTICATION_REQUIRED',
  /** 1Click rejected confidentiality for a FLEX_INPUT swap. */
  FLEX_INPUT_UNSUPPORTED: 'CONFIDENTIAL_FLEX_INPUT_UNSUPPORTED',
  /** The account has no NEAR Confidential Balance session. */
  SESSION_REQUIRED: 'CONFIDENTIAL_SESSION_REQUIRED',
  /** The NEAR Confidential Balance session of the account has expired. */
  SESSION_EXPIRED: 'CONFIDENTIAL_SESSION_EXPIRED',
  /** 1Click refused the signed authentication payload of the account. */
  AUTH_REJECTED: 'CONFIDENTIAL_AUTH_REJECTED',
  /** The account's wallet family has no signing standard for a NEAR Confidential Balance. */
  OWNER_UNSUPPORTED: 'CONFIDENTIAL_OWNER_UNSUPPORTED',
  /** The bound account is not the owner set in 'confidentialBalance.owner': it can shield into the owner's balance and read it, but only the owner account signs in and spends. */
  NOT_OWNER: 'CONFIDENTIAL_NOT_OWNER',
  /** The stored owner record of resolveConfidentialOwner does not match the wallet: its account at the record's family and index derives another owner id (another seed or wallet). */
  OWNER_MISMATCH: 'CONFIDENTIAL_OWNER_MISMATCH',
  /** A NEAR Confidential Balance flow was requested with a 'quoteProvider', which cannot carry the session token. */
  QUOTE_PROVIDER_UNSUPPORTED: 'CONFIDENTIAL_QUOTE_PROVIDER_UNSUPPORTED',
  /** The intent 1Click generated for a spend from a NEAR Confidential Balance is not exactly the expected transfer: the module refused to sign it. */
  INTENT_REJECTED: 'CONFIDENTIAL_INTENT_REJECTED',
  /** 1Click rejected the signed intent of a spend before publishing it (HTTP 400, 401 or 422, e.g. 'Signed intent simulation failed' or a failed signature check): it was not executed and will not execute, nothing was spent ('outcome' 'rejected'). */
  SUBMIT_REJECTED: 'CONFIDENTIAL_SUBMIT_REJECTED'
}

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
   * @param {string} message - The human-readable description of the failure.
   * @param {ConfidentialSwapErrorOptions} options - The error's reason and cause.
   */
  constructor (message, options) {
    super(message, { reason: options.reason, cause: options.cause })

    this.name = 'ConfidentialSwapError'

    /**
     * The HTTP method of the rejected request, if known.
     *
     * @type {'GET' | 'POST' | undefined}
     */
    this.method = undefined

    /**
     * The API path of the rejected request, without host and query string, if known.
     *
     * @type {OneClickApiPath | undefined}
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
     * The response body of the rejection, truncated to 500 characters, if known.
     *
     * @type {string | undefined}
     */
    this.body = undefined

    /**
     * The 'message' field of the 1Click error response, if known.
     *
     * @type {string | undefined}
     */
    this.apiMessage = undefined

    /**
     * The account that must sign in again (CONFIDENTIAL_SESSION_REQUIRED or
     * CONFIDENTIAL_SESSION_EXPIRED, when no session can be had without a signature): call
     * ensureConfidentialSession() on its protocol and try again. Undefined otherwise.
     *
     * @type {ConfidentialReauth | undefined}
     */
    this.reauth = options.reauth

    /**
     * For a settlement wait that stopped for a sign-in: the last observation of the balance, if
     * a read succeeded. Undefined otherwise.
     *
     * @type {Omit<ConfidentialSettlement, 'status'> | undefined}
     */
    this.progress = undefined

    /**
     * For a wait that stopped for a sign-in: the call that resumes it. Undefined otherwise.
     *
     * @type {WaitResume | undefined}
     */
    this.resume = undefined
  }
}

/**
 * An error that represents a wait for a swidge to complete that the caller aborted with the
 * abort signal of the wait.
 */
export class WaitAbortedError extends WdkError {
  /**
   * Creates a new wait aborted error.
   *
   * @param {string} message - The human-readable description of the failure.
   * @param {WaitAbortedErrorOptions} [options] - The error's cause: the reason of the abort signal (default: none).
   */
  constructor (message, options) {
    super(message, options)

    this.name = 'WaitAbortedError'
  }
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
   * @param {string} message - The human-readable description of the failure.
   * @param {ConfidentialStatusUnavailableErrorOptions} options - The swidge id, whether the owner's session was sent, and the 1Click error as 'cause'.
   */
  constructor (message, options) {
    super(message, { cause: options.cause })

    this.name = 'ConfidentialStatusUnavailableError'

    /**
     * The swidge id of the shield or spend 1Click gave no status for.
     *
     * @type {string}
     */
    this.id = options.id

    /**
     * True if the owner's session went with the status request: signing in again does not
     * help unless 1Click refused the session (HTTP 401); confirm from the balance.
     *
     * @type {boolean}
     */
    this.sessionSent = options.sessionSent ?? false

    /**
     * The account that must sign in again, when the owner has no session that can be had without
     * a signature: call ensureConfidentialSession() on its protocol and ask again. Undefined
     * otherwise.
     *
     * @type {ConfidentialReauth | undefined}
     */
    this.reauth = options.reauth

    /**
     * For waitForCompletion stopped for a sign-in: the last status it read, if any. Undefined
     * otherwise.
     *
     * @type {NearIntentsSwidgeStatusResult | undefined}
     */
    this.progress = undefined

    /**
     * For waitForCompletion stopped for a sign-in: the call that resumes it. Undefined otherwise.
     *
     * @type {WaitResume | undefined}
     */
    this.resume = undefined
  }
}

/**
 * Copies the details of a 1Click request (method, path, status, correlation id, body and API
 * message) from a 1Click error onto another error.
 *
 * @internal
 * @template {Error} E
 * @param {E} target - The error to copy the details onto.
 * @param {unknown} source - The original error; only a OneClickApiError or OneClickRequestError has details to copy.
 * @returns {E} The target error, with the details of the source set on it.
 */
export function copyApiDetails (target, source) {
  if (source instanceof OneClickApiError || source instanceof OneClickRequestError) {
    assignDetails(target, source)
  }

  return target
}

/**
 * Maps a 1Click refusal of a NEAR Confidential Balance authentication to a ConfidentialSwapError
 * with reason 'CONFIDENTIAL_AUTH_REJECTED': a rejected request (HTTP 400 or 422, e.g. 'invalid
 * nonce' or 'timestamp validation failed') or HTTP 401 ('signature verification failed'). The
 * request body is only the signed payload, so each of these is a refusal of the payload.
 *
 * @internal
 * @param {unknown} error - The error of POST /v0/auth/authenticate.
 * @returns {unknown} The mapped error, with the request details and the original as 'cause'; any other error unchanged.
 */
export function mapAuthRejection (error) {
  const rejected = error instanceof OneClickRequestError || (error instanceof OneClickApiError && error.status === 401)
  if (!rejected) return error

  const apiMessage = error.apiMessage
  const correlation = error.correlationId !== undefined ? ` (correlationId: ${error.correlationId})` : ''

  let hint = ''
  if (/timestamp validation failed/i.test(apiMessage ?? '')) hint = ' Check the device clock: the payload start time must be within 5 minutes of the 1Click clock.'
  else if (/invalid nonce/i.test(apiMessage ?? '')) hint = " Check the 'confidentialBalance.nonceSalt' configuration."
  else if (/invalid salt|signature verification failed/i.test(apiMessage ?? '')) hint = SALT_HINT

  const mapped = new ConfidentialSwapError(
    `1Click refused the signed NEAR Confidential Balance authentication${apiMessage ? ` (${apiMessage})` : ''}${correlation}. No session was opened.${hint}`,
    { reason: ConfidentialSwapErrorReason.AUTH_REJECTED, cause: error })
  assignDetails(mapped, error)
  return mapped
}

/**
 * Truncates a response body for an error.
 *
 * @internal
 * @param {string} body - The response body to truncate.
 * @returns {string} The body cut to 500 characters, with a '…[truncated]' marker when it was longer.
 */
export function truncateBody (body) {
  if (body.length <= MAX_ERROR_BODY_LENGTH) return body
  return body.slice(0, MAX_ERROR_BODY_LENGTH) + '…[truncated]'
}

/**
 * Returns the class names of an error: its 'name' and the constructor names along its prototype
 * chain, for errors of any copy of `@tetherto/wdk-wallet` or `@tetherto/wdk-policies`.
 *
 * @internal
 * @param {unknown} error - The thrown value whose classes are listed.
 * @returns {Set<string>} The class names, empty for a value that is not an object.
 */
export function errorClassNames (error) {
  /** @type {Set<string>} */
  const names = new Set()
  if (error === null || typeof error !== 'object') return names

  const name = /** @type {NamedErrorShape} */ (error).name
  if (typeof name === 'string') names.add(name)

  for (let proto = Object.getPrototypeOf(error); proto !== null; proto = Object.getPrototypeOf(proto)) {
    const constructorName = proto.constructor?.name
    if (typeof constructorName === 'string' && constructorName !== '') names.add(constructorName)
  }

  return names
}

/**
 * Collects the messages of an error, its ethers details and its causes.
 *
 * @param {WalletErrorShape} error - The error to read, along with up to two levels of causes.
 * @returns {string} The messages, joined with ' | '.
 */
function errorText (error) {
  const parts = []
  /** @type {WalletErrorShape | undefined} */
  let current = error
  for (let depth = 0; current && depth < MAX_CAUSE_DEPTH; current = current.cause, depth++) {
    for (const value of [current.message, current.shortMessage, current.info?.error?.message, current.error?.message]) {
      if (typeof value === 'string') parts.push(value)
    }
  }
  return parts.join(' | ')
}

/**
 * Tells whether a wallet error says the account cannot pay, and which balance is short. Reads
 * WDK error reasons, the ethers 'INSUFFICIENT_FUNDS' code and the usual node and wallet messages
 * ("insufficient funds", "insufficient token balance", "transfer amount exceeds balance"). A bare
 * revert without data does not count.
 *
 * @internal
 * @param {unknown} error - The wallet error to inspect.
 * @param {boolean} native - True if the source token is the native token.
 * @returns {'INSUFFICIENT_BALANCE' | 'INSUFFICIENT_TOKEN_BALANCE' | undefined} The swidge error reason, or undefined if the error is not clearly a balance error.
 */
export function balanceErrorReason (error, native) {
  if (error === null || typeof error !== 'object') return undefined
  const shape = /** @type {WalletErrorShape} */ (error)

  /** @type {WalletErrorShape | undefined} */
  let current = shape
  for (let depth = 0; current && depth < MAX_CAUSE_DEPTH; current = current.cause, depth++) {
    if (current.reason === 'INSUFFICIENT_TOKEN_BALANCE') return 'INSUFFICIENT_TOKEN_BALANCE'
    if (current.reason === 'INSUFFICIENT_BALANCE' || current.code === 'INSUFFICIENT_FUNDS') return 'INSUFFICIENT_BALANCE'
  }

  const text = errorText(shape)
  if (/insufficient token balance|transfer amount exceeds balance|exceeds token balance/i.test(text)) return 'INSUFFICIENT_TOKEN_BALANCE'
  if (/insufficient funds|insufficient (native|gas|eth|trx|sol|ton) balance/i.test(text)) return 'INSUFFICIENT_BALANCE'
  if (/insufficient balance|not enough (balance|funds)/i.test(text)) return native ? 'INSUFFICIENT_BALANCE' : 'INSUFFICIENT_TOKEN_BALANCE'
  return undefined
}
