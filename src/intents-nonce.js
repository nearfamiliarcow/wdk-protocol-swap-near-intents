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
import { createTimeoutSignal } from './one-click-client.js'
import { asRecord } from './utils.js'

/** @typedef {import('./token-registry.js').CacheScope} CacheScope */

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

/** Nanoseconds per millisecond. */
const NS_PER_MS = 1_000_000n

/** The verifying contract of the authentication payload. */
const AUTH_VERIFYING_CONTRACT = 'intents.near'

/**
 * The NEAR RPC the current salt of intents.near is read from (configurable:
 * 'confidentialBalance.nearRpcUrl').
 *
 * @internal
 */
export const DEFAULT_NEAR_RPC_URL = 'https://rpc.mainnet.near.org'

// 5 minutes, as the SaltManager of intents-sdk.

/**
 * How long a salt read from intents.near is reused, in ms (5 minutes).
 *
 * @internal
 */
export const SALT_TTL_MS = 300_000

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
 * @property {typeof fetch} fetch - The fetch function the NEAR RPC is called with.
 * @property {CacheScope} cacheScope - The cache scope: the configured fetch function, or a shared scope for the global fetch.
 * @property {number} timeoutMs - The timeout of the NEAR RPC request, in ms.
 */

/**
 * A salt read from intents.near, and when it stops being reused.
 *
 * @typedef {Object} SaltCacheEntry
 * @property {string} salt - The salt, 8 lowercase hex characters.
 * @property {number} expiresAtMs - When the entry expires (ms since epoch).
 */

/**
 * The salts read from intents.near, by cache scope (the fetch function in use), then by NEAR
 * RPC url. They hold salts only, which are public.
 *
 * @type {WeakMap<CacheScope, Map<string, SaltCacheEntry>>}
 */
const SALT_CACHE = new WeakMap()

/**
 * Returns the salt cache of a cache scope, created empty if missing.
 *
 * @param {CacheScope} cacheScope - The cache scope: the fetch function in use, or the shared scope of the global fetch.
 * @returns {Map<string, SaltCacheEntry>} The salts of the scope, by NEAR RPC url.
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
 * @param {string} problem - What went wrong.
 * @param {unknown} [cause] - The error behind the failure, if any.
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

/**
 * Reads the current salt of intents.near: a read-only NEAR RPC 'call_function' of the view
 * 'current_salt' at final finality. Sends one request, never retried; signs nothing.
 *
 * @internal
 * @param {typeof fetch} fetch - The fetch function to call the NEAR RPC with.
 * @param {string} rpcUrl - The NEAR RPC url.
 * @param {number} timeoutMs - The timeout of the request, in ms.
 * @returns {Promise<string>} The salt, 8 lowercase hex characters.
 * @throws {ProviderError} If the NEAR RPC cannot be reached, times out, fails or returns no salt of 8 hex characters (reason NONCE_SALT_READ_FAILED).
 */
export async function fetchCurrentSalt (fetch, rpcUrl, timeoutMs) {
  const init = {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 'wdk-near-intents-salt',
      method: 'query',
      params: { request_type: 'call_function', finality: 'final', account_id: AUTH_VERIFYING_CONTRACT, method_name: 'current_salt', args_base64: EMPTY_ARGS_BASE64 }
    })
  }

  const { signal, clear } = createTimeoutSignal(timeoutMs)
  let status, text
  try {
    const aborted = new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true })
    })
    const exchange = (async () => {
      const response = await fetch(rpcUrl, { ...init, signal })
      return { status: response.status, text: await response.text() }
    })()
    // The loser of the race settles later; keep its rejection from going unhandled.
    aborted.catch(() => {})
    exchange.catch(() => {})
    const answer = /** @type {{ status: number, text: string }} */ (await Promise.race([exchange, aborted]))
    status = answer.status
    text = answer.text
  } catch (cause) {
    throw saltReadError(signal.aborted ? `timed out after ${timeoutMs} ms` : 'the request failed', cause)
  } finally {
    clear()
  }

  if (status < 200 || status >= 300) throw saltReadError(`HTTP ${status}`)

  let body
  try {
    body = JSON.parse(text)
  } catch {
    throw saltReadError('the answer is not JSON')
  }

  const salt = decodeSaltResult(body)
  if (salt === undefined) throw saltReadError('the answer holds no salt of 8 hex characters')
  return salt
}

/**
 * Returns the current salt of intents.near, read with {@link fetchCurrentSalt} at most once
 * every 5 minutes per cache scope and NEAR RPC url. A failed read is not cached.
 *
 * @internal
 * @param {SaltSource} source - The fetch, cache scope and timeout of the read.
 * @param {string} rpcUrl - The NEAR RPC url.
 * @param {() => number} [now] - The clock, in ms since epoch (default: Date.now).
 * @returns {Promise<string>} The salt, 8 lowercase hex characters.
 * @throws {ProviderError} If the salt is not cached and cannot be read (reason NONCE_SALT_READ_FAILED).
 */
export async function getCurrentSalt ({ fetch, cacheScope, timeoutMs }, rpcUrl, now = Date.now) {
  const scope = saltCacheOf(cacheScope)
  const cached = scope.get(rpcUrl)
  if (cached !== undefined && now() < cached.expiresAtMs) return cached.salt

  const salt = await fetchCurrentSalt(fetch, rpcUrl, timeoutMs)
  scope.set(rpcUrl, { salt, expiresAtMs: now() + SALT_TTL_MS })
  return salt
}

/**
 * Drops the cached salt of a cache scope and NEAR RPC url, so that the next sign-in reads it
 * again. Called when 1Click refuses a sign-in, in case intents.near rotated its salt.
 *
 * @internal
 * @param {SaltSource} source - The cache scope of the salt.
 * @param {string} rpcUrl - The NEAR RPC url.
 * @returns {void} Nothing; the salt is no longer cached.
 */
export function forgetCurrentSalt ({ cacheScope }, rpcUrl) {
  saltCacheOf(cacheScope).delete(rpcUrl)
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
