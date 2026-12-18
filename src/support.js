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

// The support path of an uncertain outcome: what NEAR Intents support needs to find a swap, a
// shield or a spend, and a plain ticket body. Only public identifiers go in: never an API key, an
// access token, a quote or intent signature, or a balance. The module never sends anything to
// support itself.

import { asRecord, parseServiceUrl } from './utils.js'

/** @typedef {import('./near-intents-swidge-protocol.js').OneClickQuoteResponse} OneClickQuoteResponse */

/**
 * The NEAR Intents support page: the "Contact support" link of near.com. The default of the
 * 'supportUrl' option.
 */
export const NEAR_INTENTS_SUPPORT_URL = 'https://near.com/support'

/**
 * Returns the support page of the 'supportUrl' option: the configured url once it is checked
 * like the other service urls (https, no credentials), else the NEAR Intents support page.
 *
 * @internal
 * @param {string} [supportUrl] - The 'supportUrl' option (default: the NEAR Intents support page).
 * @returns {string} The support page, as configured.
 * @throws {ValueError} If 'supportUrl' is not a valid https url.
 * @throws {ValueError} If 'supportUrl' contains credentials.
 */
export function resolveSupportUrl (supportUrl) {
  if (supportUrl === undefined) return NEAR_INTENTS_SUPPORT_URL
  parseServiceUrl(supportUrl, 'supportUrl', true)
  return supportUrl
}

/**
 * The identifiers NEAR Intents support needs to find an operation. Public data only: never an API
 * key, an access token, a signature or a balance.
 *
 * @typedef {Object} SupportIds
 * @property {string} [swidgeId] - The swidge id: the deposit address, or '<address>#<memo>'.
 * @property {string} [depositAddress] - The 1Click deposit address of the quote.
 * @property {string} [depositMemo] - The deposit memo, if the quote had one.
 * @property {string[]} correlationIds - The 1Click correlation ids seen for the operation (quote, intent, submission, status), oldest first, without repeats.
 * @property {string} [quoteCorrelationId] - The 1Click correlation id of the quote, which identifies it.
 * @property {string} [ownerId] - The owner id of the NEAR Confidential Balance, for a shield or a spend.
 * @property {string[]} intentHashes - The hashes of the signed intents of the operation, if known.
 * @property {string[]} txHashes - The chain transaction hashes of the operation, if known (the deposit, and the ones 1Click reports).
 * @property {string} [rawStatus] - The last 1Click status, if one was read.
 * @property {string} [quoteTimestamp] - When 1Click issued the quote (ISO 8601).
 * @property {string} [quoteDeadline] - The deadline of the quote (ISO 8601).
 * @property {string} [intentDeadline] - The deadline of the signed intent, for a spend (RFC 3339 UTC).
 * @property {string} [statusUpdatedAt] - When 1Click last updated the status (ISO 8601), if one was read.
 * @property {string} reportedAt - When the module reported the uncertain outcome (ISO 8601).
 */

/**
 * What to give NEAR Intents support about an uncertain outcome.
 *
 * @typedef {Object} SupportInfo
 * @property {string} url - The support page to open a ticket at: the 'supportUrl' option (default: 'https://near.com/support').
 * @property {string} summary - What happened, in one sentence.
 * @property {SupportIds} ids - What support needs to find the operation.
 */

/**
 * An object that carries a support path: an error with an uncertain outcome, a 'failed' status or
 * a settlement wait that timed out.
 *
 * @typedef {Object} SupportDetails
 * @property {SupportInfo} support - The support page and the identifiers of the operation.
 * @property {() => string} supportText - Renders a plain ticket body from 'support'.
 */

/**
 * What the support identifiers are collected from.
 *
 * @internal
 * @typedef {Object} SupportSource
 * @property {string} [id] - The swidge id.
 * @property {unknown} [quoteResponse] - The quote of the operation, as far as it is known (untrusted data is accepted).
 * @property {unknown[]} [correlationIds] - Further correlation ids, oldest first; non-strings are skipped.
 * @property {unknown[]} [intentHashes] - The hashes of signed intents; non-strings are skipped.
 * @property {unknown[]} [txHashes] - Chain transaction hashes; non-strings are skipped.
 * @property {string} [intentDeadline] - The deadline of the signed intent.
 * @property {string} [rawStatus] - The last 1Click status.
 * @property {string} [statusUpdatedAt] - When 1Click last updated the status.
 */

/**
 * Returns a value of untrusted data if it is a non-empty string.
 *
 * @param {unknown} value - A field of a 1Click answer or of what the module knows about the operation.
 * @returns {string | undefined} The value if it is a non-empty string, else undefined.
 */
function text (value) {
  return typeof value === 'string' && value !== '' ? value : undefined
}

/**
 * Returns the non-empty strings of a list, without repeats, in order.
 *
 * @param {unknown[]} values - Ids collected from 1Click answers and the operation, oldest first; non-strings and empty strings are skipped.
 * @returns {string[]} The distinct non-empty strings.
 */
