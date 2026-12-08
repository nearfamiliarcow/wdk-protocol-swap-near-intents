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

/**
 * @typedef {Object} AppFee
 * @property {string} recipient - The NEAR Intents account that receives the fee.
 * @property {number} fee - The fee, in basis points of the input amount.
 */

/** The referral tag sent when no app name is configured. */
export const BASE_REFERRAL = 'tether-wdk'

/** Placeholder app name used in examples and `.env.example`; treated as unset. */
export const APP_NAME_PLACEHOLDER = 'your-app-name'

/** Max. length of the normalised app name, so that `<appName>-tether-wdk` fits in 57 characters. */
export const MAX_APP_NAME_LENGTH = 46

/**
 * Max. total fee of a 1Click quote, in basis points: the app fees plus 1Click's share, after
 * 1Click adds it (docs, 1Click API > Fee config: "the combined total cannot exceed 500 bps").
 */
export const MAX_TOTAL_FEE_BPS = 500

/** The fee 1Click adds on top of the app fees when no API key is used (docs: "your fee plus 25 bps"). */
export const KEYLESS_ONE_CLICK_FEE_BPS = 25

/**
 * Max. total of all app fees in pure keyless mode: 500 - 25 = 475 bps (docs: 480 bps without
 * an API key is rejected, 480 + 25 = 505).
 */
export const MAX_KEYLESS_APP_FEE_BPS = MAX_TOTAL_FEE_BPS - KEYLESS_ONE_CLICK_FEE_BPS

/**
 * Max. total of all app fees on an authenticated path. With an API key 1Click's share is a
 * split of the app fee (50/50 by default, at least 20 bps for 1Click), not an addition, so the
 * local check stays at 500 bps; 1Click enforces the exact limit and a rejection maps to a ValueError.
 */
export const MAX_AUTHENTICATED_APP_FEE_BPS = MAX_TOTAL_FEE_BPS

/** Format of a valid 1Click referral: lowercase letters and digits, joined by single '-', '_' or '.'. */
export const REFERRAL_PATTERN = /^[a-z0-9]+(?:[-_.][a-z0-9]+)*$/

/**
 * Normalises an app name for use in the referral tag: lowercase, every character other than
 * a-z, 0-9, '-', '_' and '.' becomes '-', runs of separators collapse to one, leading and
 * trailing separators are dropped, and the result is cut to 46 characters.
 *
 * @param {string} appName - The app name.
 * @returns {string} The normalised app name.
 * @throws {ValueError} If the app name is not a string, or nothing valid is left after normalising.
 */
export function normalizeAppName (appName) {
  if (typeof appName !== 'string') {
    throw new ValueError("The 'appName' option must be a string.")
  }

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
 * Builds the 1Click referral tag (D4): 'tether-wdk', or '<appName>-tether-wdk' when an app
 * name is configured. `undefined`, `null` and the placeholder 'your-app-name' mean unset.
 *
 * @param {string | null} [appName] - The app name.
 * @returns {string} The referral tag.
 * @throws {ValueError} If the app name has no valid characters.
 */
export function buildReferral (appName) {
  if (appName === undefined || appName === null || appName === APP_NAME_PLACEHOLDER) {
    return BASE_REFERRAL
  }

  const referral = `${normalizeAppName(appName)}-${BASE_REFERRAL}`

  /* istanbul ignore next: guaranteed by normalizeAppName */
  if (!REFERRAL_PATTERN.test(referral) || referral.length > 57) {
    throw new ValueError(`The 'appName' option '${appName}' cannot form a valid referral.`)
  }

  return referral
}

/**
 * Validates the app fees (K6): integer basis points, non-empty recipients, and a total within
 * 1Click's 500 bps cap. In pure keyless mode 1Click adds 25 bps on top, so the app fees may total
 * at most 475 bps; on an authenticated path (API key, proxy or quote provider; a custom fetch
 * alone is keyless) the local limit is 500 bps.
 *
 * @param {unknown} appFees - The app fees.
 * @param {{ authenticated?: boolean }} [options] - authenticated: true if an authenticated path is configured (default false, the stricter keyless limit).
 * @returns {AppFee[] | undefined} A normalised copy of the app fees, or undefined if none are set.
 * @throws {ValueError} If the app fees are invalid.
 */
export function validateAppFees (appFees, { authenticated = false } = {}) {
  if (appFees === undefined || appFees === null) return undefined

  if (!Array.isArray(appFees)) {
    throw new ValueError("The 'appFees' option must be an array of { recipient, fee }.")
  }

  let total = 0

  const result = appFees.map((entry, index) => {
    const recipient = entry?.recipient
    const fee = entry?.fee

    if (typeof recipient !== 'string' || recipient.trim() === '') {
      throw new ValueError(`appFees[${index}].recipient must be a non-empty string.`)
    }

    if (!Number.isInteger(fee) || fee < 0) {
      throw new ValueError(`appFees[${index}].fee must be a non-negative integer (basis points).`)
    }

    total += fee

    return { recipient: recipient.trim(), fee }
  })

  if (authenticated && total > MAX_AUTHENTICATED_APP_FEE_BPS) {
    throw new ValueError(`The total of 'appFees' is ${total} bps; 1Click allows at most ${MAX_TOTAL_FEE_BPS} bps in total.`)
  }

  if (!authenticated && total > MAX_KEYLESS_APP_FEE_BPS) {
    throw new ValueError(`The total of 'appFees' is ${total} bps; without an API key 1Click adds ${KEYLESS_ONE_CLICK_FEE_BPS} bps ` +
      `and caps the total at ${MAX_TOTAL_FEE_BPS} bps, so app fees may total at most ${MAX_KEYLESS_APP_FEE_BPS} bps.`)
  }

  return result.length > 0 ? result : undefined
}
