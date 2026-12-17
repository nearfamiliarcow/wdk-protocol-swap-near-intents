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

import { randomBytes } from '@noble/hashes/utils.js'
import { base64, hex } from '@scure/base'
import { ProviderError } from '@tetherto/wdk-wallet/protocols'

import { NearIntentsErrorReason } from './errors.js'
import { createTimeoutSignal, fetchUntilAborted } from './one-click-client.js'
import { asRecord, sleep } from './utils.js'

/** @typedef {import('./token-registry.js').CacheScope} CacheScope */
/** @typedef {import('./one-click-client.js').FetchFunction} FetchFunction */

/**
 * A source of random bytes, with the signature of `randomBytes` of `@noble/hashes`.
 *
 * @internal
 * @callback RandomSource
 * @param {number} length - The number of bytes to return.
 * @returns {Uint8Array} The random bytes.
 */

/**
 * The inputs of a versioned intents nonce.
 *
 * @internal
 * @typedef {Object} NonceInputs
 * @property {string} salt - The intents.near salt, as 8 hex characters.
 * @property {number} deadlineMs - When the intent expires (ms since epoch).
 * @property {number} startMs - When the intent was created (ms since epoch).
 * @property {RandomSource} [random] - The source of the 7 random bytes (default: `randomBytes` of `@noble/hashes`).
 */

/**
 * The inputs of a NEAR Confidential Balance authentication payload.
 *
 * @internal
 * @typedef {Object} AuthPayloadInputs
 * @property {string} signerId - The owner id of the account that signs the payload.
 * @property {string} salt - The intents.near salt, as 8 hex characters.
 * @property {number} deadlineMs - When the payload expires (ms since epoch).
 * @property {number} startMs - When the payload was created (ms since epoch).
 * @property {RandomSource} [random] - The source of the random nonce bytes (default: `randomBytes` of `@noble/hashes`).
 */

/**
 * The magic prefix of a versioned intents nonce.
 *
 * @internal
 */
export const NONCE_MAGIC = Uint8Array.of(0x56, 0x28, 0xf6, 0xc6)

/**
 * The nonce version this module writes and accepts in a spend intent.
 *
 * @internal
 */
export const NONCE_VERSION = 0

/**
 * The length of a versioned intents nonce, in bytes.
 *
 * @internal
 */
export const NONCE_LENGTH = 32

/** The number of random bytes at the end of a nonce. */
const NONCE_RANDOM_LENGTH = 7

/**
 * The byte offsets of the nonce fields: version, salt, deadline, start time, random bytes.
 *
 * @internal
 */
export const NONCE_OFFSET = Object.freeze({ version: 4, salt: 5, deadline: 9, start: 17, random: 25 })

/**
 * Nanoseconds per millisecond.
 *
 * @internal
 */
export const NS_PER_MS = 1_000_000n

/** The verifying contract of the authentication payload. */
const AUTH_VERIFYING_CONTRACT = 'intents.near'

// rpc.mainnet.near.org is deprecated for production use and heavily rate limited (HTTP 429
// seen on mainnet, 2026-12-17), so it is only the fallback.

/**
 * The NEAR RPCs the current salt of intents.near is read from, in order (configurable:
 * 'confidentialBalance.nearRpcUrl').
 *
 * @internal
 * @type {readonly string[]}
 */
export const DEFAULT_NEAR_RPC_URLS = Object.freeze(['https://rpc.fastnear.com', 'https://rpc.mainnet.near.org'])

/**
 * The most NEAR RPC urls 'confidentialBalance.nearRpcUrl' may list.
 *
 * @internal
 */
export const MAX_NEAR_RPC_URLS = 5

/** The longest wait before the one retry of a NEAR RPC url, in ms. */
const MAX_SALT_RETRY_DELAY_MS = 1_000

// 5 minutes, as the SaltManager of intents-sdk.

/** How long a salt read from intents.near is reused, in ms (5 minutes). */
const SALT_TTL_MS = 300_000

// A JSON string of 8 hex characters is 10 bytes; anything far longer is not a salt.

/** The longest 'current_salt' answer read, in bytes. */
const MAX_SALT_RESULT_LENGTH = 64

/** The arguments of the 'current_salt' view: '{}', as base64. */
const EMPTY_ARGS_BASE64 = 'e30='

