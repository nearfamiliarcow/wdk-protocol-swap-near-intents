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

// The payload verifier of a spend from a NEAR Confidential Balance. 1Click generates the intent
// the account signs (POST /v0/generate-intent). Before the account signs anything, the module
// decodes the payload and accepts only the one intent the quote implies: a single 'transfer' of
// exactly the quoted input, as the treasury's 'imt' token of the origin asset, to the quote's
// deposit address, signed by this owner, for one of the two intents contracts, with a deadline
// that is still ahead, not after the quote deadline, and at most
// 'confidentialBalance.maxIntentLifetimeMs' from now (default 96 hours, 1Click's documented
// maximum). Anything else is refused and nothing is signed. The payload string is returned
// unchanged: it is signed as is, never re-serialised.

import { base64, hex } from '@scure/base'

import { ConfidentialSwapError, ConfidentialSwapErrorReason } from './errors.js'
import { NONCE_LENGTH, NONCE_MAGIC, NONCE_OFFSET, NONCE_VERSION, NS_PER_MS } from './intents-nonce.js'
import { asRecord, isRecord } from './utils.js'

/** @typedef {import('./one-click-client.js').OneClickGeneratedIntent} OneClickGeneratedIntent */
/** @typedef {import('./near-intents-swidge-protocol.js').ConfidentialSigningStandard} ConfidentialSigningStandard */
/** @typedef {import('./near-intents-swidge-protocol.js').ConfidentialVerifyingContract} ConfidentialVerifyingContract */

/**
 * What the intent of a spend must be, from the verified live quote and the owner.
 *
 * @internal
 * @typedef {Object} ExpectedIntent
 * @property {ConfidentialSigningStandard} standard - The owner's signing standard.
 * @property {string} signerId - The owner id that signs.
 * @property {string} depositAddress - The quote's deposit address: the only allowed receiver.
 * @property {string} originAsset - The quote's origin asset, held in the NEAR Confidential Balance.
 * @property {string} amountIn - The quote's input amount, as a decimal string: the only allowed amount.
 * @property {number} quoteDeadlineMs - The quote deadline (ms since epoch): the intent deadline must not be after it.
 * @property {number} nowMs - The current time (ms since epoch): the intent deadline must be after it.
 * @property {number} maxLifetimeMs - The longest allowed time from now to the intent deadline, in ms.
 * @property {readonly ConfidentialVerifyingContract[]} verifyingContracts - The contracts the payload's 'verifying_contract' must be one of; any other is refused.
 */

/**
 * A generated intent that passed the verifier.
 *
 * @internal
 * @typedef {Object} VerifiedIntent
 * @property {string} payload - The payload string, unchanged: the exact string to sign.
 * @property {string} deadline - The payload deadline, as the payload writes it (strict RFC 3339 UTC).
 */

// 1Click writes the quote deadline into the intent it generates. For a CONFIDENTIAL_INTENTS
// deposit that is the requested deadline plus 72 hours (seen on mainnet, 2026-12-17), and the docs
// allow up to 96 hours. The quote deadline rule is what binds the intent; this cap only refuses a
// deadline beyond 1Click's documented maximum. A caller may set a lower cap, but then every
// 1Click spend is refused until 1Click shortens its deadline. Price freshness is 'maxQuoteAgeMs'.

/**
 * The default longest time from now to the deadline of a spend intent: 96 hours.
 *
 * @internal
 */
export const DEFAULT_MAX_INTENT_LIFETIME_MS = 345_600_000

/**
 * The largest allowed 'maxIntentLifetimeMs': 96 hours.
 *
 * @internal
 */
export const MAX_INTENT_LIFETIME_MS = 345_600_000

/**
 * The account id of the NEAR Confidential Balance treasury on intents.near, which holds the
 * balances as 'imt' tokens.
 *
 * @internal
 */
export const CONFIDENTIAL_TREASURY = '51e8f94d77b5e90dc9852ca6113771e11e8382ce69473a75e313e41665de7cbe'

// Both contracts stay allowed until 1Click confirms which one it uses for confidential spends;
// pinning it is then a change of the list below.

