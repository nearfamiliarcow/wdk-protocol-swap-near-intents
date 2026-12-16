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

import { ProviderError, ValueError, WdkError } from '@tetherto/wdk-wallet/protocols'

import type { ProviderErrorReason } from '@tetherto/wdk-wallet'

/** The details of a failed 1Click request. */
export type OneClickErrorDetails = {
  /** The HTTP method of the failed request. */
  method: string
  /** The API path of the failed request, without host and query string. */
  path: string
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
  method: string
  /** The API path of the failed request, without host and query string. */
  path: string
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
  method: string
  /** The API path of the rejected request, without host and query string. */
  path: string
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
  /** The rejection of 1Click or of the quote provider. */
  cause?: unknown
}

/** The options of a {@link WaitAbortedError}. */
export type WaitAbortedErrorOptions = {
  /** The reason of the abort signal. */
  cause?: unknown
}

/**
 * An error that represents a failed call to the 1Click API: the API could not be reached, timed
 * out, answered with an unexpected HTTP status, or returned a malformed body.
 */
export class OneClickApiError extends ProviderError {
  /**
   * Creates a new 1Click API error.
   *
   * @param message - The error's message.
   * @param options - The error's reason, request details and cause.
   */
  constructor (message: string, options: OneClickApiErrorOptions)
  /** The HTTP method of the failed request. */
  method: string
  /** The API path of the failed request, without host and query string. */
  path: string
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
   * @param message - The error's message.
   * @param options - The error's request details and cause.
   */
  constructor (message: string, options: OneClickRequestErrorOptions)
  /** The HTTP method of the rejected request. */
  method: string
  /** The API path of the rejected request, without host and query string. */
  path: string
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
   * @param message - The error's message.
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
   * @param message - The error's message.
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
   * @param message - The error's message.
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
}

/** The reasons of a {@link ConfidentialSwapError}. */
export type ConfidentialSwapErrorReason = (typeof ConfidentialSwapErrorReason)[keyof typeof ConfidentialSwapErrorReason]

/**
 * An error that represents a confidential quote 1Click refused: the quote needs a partner key,
 * or 1Click does not support confidentiality for the swap type.
 */
export class ConfidentialSwapError extends ProviderError {
  /**
   * Creates a new confidential swap error.
   *
   * @param message - The error's message.
   * @param options - The error's reason and cause.
   */
  constructor (message: string, options: ConfidentialSwapErrorOptions)
  /** The HTTP method of the rejected request, if known. */
  method: string | undefined
  /** The API path of the rejected request, without host and query string, if known. */
  path: string | undefined
  /** The HTTP status code of the rejection, if known. */
  status: number | undefined
  /** The 1Click correlation id of the rejection, if known. */
  correlationId: string | undefined
  /** The response body of the rejection, truncated to 500 characters, if known. */
  body: string | undefined
  /** The 'message' field of the 1Click error response, if known. */
  apiMessage: string | undefined
}

/**
 * An error that represents a wait for a swidge to complete that the caller aborted with the
 * abort signal of the wait.
 */
export class WaitAbortedError extends WdkError {
  /**
   * Creates a new wait aborted error.
   *
   * @param message - The error's message.
   * @param options - The error's cause: the reason of the abort signal (default: none).
   */
  constructor (message: string, options?: WaitAbortedErrorOptions)
}