/** The shape of a salt: 8 lowercase hex characters. */
const SALT_PATTERN = /^[0-9a-f]{8}$/

/**
 * The fetch, cache scope and timeout of a read of the intents.near salt.
 *
 * @internal
 * @typedef {Object} SaltSource
 * @property {FetchFunction} fetch - The fetch function the NEAR RPC is called with.
 * @property {CacheScope} cacheScope - The cache scope: the configured fetch function, or a shared scope for the global fetch.
 * @property {number} timeoutMs - The time budget of the whole read, all urls and retries included, in ms.
 * @property {number} retryDelayMs - The wait before the one retry of a url, in ms (capped at 1 second; 0 retries at once).
 */

/**
 * A salt read from intents.near, and when it stops being reused.
 *
 * @internal
 * @typedef {Object} SaltCacheEntry
 * @property {string} salt - The salt, 8 lowercase hex characters.
 * @property {number} expiresAtMs - When the entry expires (ms since epoch).
 */

/**
 * The outcome of one attempt to read the salt from one NEAR RPC url.
 *
 * @internal
 * @typedef {Object} SaltAttempt
 * @property {string} [salt] - The salt, if the attempt read one.
 * @property {string} [problem] - What went wrong, if it did not.
 * @property {boolean} [transient] - True if the problem may pass (HTTP 429 or 5xx, a timeout or a network error): the url is retried once, then the next url is tried.
 * @property {unknown} [cause] - The error behind the problem, if any.
 */

/**
 * The salts read from intents.near, by cache scope (the fetch function in use), then by NEAR
 * RPC url list. They hold salts only, which are public.
 *
 * @type {WeakMap<CacheScope, Map<string, SaltCacheEntry>>}
 */
const SALT_CACHE = new WeakMap()

/**
 * Returns the NEAR RPC urls of the 'nearRpcUrl' setting, in the order they are tried.
 *
 * @internal
 * @param {string | readonly string[] | undefined} nearRpcUrl - The setting: one url, a list of urls, or unset.
 * @returns {readonly string[]} The urls: the setting, or the default list if unset.
 */
export function nearRpcUrlsOf (nearRpcUrl) {
  if (nearRpcUrl === undefined) return DEFAULT_NEAR_RPC_URLS
  return typeof nearRpcUrl === 'string' ? [nearRpcUrl] : nearRpcUrl
}

/**
 * Returns the cache key of a NEAR RPC url list.
 *
 * @param {readonly string[]} rpcUrls - The urls, in order.
 * @returns {string} The key: the urls as a JSON array.
 */
function saltCacheKey (rpcUrls) {
  return JSON.stringify(rpcUrls)
}

/**
 * Returns the salt cache of a cache scope, created empty if missing.
 *
 * @param {CacheScope} cacheScope - The cache scope: the fetch function in use, or the shared scope of the global fetch.
 * @returns {Map<string, SaltCacheEntry>} The salts of the scope, by NEAR RPC url list.
 */
function saltCacheOf (cacheScope) {
  let scope = SALT_CACHE.get(cacheScope)
  if (scope === undefined) {
    scope = new Map()
    SALT_CACHE.set(cacheScope, scope)
  }
  return scope
}

/**
 * Builds the error of a failed salt read, before anything is signed.
 *
 * @param {string} problem - What went wrong: each url tried (its origin only) and the outcome of each attempt.
 * @param {unknown} [cause] - The error behind the last failure that had one, if any.
 * @returns {ProviderError} A provider error with reason 'NONCE_SALT_READ_FAILED'.
 */
function saltReadError (problem, cause) {
  return new ProviderError(
    `Could not read the current nonce salt of intents.near from the NEAR RPC (${problem}). Nothing was signed. ` +
    "Retry later, set 'confidentialBalance.nearRpcUrl' to another NEAR RPC, or set 'confidentialBalance.nonceSalt'.",
    { reason: NearIntentsErrorReason.NONCE_SALT_READ_FAILED, cause })
}

/**
 * Decodes the result of the 'current_salt' view: the bytes of a JSON string of 8 hex characters.
 *
 * @param {unknown} body - The parsed JSON-RPC response.
 * @returns {string | undefined} The salt, or undefined if the answer has another shape.
 */
