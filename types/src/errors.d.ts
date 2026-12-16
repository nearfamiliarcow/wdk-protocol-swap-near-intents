/**
 * Copies the 1Click request details (status, correlation id, body) from one error onto another.
 *
 * @internal
 * @template {Error} E
 * @param {E} target - The error to enrich.
 * @param {unknown} source - The original error.
 * @returns {E} The enriched error.
 */
export function copyApiDetails<E extends Error>(target: E, source: unknown): E;
/**
 * Truncates a response body for inclusion in an error.
 *
 * @internal
 * @param {string} body - The response body to truncate.
 * @returns {string} The body cut to MAX_ERROR_BODY_LENGTH characters, with a '…[truncated]' marker when it was longer.
 */
export function truncateBody(body: string): string;
/**
 * Returns the class names of an error: its 'name' and the constructor names along its prototype
 * chain. Classes are matched by name, so that errors from a second copy of
 * `@tetherto/wdk-wallet` (or of `@tetherto/wdk-policies`) are recognised too.
 *
 * @internal
 * @param {unknown} error - The error.
 * @returns {Set<string>} The class names, empty for a value that is not an object.
 */
export function errorClassNames(error: unknown): Set<string>;
/**
 * Tells whether an error is a WDK error (a sub-class of `WdkError`).
 *
 * @internal
 * @param {unknown} error - The error to check.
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
 * @internal
 * @param {unknown} error - The wallet error to inspect.
 * @param {boolean} native - True if the source token is the native token.
 * @returns {'INSUFFICIENT_BALANCE' | 'INSUFFICIENT_TOKEN_BALANCE' | undefined} The swidge error reason, or undefined if the error is not clearly a balance error.
 */
export function balanceErrorReason(error: unknown, native: boolean): "INSUFFICIENT_BALANCE" | "INSUFFICIENT_TOKEN_BALANCE" | undefined;
/**
 * Maximum number of characters of a response body kept on an error.
 *
 * @internal
 */
export const MAX_ERROR_BODY_LENGTH: 500;
/**
 * An error that represents a failed call to the 1Click API: the API could not be reached, timed
 * out, answered with an unexpected HTTP status, or returned a malformed body. Carries the HTTP
 * status, the 1Click correlation id and a truncated response body. Never carries the API key.
 */
export class OneClickApiError extends ProviderError {
    /**
     * Creates a new 1Click API error.
     *
     * @param {string} message - The error's message.
     * @param {OneClickErrorDetails & { reason: string, cause?: unknown }} options - The error's details.
     */
    constructor(message: string, options: OneClickErrorDetails & {
        reason: string;
        cause?: unknown;
    });
    /**
     * The HTTP method of the failed request.
     *
     * @type {string}
     */
    method: string;
    /**
     * The API path of the failed request (no query string, no host).
     *
     * @type {string}
     */
    path: string;
    /**
     * The HTTP status code, if a response was received.
     *
     * @type {number | undefined}
     */
    status: number | undefined;
    /**
     * The 1Click correlation id, if the response had one.
     *
     * @type {string | undefined}
     */
    correlationId: string | undefined;
    /**
     * The response body, truncated to 500 characters.
     *
     * @type {string | undefined}
     */
    body: string | undefined;
    /**
     * The 'message' field of the 1Click error response, if any.
     *
     * @type {string | undefined}
     */
    apiMessage: string | undefined;
}
/**
 * An error that represents a request the 1Click API rejected as invalid (HTTP 400 or 422), for
 * example an unsupported pair, an amount that is too low or a recipient in the wrong format.
 * Carries the HTTP status, the 1Click correlation id and a truncated response body.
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
    /**
     * The HTTP method of the failed request.
     *
     * @type {string}
     */
    method: string;
    /**
     * The API path of the failed request (no query string, no host).
     *
     * @type {string}
     */
    path: string;
    /**
     * The HTTP status code, if a response was received.
     *
     * @type {number | undefined}
     */
    status: number | undefined;
    /**
     * The 1Click correlation id, if the response had one.
     *
     * @type {string | undefined}
     */
    correlationId: string | undefined;
    /**
     * The response body, truncated to 500 characters.
     *
     * @type {string | undefined}
     */
    body: string | undefined;
    /**
     * The 'message' field of the 1Click error response, if any.
     *
     * @type {string | undefined}
     */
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
 * An error that represents a quote that failed the on-device checks done before any deposit:
 * bad signature, echoed request or amounts that differ from the request, or an invalid deposit
 * address. Nothing was sent. Carries the 1Click correlation id when the quote has one.
 */
