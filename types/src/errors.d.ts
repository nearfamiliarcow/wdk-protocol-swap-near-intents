/**
 * Copies the 1Click request details (status, correlation id, body) from one error onto another.
 *
 * @template {Error} E
 * @param {E} target - The error to enrich.
 * @param {unknown} source - The original error.
 * @returns {E} The enriched error.
 */
export function copyApiDetails<E extends Error>(target: E, source: unknown): E;
/**
 * Truncates a response body for inclusion in an error.
 *
 * @param {string} body - The body.
 * @returns {string} The truncated body.
 */
export function truncateBody(body: string): string;
/**
 * Tells whether an error must cross this module untouched (A9, A10): policy violations from
 * `@tetherto/wdk-policies` and disposal errors from the wallet. Matched by name, so that a
 * second copy of either package does not break the check.
 *
 * @param {unknown} error - The error.
 * @returns {boolean} True if the error must be rethrown as-is.
 */
export function isPassThroughError(error: unknown): boolean;
/**
 * Tells whether an error is a WDK error (a sub-class of `WdkError`). Matched by the class
 * name along the prototype chain, so that errors from a second copy of `@tetherto/wdk-wallet`
 * (e.g. bundled by a wallet package) count too.
 *
 * @param {unknown} error - The error.
 * @returns {boolean} True if the error is a WDK error.
 */
export function isWdkError(error: unknown): boolean;
/**
 * Tells whether a wallet error says the account cannot pay, and which balance is short. Looks
 * at WDK error reasons (`TransferError`, `TransactionError`), the ethers `INSUFFICIENT_FUNDS`
 * code, and the usual node and wallet messages ("insufficient funds", "insufficient token
 * balance", "transfer amount exceeds balance"). A bare revert without data ("missing revert
 * data") is not counted: it does not say why the simulation failed.
 *
 * @param {unknown} error - The error.
 * @param {boolean} native - True if the source token is the native token.
 * @returns {'INSUFFICIENT_BALANCE' | 'INSUFFICIENT_TOKEN_BALANCE' | undefined} The swidge error reason, or undefined if the error is not clearly a balance error.
 */
export function balanceErrorReason(error: unknown, native: boolean): "INSUFFICIENT_BALANCE" | "INSUFFICIENT_TOKEN_BALANCE" | undefined;
/** Maximum number of characters of a response body kept on an error. */
export const MAX_ERROR_BODY_LENGTH: 500;
/**
 * Thrown when the 1Click API cannot be reached, times out, answers with an unexpected HTTP
 * status, or returns a malformed body. Carries the HTTP status, the 1Click correlation id and
 * a truncated response body. Never carries the API key.
 */
export class OneClickApiError extends ProviderError {
    /**
     * Creates a new 1Click api error.
     *
     * @param {string} message - The error's message.
     * @param {OneClickErrorDetails & { reason: string, cause?: unknown }} options - The error's details.
     */
    constructor(message: string, options: OneClickErrorDetails & {
        reason: string;
        cause?: unknown;
    });
    /** @type {string} */
    method: string;
    /** @type {string} */
    path: string;
    /** @type {number | undefined} */
    status: number | undefined;
    /** @type {string | undefined} */
    correlationId: string | undefined;
    /** @type {string | undefined} */
    body: string | undefined;
    /** @type {string | undefined} */
    apiMessage: string | undefined;
}
/**
 * Thrown when the 1Click API rejects a request as invalid (HTTP 400 or 422), for example an
 * unsupported pair, an amount that is too low or a recipient in the wrong format. Carries the
 * HTTP status, the 1Click correlation id and a truncated response body.
 */
export class OneClickRequestError extends ValueError {
    /**
     * Creates a new 1Click request error.
     *
     * @param {string} message - The error's message.
     * @param {OneClickErrorDetails & { cause?: unknown }} options - The error's details.
     */
    constructor(message: string, options: OneClickErrorDetails & {
        cause?: unknown;
    });
    /** @type {string} */
    method: string;
    /** @type {string} */
    path: string;
    /** @type {number | undefined} */
    status: number | undefined;
    /** @type {string | undefined} */
    correlationId: string | undefined;
    /** @type {string | undefined} */
    body: string | undefined;
    /** @type {string | undefined} */
    apiMessage: string | undefined;
}
/**
 * Reasons of {@link QuoteVerificationError}.
 */
