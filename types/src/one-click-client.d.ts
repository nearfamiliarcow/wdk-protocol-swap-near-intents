/**
 * Creates an abort signal that fires after the given time. Uses `AbortSignal.timeout` when
 * the runtime has it, and falls back to an `AbortController` with `setTimeout` otherwise
 * (S5: older runtimes and some Bare builds lack `AbortSignal.timeout`).
 *
 * @param {number} ms - The timeout, in milliseconds.
 * @returns {{ signal: AbortSignal, clear: () => void }} The signal, and a function to release its timer.
 */
export function createTimeoutSignal(ms: number): {
    signal: AbortSignal;
    clear: () => void;
};
/** @typedef {typeof globalThis.fetch} FetchFunction */
/**
 * @typedef {Object} OneClickClientConfig
 * @property {string} [baseUrl] - The 1Click API base URL (default: 'https://1click.chaindefuser.com').
 * @property {string} [apiKey] - 1Click partner key (JWT), sent as X-API-Key. Expected for production; without it quotes are keyless, public only, and carry the keyless fee.
 * @property {FetchFunction} [fetch] - A custom fetch implementation (default: the global fetch).
 * @property {number} [timeoutMs] - The timeout of every request, in milliseconds (default: 15000).
 * @property {number} [retries] - The max. number of retries of a failed GET request (default: 2). POST requests are never retried.
 * @property {number} [retryDelayMs] - The base delay of the exponential retry backoff, in milliseconds (default: 300).
 */
/**
 * @typedef {Object} OneClickToken
 * @property {string} assetId - The 1Click asset id.
 * @property {number} decimals - The token decimals.
 * @property {string} blockchain - The 1Click chain id.
 * @property {string} symbol - The token symbol.
 * @property {number} [price] - The token price in USD.
 * @property {string} [priceUpdatedAt] - When the price was last updated.
 * @property {string | null} [contractAddress] - The token contract address; absent for native tokens.
 * @property {string} [coingeckoId] - The CoinGecko id.
 */
export const DEFAULT_BASE_URL: "https://1click.chaindefuser.com";
export const DEFAULT_TIMEOUT_MS: 15000;
export const DEFAULT_RETRIES: 2;
export const DEFAULT_RETRY_DELAY_MS: 300;
/**
 * Internal fetch-based client for the NEAR Intents 1Click API. Handles the base url, the
 * 'X-API-Key' header, timeouts, bounded GET retries and typed errors. No business logic.
 *
 * The API key is held in a private field: it never appears in the object's enumerable
 * properties, in `JSON.stringify` output, in logs or in error messages.
 */
