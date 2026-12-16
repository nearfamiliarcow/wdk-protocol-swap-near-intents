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

import { InvalidTokenError, ValueError } from '@tetherto/wdk-wallet/protocols'

import { isValidAssetId, looksLikeAssetId } from './addresses.js'

/** @typedef {import('./one-click-client.js').default} OneClickClient */
/** @typedef {import('./one-click-client.js').OneClickToken} OneClickToken */

/** Default time to live of the cached token list: 10 minutes. */
export const DEFAULT_TOKEN_CACHE_TTL_MS = 10 * 60 * 1000

/** The token identifier for a chain's native token. */
export const NATIVE = 'native'

/**
 * Normalises a token address for lookups (S7): 0x-prefixed (hex) addresses are lowercased,
 * every other format (base58, TON, NEAR account ids) is case-sensitive and kept as-is.
 *
 * @param {string} address - The address.
 * @returns {string} The normalised address.
 */
export function normalizeAddress (address) {
  return /^0x/i.test(address) ? address.toLowerCase() : address
}

/**
 * @param {OneClickToken} token - The token.
 * @returns {boolean} True if the token is its chain's native token.
 */
export function isNativeToken (token) {
  return token.contractAddress === undefined || token.contractAddress === null || token.contractAddress === ''
}

/**
 * @param {unknown} token - A token list entry.
 * @returns {token is OneClickToken} True if the entry has the fields the module needs.
 */
function isValidToken (token) {
  const t = /** @type {any} */ (token)
  return typeof t?.assetId === 'string' && t.assetId !== '' &&
    typeof t.blockchain === 'string' && t.blockchain !== '' &&
    typeof t.symbol === 'string' &&
    Number.isInteger(t.decimals) && t.decimals >= 0
}

/**
 * Ranks native token candidates: active entries before '(DEPRECATED)'/'(OMNI)' variants,
 * then nep141 assets, then list order.
 *
 * @param {OneClickToken} token - The token.
 * @returns {number} The rank (lower is preferred).
 */
function nativeRank (token) {
  return (token.symbol.includes('(') ? 2 : 0) + (token.assetId.startsWith('nep141:') ? 0 : 1)
}

/**
 * An immutable snapshot of the 1Click token list with lookup indexes.
 */
export class TokenSnapshot {
  /**
   * @param {OneClickToken[]} tokens - The token list.
   * @param {number} fetchedAt - When the list was fetched (ms since epoch).
   */
  constructor (tokens, fetchedAt) {
    /** @type {OneClickToken[]} */
    this.tokens = tokens.filter(isValidToken)

    /** @type {number} */
    this.fetchedAt = fetchedAt

    /** @type {Map<string, OneClickToken>} */
    this.byAssetId = new Map()

    /** @type {Map<string, OneClickToken>} */
    this.byAddress = new Map()

    /** @type {Map<string, OneClickToken>} */
    this.nativeByChain = new Map()

    /** @type {string[]} */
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
        const key = `${token.blockchain}:${normalizeAddress(/** @type {string} */ (token.contractAddress))}`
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
   * @returns {boolean} True if the chain is listed.
   */
  hasChain (chain) {
    return this.chains.includes(chain)
  }

  /**
   * Resolves a token reference on a chain: 'native', a contract address (0x addresses are
   * matched case-insensitively, others exactly) or a 1Click asset id.
   *
   * @param {string} chain - The 1Click chain id.
   * @param {string} token - The token reference.
   * @returns {OneClickToken} The token.
   * @throws {ValueError} If the token reference is empty.
   * @throws {ValueError} If the token reference is a malformed 1Click asset id.
   * @throws {InvalidTokenError} If the token is not supported on the chain.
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

    // S8: a raw asset id must be well-formed before it is looked up.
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
   * CoinGecko id when the token has one, else by exact symbol. Used for bridges, where the
   * caller names one token for both sides.
   *
   * @param {OneClickToken} token - The token.
   * @param {string} chain - The 1Click chain id to look on.
   * @returns {OneClickToken | undefined} The equivalent token, if exactly one active match exists.
   */
  findEquivalent (token, chain) {
    const candidates = this.tokens.filter(t => t.blockchain === chain && !t.symbol.includes('(') &&
      (token.coingeckoId ? t.coingeckoId === token.coingeckoId : t.symbol === token.symbol))

    return candidates.length === 1 ? candidates[0] : undefined
  }

  /**
   * Finds a token by 1Click asset id.
   *
   * @param {string} assetId - The asset id.
   * @returns {OneClickToken | undefined} The token.
   */
  getByAssetId (assetId) {
    return this.byAssetId.get(assetId)
  }

  /**
   * Returns the native token of a chain.
   *
   * @param {string} chain - The 1Click chain id.
   * @returns {OneClickToken | undefined} The native token.
   */
  getNative (chain) {
    return this.nativeByChain.get(chain)
  }
}

/**
 * @typedef {Object} CacheEntry
 * @property {TokenSnapshot} [snapshot] - The last fetched snapshot.
 * @property {Promise<TokenSnapshot>} [pending] - The in-flight fetch.
 */

/**
 * Token list cache, shared by every protocol instance with the same fetch function and base
 * url. WDK builds a new protocol instance on every `getSwidgeProtocol` call, so a per-instance
 * cache would refetch the list each time. The cache holds token data only: no client, no key.
 *
 * @type {WeakMap<object, Map<string, CacheEntry>>}
 */
const CACHE = new WeakMap()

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