/**
 * The contracts a spend intent may name as its verifying contract, unless
 * 'confidentialBalance.verifyingContracts' narrows them.
 *
 * @internal
 * @type {readonly ConfidentialVerifyingContract[]}
 */
export const DEFAULT_VERIFYING_CONTRACTS = Object.freeze(['intents.near', 'intents.far'])

/** The fields of the signed payload, all required. */
const PAYLOAD_FIELDS = ['deadline', 'intents', 'nonce', 'signer_id', 'verifying_contract']

/** The fields a transfer intent may have. */
const TRANSFER_FIELDS = new Set(['intent', 'receiver_id', 'tokens', 'memo'])

/**
 * Builds the refusal of a generated intent.
 *
 * @param {string} problem - What is wrong with the intent.
 * @param {string} [correlationId] - The correlation id of the generation, if known.
 * @returns {ConfidentialSwapError} A ConfidentialSwapError with reason CONFIDENTIAL_INTENT_REJECTED.
 */
function rejected (problem, correlationId) {
  const correlation = correlationId !== undefined ? ` (correlationId: ${correlationId})` : ''
  const error = new ConfidentialSwapError(`The intent 1Click generated for this spend is not the expected transfer: ${problem}${correlation}. Nothing was signed. The quote is marked used: request a new quote.`, {
    reason: ConfidentialSwapErrorReason.INTENT_REJECTED
  })
  error.correlationId = correlationId
  return error
}

// The scan reads the raw text, not a parsed object: JSON.parse keeps the last copy of a repeated
// key, other parsers keep the first one or refuse, and the signature covers every copy.

/**
 * Scans the raw text of a valid JSON payload, and refuses a key repeated in one object, at any
 * depth, and any '\u' escape.
 *
 * @param {string} text - A valid JSON text, checked before with JSON.parse.
 * @returns {string | undefined} What is wrong with the text, or undefined if nothing is.
 */
function scanPayload (text) {
  // The open objects (their keys so far) and arrays (null), innermost last.
  /** @type {(Set<string> | null)[]} */
  const open = []
  let keyNext = false

  for (let index = 0; index < text.length; index++) {
    const char = text[index]
    if (char === '"') {
      let end = index + 1
      while (text[end] !== '"') {
        if (text[end] === '\\' && text[end + 1] === 'u') return "the payload writes a character as a '\\u' escape"
        end += text[end] === '\\' ? 2 : 1
      }
      if (keyNext) {
        const keys = /** @type {Set<string>} */ (open[open.length - 1])
        const key = JSON.parse(text.slice(index, end + 1))
        if (keys.has(key)) return `the payload repeats the key '${key}' in one object`
        keys.add(key)
        keyNext = false
      }
      index = end
    } else if (char === '{') {
      open.push(new Set())
      keyNext = true
    } else if (char === '[') {
      open.push(null)
    } else if (char === '}' || char === ']') {
      open.pop()
    } else if (char === ',') {
      keyNext = open[open.length - 1] instanceof Set
    }
  }

  return undefined
}

/**
 * Parses the payload string of a generated intent: exactly one JSON object, with no byte before
 * its opening or after its closing brace, no key repeated in any object and no '\u' escape.
 *
 * @param {string} payload - The payload string.
 * @param {string} [correlationId] - The correlation id of the generation, if known.
 * @returns {Record<string, unknown>} The decoded payload object.
 * @throws {ConfidentialSwapError} If the payload is not valid JSON (reason CONFIDENTIAL_INTENT_REJECTED).
 * @throws {ConfidentialSwapError} If the payload is not a JSON object (reason CONFIDENTIAL_INTENT_REJECTED).
 * @throws {ConfidentialSwapError} If the payload has bytes before its opening or after its closing brace (reason CONFIDENTIAL_INTENT_REJECTED).
 * @throws {ConfidentialSwapError} If an object of the payload repeats a key (reason CONFIDENTIAL_INTENT_REJECTED).
 * @throws {ConfidentialSwapError} If the payload has a '\u' escape (reason CONFIDENTIAL_INTENT_REJECTED).
 */