function distinct (values) {
  return [...new Set(values.map(text).filter(value => value !== undefined))]
}

/**
 * Collects the support identifiers of an operation from its quote and what is known about it.
 *
 * @internal
 * @param {SupportSource} source - The swidge id, the quote and the further ids.
 * @param {number} now - The current time (ms since epoch).
 * @returns {SupportIds} The identifiers found in the source and the quote, with 'reportedAt' set from 'now'.
 */
export function supportIds (source, now) {
  const response = asRecord(source.quoteResponse)
  const quote = asRecord(response.quote)
  const request = asRecord(response.quoteRequest)
  const id = text(source.id)
  const separator = id === undefined ? -1 : id.lastIndexOf('#')

  let ownerId
  if (request.depositType === 'CONFIDENTIAL_INTENTS') ownerId = text(request.refundTo)
  else if (request.recipientType === 'CONFIDENTIAL_INTENTS') ownerId = text(request.recipient)

  return {
    swidgeId: id,
    depositAddress: text(quote.depositAddress) ?? (separator === -1 ? id : id?.slice(0, separator)),
    depositMemo: text(quote.depositMemo) ?? (separator === -1 ? undefined : id?.slice(separator + 1)),
    correlationIds: distinct([response.correlationId, ...(source.correlationIds ?? [])]),
    quoteCorrelationId: text(response.correlationId),
    ownerId,
    intentHashes: distinct(source.intentHashes ?? []),
    txHashes: distinct(source.txHashes ?? []),
    rawStatus: text(source.rawStatus),
    quoteTimestamp: text(response.timestamp),
    quoteDeadline: text(quote.deadline),
    intentDeadline: text(source.intentDeadline),
    statusUpdatedAt: text(source.statusUpdatedAt),
    reportedAt: new Date(now).toISOString()
  }
}

/** The lines of a ticket body, by field of SupportIds. */
const LABELS = /** @type {const} */ ([
  ['swidgeId', 'Swidge id'],
  ['depositAddress', 'Deposit address'],
  ['depositMemo', 'Deposit memo'],
  ['quoteCorrelationId', 'Quote correlation id'],
  ['correlationIds', 'Correlation ids'],
  ['ownerId', 'NEAR Confidential Balance owner id'],
  ['intentHashes', 'Intent hashes'],
  ['txHashes', 'Transaction hashes'],
  ['rawStatus', 'Last 1Click status'],
  ['statusUpdatedAt', 'Status updated at'],
  ['quoteTimestamp', 'Quote issued at'],
  ['quoteDeadline', 'Quote deadline'],
  ['intentDeadline', 'Intent deadline'],
  ['reportedAt', 'Reported at']
])

/**
 * Renders a plain ticket body for NEAR Intents support.
 *
 * @internal
 * @param {SupportInfo} support - The support information.
 * @returns {string} The ticket body: the support page, the summary, then one line per known identifier.
 */
export function renderSupportText (support) {
  const lines = ['NEAR Intents support request (from @defuse-protocol/wdk-protocol-swidge-near-intents)', `Support page: ${support.url}`, '', support.summary, '']
  for (const [key, label] of LABELS) {
    const value = support.ids[key]
    if (Array.isArray(value) ? value.length > 0 : value !== undefined) {
      lines.push(`${label}: ${Array.isArray(value) ? value.join(', ') : value}`)
    }
  }
  return lines.join('\n')
}

/**
 * Sets the support path on an error or result: 'support' (enumerable) and 'supportText', a
 * non-enumerable method that renders it.
 *
 * @internal
 * @template {Object} T
 * @param {T} target - The error or result.
 * @param {string} summary - What happened, in one sentence.
 * @param {SupportIds} ids - The identifiers of the operation.
 * @param {string} url - The support page: the resolved 'supportUrl' option.
 * @returns {T & SupportDetails} The target, with the support path set.
 */
export function withSupport (target, summary, ids, url) {
  /** @type {SupportInfo} */
  const support = { url, summary, ids }
  Object.defineProperty(target, 'support', { value: support, enumerable: true, writable: true, configurable: true })
  Object.defineProperty(target, 'supportText', { value: () => renderSupportText(support), enumerable: false, writable: true, configurable: true })
  return /** @type {T & SupportDetails} */ (target)
}

/**
 * The sentence an uncertain outcome ends with: check again, then open a ticket.
 *
 * @internal
 * @param {string} checks - How to check again, e.g. "waitForConfidentialSettlement(error) or getSwidgeStatus('<id>')".
 * @param {string} holder - The expression the caller calls supportText on, e.g. 'error'.
 * @param {string} url - The support page: the resolved 'supportUrl' option.
 * @returns {string} The sentence, with a leading space.
 */
export function supportHint (checks, holder, url) {
  return ` Check again with ${checks}; if it is still unresolved, open a ticket at ${url} with the text of ${holder}.supportText().`
}
