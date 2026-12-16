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

import { InvalidTokenError, NoSuchElementError, ValueError } from '@tetherto/wdk-wallet/protocols'

import { isValidAssetId, looksLikeAssetId, normalizeAddress } from './addresses.js'

/** @typedef {import('./one-click-client.js').default} OneClickClient */
/** @typedef {import('./one-click-client.js').OneClickToken} OneClickToken */
/** @typedef {import('./one-click-client.js').FetchFunction} FetchFunction */
/** @typedef {import('./errors.js').OneClickApiError} OneClickApiError */

/**
 * The key the token list cache is kept under: the custom fetch function in use, or a shared
 * empty object for the global fetch.
 *
 * @internal
 * @typedef {FetchFunction | Record<string, never>} CacheScope
 */

/**
 * The default time to live of the cached token list, in milliseconds (10 minutes).
 *
 * @internal
 */
export const DEFAULT_TOKEN_CACHE_TTL_MS = 10 * 60 * 1000

/**
 * The token reference for a chain's native token.
 *
 * @internal
 */
export const NATIVE = 'native'

/** The rank penalty of a '(DEPRECATED)' or '(OMNI)' variant of a token. */
const VARIANT_RANK_PENALTY = 2

/** The rank penalty of a token that is not a nep141 asset. */
const NON_NEP141_RANK_PENALTY = 1

/**
 * Tells whether a token is its chain's native token, i.e. has no contract address.
 *
 * @internal
 * @param {OneClickToken} token - The 1Click token to check.
 * @returns {boolean} True if the token's contract address is absent, null or empty.
 */
export function isNativeToken (token) {
  return token.contractAddress === undefined || token.contractAddress === null || token.contractAddress === ''
}

/**
 * Returns the contract address of a token that is not its chain's native token.
 *
 * @internal
 * @param {OneClickToken} token - A 1Click token with a contract address (see {@link isNativeToken}).
 * @returns {string} The token's contract address.
 */
export function contractAddressOf (token) {
  return /** @type {string} */ (token.contractAddress)
}

/**
 * Tells whether a token list entry has the fields the module relies on.
 *
 * @param {unknown} token - A token list entry, as 1Click returns it.
 * @returns {token is OneClickToken} True if the entry has a non-empty asset id and chain, a symbol and non-negative integer decimals.
 */
function isValidToken (token) {
  const t = /** @type {Partial<OneClickToken> | undefined} */ (token)
  return typeof t?.assetId === 'string' && t.assetId !== '' &&
    typeof t.blockchain === 'string' && t.blockchain !== '' &&
    typeof t.symbol === 'string' &&
    Number.isInteger(t.decimals) && t.decimals >= 0
}

/**
 * Ranks native token candidates: active entries before '(DEPRECATED)'/'(OMNI)' variants,
 * then nep141 assets, then list order.
 *
 * @param {OneClickToken} token - The candidate token.
 * @returns {number} The rank, from 0 to 3 (lower is preferred).
 */
function nativeRank (token) {
  return (token.symbol.includes('(') ? VARIANT_RANK_PENALTY : 0) + (token.assetId.startsWith('nep141:') ? 0 : NON_NEP141_RANK_PENALTY)
}

/**
 * An immutable snapshot of the 1Click token list with lookup indexes.
 *
 * @internal
 */