function decodePayload (payload, correlationId) {
  let decoded
  try {
    decoded = JSON.parse(payload)
  } catch {
    throw rejected('the payload is not valid JSON', correlationId)
  }
  if (!isRecord(decoded) || Array.isArray(decoded)) throw rejected('the payload is not a JSON object', correlationId)

  // A valid JSON object text that starts with '{' and ends with '}' is that one object.
  if (!payload.startsWith('{') || !payload.endsWith('}')) {
    throw rejected('the payload has bytes before its opening brace or after its closing brace', correlationId)
  }

  const problem = scanPayload(payload)
  if (problem !== undefined) throw rejected(problem, correlationId)

  return /** @type {Record<string, unknown>} */ (decoded)
}

/** The number of fraction digits of a millisecond. */
const MS_DIGITS = 3

/** The largest number of fraction digits of a deadline: nanoseconds. */
const NS_DIGITS = 9

/**
 * The strict RFC 3339 form of an intent deadline, in UTC: date, 'T', time, an optional fraction
 * of 1 to 9 digits, and 'Z'.
 *
 * @see https://www.rfc-editor.org/rfc/rfc3339#section-5.6
 */
const RFC3339_UTC = new RegExp(`^(?<year>\\d{4})-(?<month>\\d{2})-(?<day>\\d{2})T(?<hour>\\d{2}):(?<minute>\\d{2}):(?<second>\\d{2})(?:\\.(?<fraction>\\d{1,${NS_DIGITS}}))?Z$`)

/**
 * Reads an intent deadline in the strict RFC 3339 UTC form, and refuses every other form
 * Date.parse would accept (RFC 1123, a local time, an offset, hour 24).
 *
 * @param {unknown} value - The deadline field of the payload.
 * @returns {bigint | undefined} The deadline in ns since epoch, or undefined if the value is not a strict RFC 3339 UTC date.
 */
function parseDeadlineNs (value) {
  const groups = typeof value === 'string' ? RFC3339_UTC.exec(value)?.groups : undefined
  if (groups === undefined) return undefined

  const fields = [groups.year, groups.month, groups.day, groups.hour, groups.minute, groups.second].map(Number)
  const [year, month, day, hour, minute, second] = fields
  const fraction = (groups.fraction ?? '').padEnd(NS_DIGITS, '0')
  const date = new Date(Date.UTC(year, month - 1, day, hour, minute, second, Number(fraction.slice(0, MS_DIGITS))))

  const read = [date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate(), date.getUTCHours(), date.getUTCMinutes(), date.getUTCSeconds()]
  if (read.join() !== fields.join()) return undefined

  return BigInt(date.getTime()) * NS_PER_MS + BigInt(fraction.slice(MS_DIGITS))
}

/**
 * Writes a time in ns since epoch as an RFC 3339 UTC date: with milliseconds, or with 9 fraction
 * digits if the time is not a whole millisecond.
 *
 * @param {bigint} ns - The time in ns since epoch, from 0 to 2^64 - 1.
 * @returns {string} The date, e.g. '2026-12-20T18:41:45.868Z' or '2026-12-20T18:41:45.868000001Z'.
 */
function formatNs (ns) {
  const iso = new Date(Number(ns / NS_PER_MS)).toISOString()
  const subMs = ns % NS_PER_MS
  return subMs === 0n ? iso : `${iso.slice(0, -1)}${subMs.toString().padStart(NS_DIGITS - MS_DIGITS, '0')}Z`
}

/**
 * Decodes the nonce of a payload: the base64 encoding of exactly 32 bytes.
 *
 * @param {unknown} value - The nonce field of the payload.
 * @returns {Uint8Array | undefined} The nonce bytes, or undefined if the value is not a base64 string of 32 bytes.
 */
function decodeNonce (value) {
  if (typeof value !== 'string') return undefined
  try {
    const bytes = base64.decode(value)
    return bytes.length === NONCE_LENGTH ? bytes : undefined
  } catch {
    return undefined
  }
}