function decodeSaltResult (body) {
  const bytes = asRecord(asRecord(body).result).result
  if (!Array.isArray(bytes) || bytes.length > MAX_SALT_RESULT_LENGTH ||
    !bytes.every(byte => Number.isInteger(byte) && byte >= 0 && byte <= 255)) return undefined

  try {
    const salt = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(bytes)))
    return typeof salt === 'string' && SALT_PATTERN.test(salt) ? salt : undefined
  } catch {
    return undefined
  }
}

/** The request of the 'current_salt' view: a read-only NEAR RPC 'call_function' at final finality. */
const SALT_REQUEST = Object.freeze({
  method: 'POST',
  headers: Object.freeze({ Accept: 'application/json', 'Content-Type': 'application/json' }),
  body: JSON.stringify({
    jsonrpc: '2.0',
    id: 'wdk-near-intents-salt',
    method: 'query',
    params: { request_type: 'call_function', finality: 'final', account_id: AUTH_VERIFYING_CONTRACT, method_name: 'current_salt', args_base64: EMPTY_ARGS_BASE64 }
  })
})

/**
 * Sends the 'current_salt' view call to one NEAR RPC url, once.
 *
 * @param {FetchFunction} fetch - The fetch function to call the NEAR RPC with.
 * @param {string} rpcUrl - The JSON-RPC endpoint the view call is posted to.
 * @param {AbortSignal} signal - The signal that ends the time slice of the url.
 * @param {number} sliceMs - The time slice of the url, in ms, for the timeout message.
 * @returns {Promise<SaltAttempt>} The salt, or what went wrong and whether it may pass.
 */
async function attemptSaltRead (fetch, rpcUrl, signal, sliceMs) {
  let status, text
  try {
    const { response, responseText } = await fetchUntilAborted(fetch, rpcUrl, { ...SALT_REQUEST, headers: { ...SALT_REQUEST.headers }, signal })
    status = response.status
    text = responseText
  } catch (cause) {
    return { problem: signal.aborted ? `timed out after ${sliceMs} ms` : 'the request failed', transient: true, cause }
  }

  if (status < 200 || status >= 300) return { problem: `HTTP ${status}`, transient: status === 429 || status >= 500 }

  let body
  try {
    body = JSON.parse(text)
  } catch {
    return { problem: 'the answer is not JSON', transient: false }
  }

  const salt = decodeSaltResult(body)
  return salt === undefined ? { problem: 'the answer holds no salt of 8 hex characters', transient: false } : { salt }
}

/**
 * Reads the current salt of intents.near: the read-only view 'current_salt', posted to each NEAR
 * RPC url in order until one answers. Signs nothing.
 *
 * A read-only view call may be repeated safely, so a url that answers HTTP 429 or 5xx, times out
 * or cannot be reached is retried once after a short wait, then the next url is tried. An answer
 * with no salt of 8 hex characters, or another HTTP status, ends the read at once (fail closed): no
 * retry, no other url, no fallback salt. Each url has an equal slice of the time budget
 * ('timeoutMs'), its retry included, so the whole read ends within the budget.
 *
 * @param {SaltSource} source - The fetch, time budget and retry delay of the read.
 * @param {readonly string[]} rpcUrls - The JSON-RPC endpoints the view call is posted to, in order.
 * @returns {Promise<string>} The salt, 8 lowercase hex characters.
 * @throws {ProviderError} If no url returns a salt of 8 hex characters (reason NONCE_SALT_READ_FAILED); the message names the origin of each url tried and the outcome of each attempt.
 */
async function fetchCurrentSalt ({ fetch, timeoutMs, retryDelayMs }, rpcUrls) {
  const sliceMs = Math.max(1, Math.floor(timeoutMs / rpcUrls.length))
  const retryDelay = Math.min(retryDelayMs, MAX_SALT_RETRY_DELAY_MS)
  /** @type {string[]} */
  const report = []
  let cause

  for (const rpcUrl of rpcUrls) {
    /** @type {string[]} */
    const problems = []
    const { signal, clear } = createTimeoutSignal(sliceMs)
    let failed
    try {
      for (let attempt = 1; attempt <= 2; attempt++) {
        if (attempt === 2 && retryDelay > 0 && await sleep(retryDelay, signal)) break
        const result = await attemptSaltRead(fetch, rpcUrl, signal, sliceMs)
        if (result.salt !== undefined) return result.salt
        problems.push(/** @type {string} */ (result.problem))
        cause = result.cause ?? cause
        if (!result.transient) failed = true
        if (!result.transient || signal.aborted) break
      }
    } finally {
      clear()
    }

    // The origin only: a path or query may hold the API key of a NEAR RPC provider.
    report.push(`${new URL(rpcUrl).origin}: ${problems.join(', then ')}`)
    if (failed) break
  }

  throw saltReadError(report.join('; '), cause)
}

