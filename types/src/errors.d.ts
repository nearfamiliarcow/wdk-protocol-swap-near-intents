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