export class TokenSnapshot {
  /**
   * Creates a snapshot of a token list. Entries without the required fields are dropped.
   *
   * @param {OneClickToken[]} tokens - The token list, as 1Click returns it.
   * @param {number} fetchedAt - When the list was fetched (ms since epoch).
   */
  constructor (tokens, fetchedAt) {
    /**
     * The valid tokens of the list, in list order.
     *
     * @type {OneClickToken[]}
     */
    this.tokens = tokens.filter(isValidToken)

    /**
     * When the list was fetched (ms since epoch).
     *
     * @type {number}
     */
    this.fetchedAt = fetchedAt

    /**
     * The tokens by 1Click asset id; the first entry wins on duplicates.
     *
     * @type {Map<string, OneClickToken>}
     */
    this.byAssetId = new Map()

    /**
     * The non-native tokens by '<chain>:<normalised contract address>'; the best-ranked entry wins on duplicates.
     *
     * @type {Map<string, OneClickToken>}
     */
    this.byAddress = new Map()

    /**
     * The native token of each 1Click chain id; the best-ranked entry wins on duplicates.
     *
     * @type {Map<string, OneClickToken>}
     */
    this.nativeByChain = new Map()

    /**
     * The 1Click ids of the chains with at least one token, in list order.
     *
     * @type {string[]}
     */
    this.chains = []

    for (const token of this.tokens) {
      if (!this.byAssetId.has(token.assetId)) this.byAssetId.set(token.assetId, token)

      if (!this.chains.includes(token.blockchain)) this.chains.push(token.blockchain)

      if (isNativeToken(token)) {
        const current = this.nativeByChain.get(token.blockchain)
        if (current === undefined || nativeRank(token) < nativeRank(current)) {
          this.nativeByChain.set(token.blockchain, token)
        }
      } else {
        const key = `${token.blockchain}:${normalizeAddress(contractAddressOf(token))}`
        const current = this.byAddress.get(key)
        if (current === undefined || nativeRank(token) < nativeRank(current)) {
          this.byAddress.set(key, token)
        }
      }
    }
  }

  /**
   * True if the token list has at least one token on the chain.
   *
   * @param {string} chain - The 1Click chain id.
   * @returns {boolean} True if the chain has at least one token in the list.
   */
  hasChain (chain) {
    return this.chains.includes(chain)
  }

  /**
   * Resolves a token reference on a chain: 'native', a contract address (0x addresses are
   * matched case-insensitively, others exactly) or a 1Click asset id.
   *
   * @param {string} chain - The 1Click chain id.
   * @param {string} token - The token reference: 'native', a contract address or a 1Click asset id.
   * @returns {OneClickToken} The token the reference resolves to on the chain.
   * @throws {ValueError} If the token reference is empty.
   * @throws {ValueError} If the token reference is a malformed 1Click asset id.
   * @throws {InvalidTokenError} If the chain has no native token and the reference is 'native'.
   * @throws {InvalidTokenError} If the reference is a 1Click asset id on another chain.
   * @throws {InvalidTokenError} If the token is not listed on the chain.
   */
  resolve (chain, token) {
    if (token.trim() === '') {
      throw new ValueError('A token must not be empty (contract address, \'native\' or 1Click asset id).')
    }

    const ref = token.trim()

    if (ref.toLowerCase() === NATIVE) {
      const native = this.nativeByChain.get(chain)
      if (!native) throw new InvalidTokenError(`1Click lists no native token on chain '${chain}'.`, {})
      return native
    }

    // A raw asset id must be well-formed before it is looked up.
    if (looksLikeAssetId(ref) && !isValidAssetId(ref)) {
      throw new ValueError(`The 1Click asset id '${ref}' is not well-formed (expected 'nep141:...', 'nep245:...' or 'nep171:...').`)
    }

    const byAsset = this.byAssetId.get(ref)
    if (byAsset) {
      if (byAsset.blockchain !== chain) {
        throw new InvalidTokenError(`The 1Click asset '${ref}' is on chain '${byAsset.blockchain}', not '${chain}'.`, {})
      }
      return byAsset
    }

    const byAddress = this.byAddress.get(`${chain}:${normalizeAddress(ref)}`)
    if (byAddress) return byAddress

    throw new InvalidTokenError(`The token '${ref}' is not supported by 1Click on chain '${chain}'.`, {})
  }