/**
 * Returns the current salt of intents.near: the cached one of the cache scope and NEAR RPC url
 * list if it was read less than 5 minutes ago, else one read with {@link fetchCurrentSalt} and
 * cached. A failed read is not cached, {@link forgetCurrentSalt} drops the cached salt, and
 * sign-ins that miss the cache at the same time each read it.
 *
 * @internal
 * @param {SaltSource} source - The fetch, cache scope, time budget and retry delay of the read.
 * @param {readonly string[]} rpcUrls - The JSON-RPC endpoints the view call is posted to, in order; the list is also the cache key within the scope.
 * @returns {Promise<string>} The salt, 8 lowercase hex characters.
 * @throws {ProviderError} If the salt is not cached and cannot be read (reason NONCE_SALT_READ_FAILED).
 */
export async function getCurrentSalt (source, rpcUrls) {
  const scope = saltCacheOf(source.cacheScope)
  const key = saltCacheKey(rpcUrls)
  const cached = scope.get(key)
  if (cached !== undefined && Date.now() < cached.expiresAtMs) return cached.salt

  const salt = await fetchCurrentSalt(source, rpcUrls)
  scope.set(key, { salt, expiresAtMs: Date.now() + SALT_TTL_MS })
  return salt
}

/**
 * Drops the cached salt of a cache scope and NEAR RPC url list, so that the next sign-in reads
 * it again. Called when 1Click refuses a sign-in, in case intents.near rotated its salt.
 *
 * @internal
 * @param {SaltSource} source - The cache scope of the salt.
 * @param {readonly string[]} rpcUrls - The NEAR RPC url list whose cached salt is dropped.
 * @returns {void} Nothing; the salt is no longer cached.
 */
export function forgetCurrentSalt ({ cacheScope }, rpcUrls) {
  saltCacheOf(cacheScope).delete(saltCacheKey(rpcUrls))
}

/**
 * Creates a versioned intents nonce: 32 bytes laid out as the magic prefix (4 bytes), the
 * version (1 byte), the salt (4 bytes), the deadline (u64 little endian, ns), the start time
 * (u64 little endian, ns) and 7 random bytes, encoded as base64.
 *
 * @internal
 * @param {NonceInputs} inputs - The salt, deadline, start time and random source of the nonce.
 * @returns {string} The nonce, as base64.
 */
export function createNonce ({ salt, deadlineMs, startMs, random = randomBytes }) {
  const bytes = new Uint8Array(NONCE_LENGTH)
  const view = new DataView(bytes.buffer)

  bytes.set(NONCE_MAGIC, 0)
  bytes[NONCE_OFFSET.version] = NONCE_VERSION
  bytes.set(hex.decode(salt.toLowerCase()), NONCE_OFFSET.salt)
  view.setBigUint64(NONCE_OFFSET.deadline, BigInt(deadlineMs) * NS_PER_MS, true)
  view.setBigUint64(NONCE_OFFSET.start, BigInt(startMs) * NS_PER_MS, true)
  bytes.set(random(NONCE_RANDOM_LENGTH), NONCE_OFFSET.random)

  return base64.encode(bytes)
}

/**
 * Builds the authentication payload of a NEAR Confidential Balance: an intent with no actions,
 * as the exact JSON string that is signed and submitted.
 *
 * @internal
 * @param {AuthPayloadInputs} inputs - The signer, salt, deadline, start time and random source of the payload.
 * @returns {string} The payload: '{"signer_id","verifying_contract","deadline","nonce","intents":[]}' as JSON.
 */
export function buildAuthPayload ({ signerId, salt, deadlineMs, startMs, random }) {
  return JSON.stringify({
    signer_id: signerId,
    verifying_contract: AUTH_VERIFYING_CONTRACT,
    deadline: new Date(deadlineMs).toISOString(),
    nonce: createNonce({ salt, deadlineMs, startMs, random }),
    intents: []
  })
}
