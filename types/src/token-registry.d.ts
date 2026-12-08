/**
 * Normalises a token address for lookups (S7): 0x-prefixed (hex) addresses are lowercased,
 * every other format (base58, TON, NEAR account ids) is case-sensitive and kept as-is.
 *
 * @param {string} address - The address.
 * @returns {string} The normalised address.
 */
export function normalizeAddress(address: string): string;
/**
 * @param {OneClickToken} token - The token.
 * @returns {boolean} True if the token is its chain's native token.
 */
export function isNativeToken(token: OneClickToken): boolean;
/**
 * Returns the token list snapshot, fetching it when absent or older than the ttl (S7).
 * Concurrent callers share one request. A failed fetch is not cached.
 *
 * @param {Object} params - The parameters.
 * @param {OneClickClient} params.client - The client to fetch with.
 * @param {object} params.cacheScope - The cache scope (the fetch function in use).
 * @param {number} [params.ttlMs] - The time to live of the cache.
 * @param {() => number} [params.now] - The clock.
 * @returns {Promise<TokenSnapshot>} The snapshot.
 */
export function getTokenSnapshot({ client, cacheScope, ttlMs, now }: {
    client: OneClickClient;
    cacheScope: object;
    ttlMs?: number;
    now?: () => number;
}): Promise<TokenSnapshot>;
/** @typedef {import('./one-click-client.js').default} OneClickClient */
/** @typedef {import('./one-click-client.js').OneClickToken} OneClickToken */
/** Default time to live of the cached token list: 10 minutes. */
export const DEFAULT_TOKEN_CACHE_TTL_MS: number;
/** The token identifier for a chain's native token. */
export const NATIVE: "native";
/**
 * An immutable snapshot of the 1Click token list with lookup indexes.
 */
export class TokenSnapshot {
    /**
     * @param {OneClickToken[]} tokens - The token list.
     * @param {number} fetchedAt - When the list was fetched (ms since epoch).
     */
    constructor(tokens: OneClickToken[], fetchedAt: number);
    /** @type {OneClickToken[]} */
    tokens: OneClickToken[];
    /** @type {number} */
    fetchedAt: number;
    /** @type {Map<string, OneClickToken>} */
    byAssetId: Map<string, OneClickToken>;
    /** @type {Map<string, OneClickToken>} */
    byAddress: Map<string, OneClickToken>;
    /** @type {Map<string, OneClickToken>} */
    nativeByChain: Map<string, OneClickToken>;
    /** @type {string[]} */
    chains: string[];
    /**
     * True if the token list has at least one token on the chain.
     *
     * @param {string} chain - The 1Click chain id.
     * @returns {boolean} True if the chain is listed.
     */
    hasChain(chain: string): boolean;
    /**
     * Resolves a token reference on a chain: 'native', a contract address (0x addresses are
     * matched case-insensitively, others exactly) or a 1Click asset id.
     *
     * @param {string} chain - The 1Click chain id.
     * @param {string} token - The token reference.
     * @returns {OneClickToken} The token.
     * @throws {ValueError} If the token reference is empty.
     * @throws {InvalidTokenError} If the token is not supported on the chain.
     */
    resolve(chain: string, token: string): OneClickToken;
    /**
     * Finds the same asset on another chain (e.g. USDC on Base -> USDC on Arbitrum), matched by
     * CoinGecko id when the token has one, else by exact symbol. Used for bridges, where the
     * caller names one token for both sides.
     *
     * @param {OneClickToken} token - The token.
     * @param {string} chain - The 1Click chain id to look on.
     * @returns {OneClickToken | undefined} The equivalent token, if exactly one active match exists.
     */
    findEquivalent(token: OneClickToken, chain: string): OneClickToken | undefined;
    /**
     * Finds a token by 1Click asset id.
     *
     * @param {string} assetId - The asset id.
     * @returns {OneClickToken | undefined} The token.
     */
    getByAssetId(assetId: string): OneClickToken | undefined;
    /**
     * Returns the native token of a chain.
     *
     * @param {string} chain - The 1Click chain id.
     * @returns {OneClickToken | undefined} The native token.
     */
    getNative(chain: string): OneClickToken | undefined;
}
export type OneClickClient = import("./one-click-client.js").default;
export type OneClickToken = import("./one-click-client.js").OneClickToken;
export type CacheEntry = {
    /**
     * - The last fetched snapshot.
     */
    snapshot?: TokenSnapshot;
    /**
     * - The in-flight fetch.
     */
    pending?: Promise<TokenSnapshot>;
};