  /**
   * Finds the same asset on another chain (e.g. USDC on Base -> USDC on Arbitrum), matched by
   * CoinGecko id when the token has one, else by exact symbol. '(DEPRECATED)'/'(OMNI)'
   * variants are ignored.
   *
   * @param {OneClickToken} token - The token to find on the other chain.
   * @param {string} chain - The 1Click chain id to look on.
   * @returns {OneClickToken} The only equivalent token on the chain.
   * @throws {NoSuchElementError} If there is not exactly one match.
   */
  findEquivalent (token, chain) {
    const candidates = this.tokens.filter(t => t.blockchain === chain && !t.symbol.includes('(') &&
      (token.coingeckoId ? t.coingeckoId === token.coingeckoId : t.symbol === token.symbol))

    if (candidates.length !== 1) {
      throw new NoSuchElementError(`1Click lists no single equivalent of '${token.assetId}' on chain '${chain}'.`)
    }
    return candidates[0]
  }

  /**
   * Finds a token by 1Click asset id.
   *
   * @param {string} assetId - The 1Click asset id to look up.
   * @returns {OneClickToken} The token with the asset id.
   * @throws {NoSuchElementError} If the asset id is not listed.
   */
  findByAssetId (assetId) {
    const token = this.byAssetId.get(assetId)
    if (token === undefined) throw new NoSuchElementError(`1Click lists no asset '${assetId}'.`)
    return token
  }

  /**
   * Finds the native token of a chain.
   *
   * @param {string} chain - The 1Click chain id whose native token is looked up.
   * @returns {OneClickToken} The chain's native token.
   * @throws {NoSuchElementError} If the list has no native token on the chain.
   */
  findNative (chain) {
    const token = this.nativeByChain.get(chain)
    if (token === undefined) throw new NoSuchElementError(`1Click lists no native token on chain '${chain}'.`)
    return token
  }
}

/**
 * A token list cache entry of one base url.
 *
 * @internal
 * @typedef {Object} CacheEntry
 * @property {TokenSnapshot} [snapshot] - The last fetched snapshot.
 * @property {Promise<TokenSnapshot>} [pending] - The in-flight fetch of the token list, if any.
 */

/**
 * The token list cache, by cache scope (the fetch function in use), then by base url. It holds
 * token data only, never a client or an API key.
 *
 * @type {WeakMap<CacheScope, Map<string, CacheEntry>>}
 */
const CACHE = new WeakMap()

/**
 * Returns the token list snapshot, fetching it when absent or older than the time to live.
 * The snapshot is shared by every caller with the same cache scope and base url. Concurrent
 * callers share one request. A failed fetch is not cached.
 *
 * @internal
 * @param {Object} params - The client and cache settings.
 * @param {OneClickClient} params.client - The client to fetch the token list with.
 * @param {CacheScope} params.cacheScope - The cache scope: the fetch function in use.
 * @param {number} [params.ttlMs] - The time to live of the cached snapshot, in milliseconds (default: 600,000).
 * @param {() => number} [params.now] - The clock, in ms since epoch (default: Date.now).
 * @returns {Promise<TokenSnapshot>} The cached or freshly fetched snapshot.
 * @throws {OneClickApiError} If the token list request fails with an error.
 */
export async function getTokenSnapshot ({ client, cacheScope, ttlMs = DEFAULT_TOKEN_CACHE_TTL_MS, now = Date.now }) {
  let scope = CACHE.get(cacheScope)
  if (!scope) {
    scope = new Map()
    CACHE.set(cacheScope, scope)
  }

  let entry = scope.get(client.baseUrl)
  if (!entry) {
    entry = {}
    scope.set(client.baseUrl, entry)
  }

  if (entry.snapshot && now() - entry.snapshot.fetchedAt < ttlMs) {
    return entry.snapshot
  }

  if (!entry.pending) {
    const current = entry
    current.pending = client.getTokens()
      .then(tokens => {
        current.snapshot = new TokenSnapshot(tokens, now())
        return current.snapshot
      })
      .finally(() => {
        current.pending = undefined
      })
  }

  return entry.pending
}
