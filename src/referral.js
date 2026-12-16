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

import { ValueError } from '@tetherto/wdk-wallet/protocols'

/** @typedef {import('./near-intents-swidge-protocol.js').AppFee} AppFee */
/** @typedef {import('./near-intents-swidge-protocol.js').AppFeeOption} AppFeeOption */

/**
 * The referral tag sent when no app name is configured.
 *
 * @internal
 */
export const BASE_REFERRAL = 'tether-wdk'

/**
 * Placeholder app name used in examples and `.env.example`; treated as unset.
 *
 * @internal
 */
export const APP_NAME_PLACEHOLDER = 'your-app-name'

/**
 * Max. length of the normalised app name, so that `<appName>-tether-wdk` fits in 57 characters.
 *
 * @internal
 */
export const MAX_APP_NAME_LENGTH = 46

/**
 * Max. total of all app fees on an authenticated path, in basis points.
 *
 * @internal
 */
export const MAX_TOTAL_FEE_BPS = 500

/**
 * Max. total of all app fees in keyless mode, in basis points.
 *
 * @internal
 */
export const MAX_KEYLESS_APP_FEE_BPS = 475

/**
 * Normalises an app name for use in the referral tag: lowercase, every character other than
 * a-z, 0-9, '-', '_' and '.' becomes '-', runs of separators collapse to one, leading and
 * trailing separators are dropped, and the result is cut to 46 characters.
 *
 * @internal
 * @param {string} appName - The app name as configured.
 * @returns {string} The normalised app name (1-46 characters).
 * @throws {ValueError} If nothing valid is left after normalising.
 */
export function normalizeAppName (appName) {
  const trimSeparators = (value) => value.replace(/^[-_.]+|[-_.]+$/g, '')

  let name = appName.toLowerCase()
    .replace(/[^a-z0-9._-]/g, '-')
    .replace(/[-_.]{2,}/g, (run) => run.includes('-') ? '-' : run[0])

  name = trimSeparators(name)
  name = trimSeparators(name.slice(0, MAX_APP_NAME_LENGTH))

  if (name === '') {
    throw new ValueError(`The 'appName' option '${appName}' has no valid characters (use letters and digits).`)
  }

  return name
}

/**
 * Builds the 1Click referral tag: 'tether-wdk', or '<appName>-tether-wdk' with the normalised
 * app name when one is configured. `undefined` and the placeholder 'your-app-name' mean unset.
 *
 * @internal
 * @param {string} [appName] - The app name as configured.
 * @returns {string} The referral tag to send with quote requests.
 * @throws {ValueError} If the app name has no valid characters.
 */
export function buildReferral (appName) {
  if (appName === undefined || appName === APP_NAME_PLACEHOLDER) {
    return BASE_REFERRAL
  }

  return `${normalizeAppName(appName)}-${BASE_REFERRAL}`
}

/**
 * Validates the app fees: integer basis points, non-empty recipients, and a total of at most
 * 475 bps keyless or 500 bps on an authenticated path (API key, proxy or quote provider; a
 * custom fetch alone is keyless). Fees given as bigints are converted to numbers and recipients
 * are trimmed.
 *
 * @internal
 * @param {AppFeeOption[] | undefined} appFees - The app fees as configured, or undefined if none are configured.
 * @param {boolean} authenticated - True if an authenticated path is configured (500 bps limit), false for the stricter keyless limit (475 bps).
 * @returns {AppFee[] | undefined} A normalised copy of the app fees, or undefined if none are set.
 * @throws {ValueError} If a recipient is empty.
 * @throws {ValueError} If a fee is not a non-negative integer.
 * @throws {ValueError} If the total exceeds the limit.
 */
export function validateAppFees (appFees, authenticated) {
  if (appFees === undefined) return undefined

  let total = 0

  const result = appFees.map(({ recipient, fee: feeOption }, index) => {
    if (recipient.trim() === '') {
      throw new ValueError(`appFees[${index}].recipient must not be empty.`)
    }

    const fee = typeof feeOption === 'bigint' ? Number(feeOption) : feeOption

    if (!Number.isSafeInteger(fee) || fee < 0) {
      throw new ValueError(`appFees[${index}].fee must be a non-negative integer (basis points).`)
    }

    total += fee

    return { recipient: recipient.trim(), fee }
  })

  const limit = authenticated ? MAX_TOTAL_FEE_BPS : MAX_KEYLESS_APP_FEE_BPS
  if (total > limit) {
    throw new ValueError(`The total of 'appFees' is ${total} bps; the module allows at most ${limit} bps ${authenticated ? 'with a key' : 'keyless'}.`)
  }

  return result.length > 0 ? result : undefined
}