/**
 * Tells whether nonce bytes start like a versioned intents nonce: the magic prefix 5628f6c6 and
 * version 0. The deadline is checked separately; the salt, start time and random bytes are not.
 *
 * @param {Uint8Array} bytes - The 32 nonce bytes.
 * @returns {boolean} True if the magic prefix and the version match.
 */
function isVersionedNonce (bytes) {
  return NONCE_MAGIC.every((byte, index) => bytes[index] === byte) && bytes[NONCE_OFFSET.version] === NONCE_VERSION
}

/**
 * Checks the one transfer of a generated intent: its fields, receiver and token amount.
 *
 * @param {unknown} transfer - The only element of the payload's 'intents'.
 * @param {ExpectedIntent} expected - What the transfer must be.
 * @param {string} [correlationId] - The correlation id of the generation, if known.
 * @returns {void} Nothing; returns if the transfer is the expected one.
 * @throws {ConfidentialSwapError} If the transfer deviates in any way (reason CONFIDENTIAL_INTENT_REJECTED).
 */
function checkTransfer (transfer, expected, correlationId) {
  if (!isRecord(transfer) || Array.isArray(transfer)) throw rejected('the intent is not an object', correlationId)
  const fields = asRecord(transfer)

  if (fields.intent !== 'transfer') {
    throw rejected(`the intent is '${String(fields.intent)}', not 'transfer'`, correlationId)
  }

  const unexpected = Object.keys(fields).filter(key => !TRANSFER_FIELDS.has(key))
  if (unexpected.length > 0) throw rejected(`the transfer has unexpected fields (${unexpected.join(', ')})`, correlationId)

  if (fields.memo !== undefined && typeof fields.memo !== 'string') throw rejected('the transfer memo is not a string', correlationId)
  // A spend or private send carries no memo: 1Click documents none, and a memo the module cannot
  // read must not ride along with the signature.
  if (fields.memo !== undefined && fields.memo !== '') throw rejected(`the transfer has the memo '${fields.memo}': a spend carries no memo`, correlationId)

  if (fields.receiver_id !== expected.depositAddress) {
    throw rejected(`the receiver '${String(fields.receiver_id)}' is not the quote's deposit address '${expected.depositAddress}'`, correlationId)
  }

  const token = `imt:${CONFIDENTIAL_TREASURY}:${expected.originAsset}`
  const tokens = fields.tokens
  const entries = isRecord(tokens) && !Array.isArray(tokens) ? Object.entries(asRecord(tokens)) : []
  if (entries.length !== 1 || entries[0][0] !== token) {
    throw rejected(`the transfer must move exactly one token, '${token}'`, correlationId)
  }

  if (entries[0][1] !== expected.amountIn) {
    throw rejected(`the transfer amount '${String(entries[0][1])}' is not the quoted input '${expected.amountIn}'`, correlationId)
  }
}

/**
 * Verifies the intent 1Click generated for a spend from a NEAR Confidential Balance, before the
 * account signs it. The payload must decode to a JSON object with exactly the fields
 * 'deadline', 'intents', 'nonce', 'signer_id' and 'verifying_contract', and:
 * - the string is exactly one JSON object: no byte before its opening or after its closing
 *   brace, no object repeating a key at any depth, and no '\u' escape (checked on the raw string);
 * - the standard is the owner's, and 'signer_id' is the owner id;
 * - 'verifying_contract' is one of the allowed contracts ('intents.near' or 'intents.far' by
 *   default, 'confidentialBalance.verifyingContracts' if set);
 * - 'deadline' is a strict RFC 3339 UTC date ('YYYY-MM-DDTHH:MM:SS[.fraction]Z') after now, not
 *   after the quote deadline, and at most 'maxLifetimeMs' from now;
 * - 'nonce' is the base64 encoding of 32 bytes that start with the magic 5628f6c6 and version 0,
 *   and whose deadline (bytes 9 to 16, u64 little endian, ns) is not after the payload deadline;
 * - 'intents' holds exactly one intent: a 'transfer' with only the fields 'intent',
 *   'receiver_id', 'tokens' and an optional empty 'memo', whose receiver is the quote's deposit
 *   address and whose tokens are exactly one entry, 'imt:<treasury>:<origin asset>', with the
 *   quote's 'amountIn' as a decimal string.
 *
 * @internal
 * @param {OneClickGeneratedIntent} intent - The intent 1Click generated: standard, payload string and correlation id.
 * @param {ExpectedIntent} expected - What the intent must be, from the quote and the owner.
 * @returns {VerifiedIntent} The payload string, unchanged, and its deadline.
 * @throws {ConfidentialSwapError} If the intent deviates in any way from the expected transfer (reason CONFIDENTIAL_INTENT_REJECTED).
 */