export default class OneClickClient {
    /**
     * Validates and normalises a base url.
     *
     * @param {unknown} baseUrl - The base url.
     * @returns {string} The base url without trailing slashes.
     * @throws {ValueError} If the base url is not a valid http(s) url.
     */
    static normalizeBaseUrl(baseUrl: unknown): string;
    /**
     * Creates a new 1Click client.
     *
     * @param {OneClickClientConfig} [config] - The client configuration.
     * @throws {ValueError} If the configuration is invalid.
     */
    constructor(config?: OneClickClientConfig);
    /**
     * The API base url, without trailing slashes.
     *
     * @type {string}
     */
    baseUrl: string;
    /**
     * The timeout of every request, in milliseconds.
     *
     * @type {number}
     */
    timeoutMs: number;
    /**
     * The max. number of retries of a failed GET request.
     *
     * @type {number}
     */
    retries: number;
    /**
     * The base delay of the exponential retry backoff, in milliseconds.
     *
     * @type {number}
     */
    retryDelayMs: number;
    /**
     * True if an API key is configured.
     *
     * @type {boolean}
     */
    get hasApiKey(): boolean;
    /**
     * Fetches the list of supported tokens (GET /v0/tokens).
     *
     * @returns {Promise<OneClickToken[]>} The tokens.
     * @throws {OneClickApiError} If the request fails or the response is malformed.
     */
    getTokens(): Promise<OneClickToken[]>;
    /**
     * Requests a quote (POST /v0/quote). Never retried: a live quote creates a deposit address.
     *
     * @param {Object} request - The quote request body.
     * @returns {Promise<any>} The quote response.
     * @throws {OneClickRequestError} If 1Click rejects the request as invalid.
     * @throws {OneClickApiError} If the request fails or the response is malformed.
     */
    getQuote(request: any): Promise<any>;
    /**
     * Gets the execution status of a swap (GET /v0/status).
     *
     * @param {string} depositAddress - The deposit address.
     * @param {string} [depositMemo] - The deposit memo, if the quote had one.
     * @returns {Promise<any>} The status response.
     * @throws {OneClickApiError} If the request fails (status 404 if the deposit address is unknown).
     */
    getExecutionStatus(depositAddress: string, depositMemo?: string): Promise<any>;
    /**
     * Notifies 1Click of a deposit transaction (POST /v0/deposit/submit). Never retried.
     *
     * @param {{ txHash: string, depositAddress: string, memo?: string, nearSenderAccount?: string }} request - The request body.
     * @returns {Promise<any>} The response.
     * @throws {OneClickRequestError} If 1Click rejects the request as invalid.
     * @throws {OneClickApiError} If the request fails.
     */
    submitDepositTx(request: {
        txHash: string;
        depositAddress: string;
        memo?: string;
        nearSenderAccount?: string;
    }): Promise<any>;
    /**
     * Performs a request with timeout and, for GET only, bounded retries with backoff.
     *
     * @protected
     * @param {'GET' | 'POST'} method - The HTTP method.
     * @param {string} path - The API path.
     * @param {{ body?: unknown, query?: string, timeoutMs?: number }} [options] - The request options.
     * @returns {Promise<any>} The parsed JSON body.
     */
    protected _request(method: "GET" | "POST", path: string, options?: {
        body?: unknown;
        query?: string;
        timeoutMs?: number;
    }): Promise<any>;
    /**
     * Performs a single request attempt.
     *
     * @private
     * @param {string} method - The HTTP method.
     * @param {string} path - The API path.
     * @param {{ body?: unknown, query?: string, timeoutMs?: number }} options - The request options.
     * @returns {Promise<any>} The parsed JSON body.
     */
    private _attempt;
    /**
     * Builds the error for a non-2xx response.
     *
     * @private
     * @param {string} method - The HTTP method.
     * @param {string} path - The API path.
     * @param {number} status - The HTTP status.
     * @param {string} text - The (scrubbed) response body.
     * @param {string | null | undefined} retryAfter - The Retry-After header.
     * @returns {OneClickApiError | OneClickRequestError} The error.
     */
    private _httpError;
    /**
     * @private
     * @param {string} method - The HTTP method.
     * @param {string} path - The API path.
     * @param {string} problem - What is wrong with the response.
     * @param {number} [status] - The HTTP status.
     * @param {string} [text] - The response body.
     * @param {unknown} [cause] - The cause.
     * @returns {OneClickApiError} The error.
     */
    private _invalidResponse;
    /**
     * Removes the API key from a string, in case a proxy or the API echoes it.
     *
     * @private
     * @param {string} text - The text.
     * @returns {string} The scrubbed text.
     */
    private _scrub;
    /**
     * Keeps the cause of a transport error, unless its message contains the API key.
     *
     * @private
     * @param {unknown} cause - The cause.
     * @returns {unknown} The cause, or a scrubbed copy.
     */
    private _scrubCause;
    #private;
}
export type FetchFunction = typeof globalThis.fetch;
export type OneClickClientConfig = {
    /**
     * - The 1Click API base URL (default: 'https://1click.chaindefuser.com').
     */
    baseUrl?: string;
    /**
     * - 1Click partner key (JWT), sent as X-API-Key. Expected for production; without it quotes are keyless, public only, and carry the keyless fee.
     */
    apiKey?: string;
    /**
     * - A custom fetch implementation (default: the global fetch).
     */
    fetch?: FetchFunction;
    /**
     * - The timeout of every request, in milliseconds (default: 15000).
     */
    timeoutMs?: number;
    /**
     * - The max. number of retries of a failed GET request (default: 2). POST requests are never retried.
     */
    retries?: number;
    /**
     * - The base delay of the exponential retry backoff, in milliseconds (default: 300).
     */
    retryDelayMs?: number;
};
export type OneClickToken = {
    /**
     * - The 1Click asset id.
     */
    assetId: string;
    /**
     * - The token decimals.
     */
    decimals: number;
    /**
     * - The 1Click chain id.
     */
    blockchain: string;
    /**
     * - The token symbol.
     */
    symbol: string;
    /**
     * - The token price in USD.
     */
    price?: number;
    /**
     * - When the price was last updated.
     */
    priceUpdatedAt?: string;
    /**
     * - The token contract address; absent for native tokens.
     */
    contractAddress?: string | null;
    /**
     * - The CoinGecko id.
     */
    coingeckoId?: string;
};
