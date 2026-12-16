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
 * The production salt of intents.near, as 8 hex characters.
 *
 * @internal
 */
export const DEFAULT_NONCE_SALT = 'e110f317'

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