export class QuoteVerificationError extends ProviderError {
    /**
     * Creates a new quote verification error.
     *
     * @param {string} message - The error's message.
     * @param {{ reason: string, correlationId?: string, cause?: unknown }} options - The error's details.
     */
    constructor(message: string, options: {
        reason: string;
        correlationId?: string;
        cause?: unknown;
    });
    /**
     * The 1Click correlation id of the quote, if it had one.
     *
     * @type {string | undefined}
     */
    correlationId: string | undefined;
}
/**
 * An error that represents a quote that is past its deadline (reason 'QUOTE_EXPIRED') or older
 * than the 'maxQuoteAgeMs' limit (reason 'QUOTE_STALE'). Nothing was sent; request a new quote.
 */
export class QuoteExpiredError extends ProviderError {
    /**
     * Creates a new quote expired error.
     *
     * @param {string} message - The error's message.
     * @param {{ reason: 'QUOTE_EXPIRED' | 'QUOTE_STALE', correlationId?: string }} options - The error's details.
     */
    constructor(message: string, options: {
        reason: "QUOTE_EXPIRED" | "QUOTE_STALE";
        correlationId?: string;
    });
    /**
     * The 1Click correlation id of the quote, if it had one.
     *
     * @type {string | undefined}
     */
    correlationId: string | undefined;
}
/**
 * An error that represents a quote whose deposit address was already used for a deposit in this
 * process, by any protocol instance: each quote allows one send. Nothing was sent.
 */
export class QuoteAlreadyUsedError extends ProviderError {
    /**
     * Creates a new quote already used error.
     *
     * @param {string} message - The error's message.
     * @param {{ correlationId?: string }} [options] - The error's details.
     */
    constructor(message: string, options?: {
        correlationId?: string;
    });
    /**
     * The 1Click correlation id of the quote, if it had one.
     *
     * @type {string | undefined}
     */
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
 * An error that represents a confidential quote refused by 1Click: confidential swaps need a
 * partner API key (or a proxy / quoteProvider that adds one), or 1Click rejected confidentiality
 * for the requested swap type. The module never downgrades a confidential request to public on
 * its own; set 'confidential: false' to swap publicly. Nothing was sent. Carries the HTTP status,
 * correlation id and 1Click message of the rejection.
 */
export class ConfidentialSwapError extends ProviderError {
    /**
     * Creates a new confidential swap error.
     *
     * @param {string} message - The error's message.
     * @param {{ reason: string, cause?: unknown }} options - The error's details.
     */
    constructor(message: string, options: {
        reason: string;
        cause?: unknown;
    });
    /**
     * The HTTP method of the rejected request, if known.
     *
     * @type {string | undefined}
     */
    method: string | undefined;
    /**
     * The API path of the rejected request (no query string, no host), if known.
     *
     * @type {string | undefined}
     */
    path: string | undefined;
    /**
     * The HTTP status code of the rejection, if known.
     *
     * @type {number | undefined}
     */
    status: number | undefined;
    /**
     * The 1Click correlation id of the rejection, if known.
     *
     * @type {string | undefined}
     */
    correlationId: string | undefined;
    /**
     * The response body of the rejection, truncated to 500 characters.
     *
     * @type {string | undefined}
     */
    body: string | undefined;
    /**
     * The 'message' field of the 1Click error response, if any.
     *
     * @type {string | undefined}
     */
    apiMessage: string | undefined;
}
/**
 * An error that represents a wait for a swidge to complete that the caller aborted through
 * its abort signal. The signal's reason is the 'cause'.
 */
export class WaitAbortedError extends WdkError {
    /**
     * Creates a new wait aborted error.
     *
     * @param {string} message - The error's message.
     * @param {{ cause?: unknown }} [options] - The error's options: the abort reason as 'cause'.
     */
    constructor(message: string, options?: {
        cause?: unknown;
    });
}
/**
 * The details of a failed 1Click request.
 */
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
import { WdkError } from '@tetherto/wdk-wallet/protocols';