export type QuoteVerificationErrorReason = string;
export namespace QuoteVerificationErrorReason {
    let INVALID_RESPONSE: string;
    let INVALID_SIGNATURE: string;
    let QUOTE_MISMATCH: string;
    let INVALID_DEPOSIT_ADDRESS: string;
}
/**
 * Thrown when a quote fails the on-device checks before any deposit (S1, S2): bad signature,
 * echoed request or amounts that differ from the request, or an invalid deposit address.
 * Nothing was sent. Carries the 1Click correlation id when the quote has one.
 */
export class QuoteVerificationError extends ProviderError {
    /**
     * @param {string} message - The error's message.
     * @param {{ reason: string, correlationId?: string, cause?: unknown }} options - The error's details.
     */
    constructor(message: string, options: {
        reason: string;
        correlationId?: string;
        cause?: unknown;
    });
    /** @type {string | undefined} */
    correlationId: string | undefined;
}
/**
 * Thrown when a quote is past its deadline or older than the 'maxQuoteAgeMs' limit (M5).
 * Nothing was sent; request a new quote. Reason 'QUOTE_EXPIRED' or 'QUOTE_STALE'.
 */
export class QuoteExpiredError extends ProviderError {
    /**
     * @param {string} message - The error's message.
     * @param {{ reason: 'QUOTE_EXPIRED' | 'QUOTE_STALE', correlationId?: string }} options - The error's details.
     */
    constructor(message: string, options: {
        reason: "QUOTE_EXPIRED" | "QUOTE_STALE";
        correlationId?: string;
    });
    /** @type {string | undefined} */
    correlationId: string | undefined;
}
/**
 * Thrown when a quote's deposit address was already used for a deposit in this process, by
 * any protocol instance (M6: one quote, one send). Nothing was sent.
 */
export class QuoteAlreadyUsedError extends ProviderError {
    /**
     * @param {string} message - The error's message.
     * @param {{ correlationId?: string }} [options] - The error's details.
     */
    constructor(message: string, options?: {
        correlationId?: string;
    });
    /** @type {string | undefined} */
    correlationId: string | undefined;
}
/**
 * Reasons of {@link ConfidentialSwapError}.
 */
export type ConfidentialSwapErrorReason = string;
export namespace ConfidentialSwapErrorReason {
    let AUTHENTICATION_REQUIRED: string;
    let FLEX_INPUT_UNSUPPORTED: string;
}
/**
 * Thrown when 1Click refuses a confidential quote (D8): confidential swaps need a partner API
 * key (or a proxy / quoteProvider that adds one), or 1Click rejected confidentiality for the
 * requested swap type. The module never downgrades a confidential request to public on its
 * own; turn confidentiality off explicitly ('confidential: false') to swap publicly. Nothing
 * was sent. Carries the HTTP status, correlation id and 1Click message of the rejection.
 */
export class ConfidentialSwapError extends ProviderError {
    /**
     * @param {string} message - The error's message.
     * @param {{ reason: string, cause?: unknown }} options - The error's details.
     */
    constructor(message: string, options: {
        reason: string;
        cause?: unknown;
    });
    /** @type {string | undefined} */
    method: string | undefined;
    /** @type {string | undefined} */
    path: string | undefined;
    /** @type {number | undefined} */
    status: number | undefined;
    /** @type {string | undefined} */
    correlationId: string | undefined;
    /** @type {string | undefined} */
    body: string | undefined;
    /** @type {string | undefined} */
    apiMessage: string | undefined;
}
export type OneClickErrorDetails = {
    /**
     * - The HTTP method of the failed request.
     */
    method: string;
    /**
     * - The API path of the failed request (no query string, no host).
     */
    path: string;
    /**
     * - The HTTP status code, if a response was received.
     */
    status?: number;
    /**
     * - The 1Click correlation id, if the response had one.
     */
    correlationId?: string;
    /**
     * - The response body, truncated to 500 characters.
     */
    body?: string;
    /**
     * - The 'message' field of the 1Click error response, if any.
     */
    apiMessage?: string;
};
import { ProviderError } from '@tetherto/wdk-wallet/protocols';
import { ValueError } from '@tetherto/wdk-wallet/protocols';