export function verifyConfidentialIntent (intent, expected) {
  const { correlationId } = intent

  if (intent.standard !== expected.standard) {
    throw rejected(`the signing standard is '${intent.standard}', not '${expected.standard}'`, correlationId)
  }

  const payload = decodePayload(intent.payload, correlationId)

  const keys = Object.keys(payload).sort()
  if (keys.join() !== PAYLOAD_FIELDS.join()) {
    throw rejected(`the payload fields are (${keys.join(', ')}), not (${PAYLOAD_FIELDS.join(', ')})`, correlationId)
  }

  if (payload.signer_id !== expected.signerId) {
    throw rejected(`the signer '${String(payload.signer_id)}' is not this account's owner id '${expected.signerId}'`, correlationId)
  }

  if (typeof payload.verifying_contract !== 'string' || !expected.verifyingContracts.includes(/** @type {ConfidentialVerifyingContract} */ (payload.verifying_contract))) {
    const allowed = expected.verifyingContracts.map(contract => `'${contract}'`).join(' or ')
    throw rejected(`the verifying contract '${String(payload.verifying_contract)}' is not ${allowed}`, correlationId)
  }

  const deadlineNs = parseDeadlineNs(payload.deadline)
  if (deadlineNs === undefined) throw rejected('the deadline is not a valid date', correlationId)
  // A fraction finer than a millisecond counts as the next millisecond.
  const deadlineMs = Number((deadlineNs + NS_PER_MS - 1n) / NS_PER_MS)
  if (deadlineMs <= expected.nowMs) throw rejected(`the deadline ${String(payload.deadline)} has passed`, correlationId)
  if (deadlineMs > expected.quoteDeadlineMs) {
    throw rejected(`the deadline ${String(payload.deadline)} is after the quote deadline ${new Date(expected.quoteDeadlineMs).toISOString()}`, correlationId)
  }
  if (deadlineMs > expected.nowMs + expected.maxLifetimeMs) {
    throw rejected(`the deadline ${String(payload.deadline)} is more than ${expected.maxLifetimeMs} ms from now (the 'confidentialBalance.maxIntentLifetimeMs' cap)`, correlationId)
  }

  const nonce = decodeNonce(payload.nonce)
  if (nonce === undefined) throw rejected('the nonce is not 32 bytes as base64', correlationId)
  if (!isVersionedNonce(nonce)) throw rejected(`the nonce is not a versioned intents nonce (magic ${hex.encode(NONCE_MAGIC)}, version ${NONCE_VERSION})`, correlationId)
  // Not after, rather than equal: an earlier nonce deadline from 1Click does not break spends.
  const nonceDeadlineNs = new DataView(nonce.buffer, nonce.byteOffset, nonce.byteLength).getBigUint64(NONCE_OFFSET.deadline, true)
  if (nonceDeadlineNs > deadlineNs) {
    throw rejected(`the nonce deadline ${formatNs(nonceDeadlineNs)} is after the payload deadline ${String(payload.deadline)}`, correlationId)
  }

  const intents = payload.intents
  if (!Array.isArray(intents) || intents.length !== 1) {
    throw rejected(`the payload must hold exactly one intent, not ${Array.isArray(intents) ? intents.length : 'none'}`, correlationId)
  }

  checkTransfer(intents[0], expected, correlationId)

  return { payload: intent.payload, deadline: /** @type {string} */ (payload.deadline) }
}
