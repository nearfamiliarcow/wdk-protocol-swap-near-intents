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

import { NoSuchElementError, ValueError } from '@tetherto/wdk-wallet'

/** @typedef {import('./near-intents-swidge-protocol.js').ExactSwapType} ExactSwapType */

/**
 * A thrown value, as far as its message is read.
 *
 * @internal
 * @typedef {Object} MessageShape
 * @property {unknown} [message] - The message of the thrown value, if it has one.
 */

/**
 * A 1Click response or error, as far as its correlation id is read.
 *
 * @internal
 * @typedef {Object} CorrelatedShape
 * @property {unknown} [correlationId] - The 1Click correlation id, if the value has one.
 */

/**
 * The bounds and message suffix of an integer option.
 *
 * @internal
 * @typedef {Object} IntegerOptionRules
 * @property {boolean} [positive] - True if zero is not allowed (default: false).
 * @property {string} [unit] - The text appended to the error message after 'integer', e.g. ' (ms)' (default: '').
 */

/**
 * Returns the exact swap type an amount option implies, and checks it against the 'swapType'
 * option: 'EXACT_INPUT' with 'fromTokenAmount', 'EXACT_OUTPUT' with 'toTokenAmount'. FLEX_INPUT
 * is the caller's to handle before.
 *
 * @internal
 * @param {ExactSwapType | undefined} requested - The 'swapType' option, if set.
 * @param {boolean} hasIn - True if the input amount is given ('fromTokenAmount', or a max. amount).
 * @returns {ExactSwapType} The swap type the amount option implies.
 * @throws {ValueError} If the swap type does not match the amount option.
 */
export function impliedSwapType (requested, hasIn) {
  const implied = hasIn ? 'EXACT_INPUT' : 'EXACT_OUTPUT'
  if (requested !== undefined && requested !== implied) {
    throw new ValueError(`The swap type '${requested}' does not match the amount option: use '${requested === 'EXACT_INPUT' ? 'fromTokenAmount' : 'toTokenAmount'}'.`)
  }
  return implied
}

/**
 * Tells whether a value of untrusted data is a non-null object.
 *
 * @internal
 * @param {unknown} value - A value of a 1Click response or of a thrown error.
 * @returns {boolean} True if the value is a non-null object.
 */
export function isRecord (value) {
  return value !== null && typeof value === 'object'
}

/**
 * Returns a value of untrusted data as a record, or an empty record.
 *
 * @internal
 * @param {unknown} value - A value of a 1Click response or of a thrown error, whose fields are read.
 * @returns {Record<string, unknown>} The value if it is a non-null object, else an empty object.
 */
export function asRecord (value) {
  return isRecord(value) ? /** @type {Record<string, unknown>} */ (value) : {}
}

/**
 * Sleeps, waking up early when the signal aborts.
 *
 * @internal
 * @param {number} ms - The delay, in ms.
 * @param {AbortSignal} [signal] - A signal that ends the sleep early when it aborts (default: none).
 * @returns {Promise<boolean>} True if the signal aborted the sleep, false after the full delay.
 */
export function sleep (ms, signal) {
  return new Promise(resolve => {
    if (signal?.aborted) return resolve(true)
    const onAbort = () => {
      clearTimeout(timer)
      resolve(true)
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve(false)
    }, ms)
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

/**
 * Returns the message of a thrown value, for error messages.
 *
 * @internal
 * @param {unknown} error - The thrown value whose message is put into a new error message.
 * @returns {string} Its 'message' if it has a string one, else the value as a string.
 */
export function errorMessage (error) {
  const message = /** @type {MessageShape | null | undefined} */ (error)?.message
  return typeof message === 'string' ? message : String(error)
}

/**
 * Returns the 1Click correlation id of a response or error of untrusted shape.
 *
 * @internal
 * @param {unknown} value - A 1Click response or error.
 * @returns {string | undefined} Its 'correlationId' if it is a string, else undefined.
 */
export function correlationIdOf (value) {
  const id = /** @type {CorrelatedShape | null | undefined} */ (value)?.correlationId
  return typeof id === 'string' ? id : undefined
}

/**
 * Validates an optional integer option.
 *
 * @internal
 * @param {number | undefined} value - The option value, if set.
 * @param {string} name - The option name, for errors.
 * @param {IntegerOptionRules} [rules] - Whether zero is allowed, and the unit named in the error message (default: non-negative, no unit).
 * @returns {number | undefined} The value, or undefined if it is not set.
 * @throws {ValueError} If the value is not a safe integer.
 * @throws {ValueError} If the value is negative, or zero when 'positive' is set.
 */
export function toIntegerOption (value, name, { positive = false, unit = '' } = {}) {
  if (value === undefined) return undefined
  if (!Number.isSafeInteger(value) || value < 0 || (positive && value === 0)) {
    throw new ValueError(`The '${name}' option must be a ${positive ? 'positive' : 'non-negative'} integer${unit}.`)
  }
  return value
}

/**
 * Parses the url of a service option and checks its protocol and that it has no credentials.
 *
 * @internal
 * @param {string} value - The configured url.
 * @param {string} name - The option name, for errors.
 * @param {boolean} httpsOnly - True if only https is allowed, false to also allow http.
 * @returns {URL} The parsed url.
 * @throws {ValueError} If the value is not a valid url of an allowed protocol.
 * @throws {ValueError} If the url contains credentials.
 */
export function parseServiceUrl (value, name, httpsOnly) {
  const invalid = `The '${name}' option must be a valid ${httpsOnly ? 'https' : 'http(s)'} url.`
  let url
  try {
    url = new URL(value)
  } catch {
    throw new ValueError(invalid)
  }

  if (url.protocol !== 'https:' && (httpsOnly || url.protocol !== 'http:')) throw new ValueError(invalid)
  if (url.username || url.password) throw new ValueError(`The '${name}' option must not contain credentials.`)
  return url
}

/**
 * Runs a lookup whose miss is a normal case, and maps the miss to undefined.
 *
 * @internal
 * @template T
 * @param {() => T} lookup - The lookup; it throws a NoSuchElementError when nothing matches.
 * @returns {T | undefined} The lookup's result, or undefined if nothing matched.
 */
export function findOptional (lookup) {
  try {
    return lookup()
  } catch (error) {
    if (error instanceof NoSuchElementError) return undefined
    throw error
  }
}
