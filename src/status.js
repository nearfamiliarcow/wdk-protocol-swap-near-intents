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

import { MS_PER_SECOND } from './constants.js'
import { isIntegerString } from './quote-verification.js'
import { asRecord, correlationIdOf } from './utils.js'
import { supportIds, withSupport } from './support.js'

/** @typedef {import('@tetherto/wdk-wallet/protocols').SwidgeStatus} SwidgeStatus */
/** @typedef {import('@tetherto/wdk-wallet/protocols').SwidgeTransaction} SwidgeTransaction */

/** @typedef {import('./near-intents-swidge-protocol.js').NearIntentsSwidgeStatusResult} NearIntentsSwidgeStatusResult */
/** @typedef {import('./near-intents-swidge-protocol.js').NearIntentsSwapType} NearIntentsSwapType */
/** @typedef {import('./one-click-client.js').OneClickStatusResponse} OneClickStatusResponse */

/**
 * The swidge a status belongs to, and the chains its transactions are labelled with.
 *
 * @internal
 * @typedef {Object} StatusTarget
 * @property {string} depositAddress - The 1Click deposit address.
 * @property {string} [depositMemo] - The deposit memo, if the quote had one.
 * @property {string | number} [fromChain] - The chain of the source transactions, if known.
 * @property {string | number} [toChain] - The chain of the destination transactions, if known.
 * @property {string} supportUrl - The support page of a 'failed' status: the resolved 'supportUrl' option.
 */

/** The 1Click statuses with a fixed WDK status (PENDING_DEPOSIT depends on the deadline). */
const STATUS_MAP = new Map([
  ['KNOWN_DEPOSIT_TX', 'pending'],
  ['PROCESSING', 'pending'],
  ['INCOMPLETE_DEPOSIT', 'action-required'],
  ['SUCCESS', 'completed'],
  ['REFUNDED', 'refunded'],
  ['FAILED', 'failed']
])

/** The swap types a status may report. */
const SWAP_TYPES = ['EXACT_INPUT', 'EXACT_OUTPUT', 'FLEX_INPUT']

/**
 * Converts an integer string of a 1Click response to a bigint.
 *
 * @param {unknown} value - An amount field of the status response, expected to be an integer string.
 * @returns {bigint | undefined} The amount, or undefined if the value is not an integer string.
 */
function toAmount (value) {
  return isIntegerString(value) ? BigInt(value) : undefined
}

/**
 * Lists the transaction hashes of a 1Click status as swidge transactions.
 *
 * @param {unknown} hashes - The 'originChainTxHashes' or 'destinationChainTxHashes' of the status.
 * @param {string | number | undefined} chain - The chain to label them with, if known.
 * @param {'source' | 'destination'} type - The role of the transactions.
 * @returns {SwidgeTransaction[]} The transactions with a string hash.
 */
function toTransactions (hashes, chain, type) {
  if (!Array.isArray(hashes)) return []
  return hashes.filter(tx => typeof tx?.hash === 'string').map(tx => ({ hash: tx.hash, chain, type }))
}

/**
 * Maps a 1Click status response (GET /v0/status) to a swidge status. PENDING_DEPOSIT past the
 * quote deadline is 'expired' with 'derived: true'; unknown statuses are 'pending'.
 *
 * @internal
 * @param {OneClickStatusResponse} response - The status response, with a string 'status'.
 * @param {StatusTarget} target - The swidge and the chains to label its transactions with.
 * @param {number} now - The current time (ms since epoch).
 * @returns {NearIntentsSwidgeStatusResult} The WDK swidge status, with the raw 1Click status and the NEAR Intents specific fields.
 */
export function toStatusResult (response, { depositAddress, depositMemo, fromChain, toChain, supportUrl }, now) {
  const rawStatus = response.status
  const quoteResponse = asRecord(response.quoteResponse)
  const quote = asRecord(quoteResponse.quote)
  const quoteRequest = asRecord(quoteResponse.quoteRequest)
  const details = asRecord(response.swapDetails)
  const deadlineMs = Date.parse(/** @type {string} */ (quote.deadline))

  /** @type {SwidgeStatus} */
  const status = rawStatus === 'PENDING_DEPOSIT'
    ? (Number.isFinite(deadlineMs) && now > deadlineMs ? 'expired' : 'pending')
    : /** @type {SwidgeStatus} */ (STATUS_MAP.get(rawStatus) ?? 'pending')

  const swapType = SWAP_TYPES.includes(/** @type {string} */ (quoteRequest.swapType))
    ? /** @type {NearIntentsSwapType} */ (quoteRequest.swapType)
    : undefined
  const minAmountIn = toAmount(quote.minAmountIn)
  const deposited = toAmount(details.depositedAmount)

  /** @type {NearIntentsSwidgeStatusResult} */
  const result = {
    status,
    transactions: [
      ...toTransactions(details.originChainTxHashes, fromChain, 'source'),
      ...toTransactions(details.destinationChainTxHashes, toChain, 'destination')
    ],
    rawStatus,
    updatedAt: typeof response.updatedAt === 'string' ? response.updatedAt : undefined,
    correlationId: correlationIdOf(response),
    swapType,
    minAmountIn,
    depositedAmount: deposited,
    refundedAmount: toAmount(details.refundedAmount),
    refundReason: typeof details.refundReason === 'string' ? details.refundReason : undefined
  }

  // FLEX_INPUT: deposits from minAmountIn up are swapped; a total below it is refunded.
  if (status === 'refunded' && swapType === 'FLEX_INPUT' && result.refundReason === undefined &&
    minAmountIn !== undefined && deposited !== undefined && deposited < minAmountIn) {
    result.refundReason = 'DEPOSIT_BELOW_MIN_AMOUNT_IN'
  }

  // Not a 1Click status: derived here from PENDING_DEPOSIT and the quote deadline.
  if (status === 'expired') result.derived = true

  // 1Click handles FAILED swaps by hand: give the caller what support needs.
  if (status === 'failed') {
    const id = depositMemo === undefined ? depositAddress : `${depositAddress}#${depositMemo}`
    const hashes = [details.originChainTxHashes, details.destinationChainTxHashes].flatMap(list => Array.isArray(list) ? list.map(tx => asRecord(tx).hash) : [])
    withSupport(result, `1Click reports the swidge '${id}' as FAILED.`, supportIds({
      id,
      quoteResponse,
      correlationIds: [response.correlationId],
      intentHashes: Array.isArray(details.intentHashes) ? details.intentHashes : [],
      txHashes: [...hashes, ...(Array.isArray(details.nearTxHashes) ? details.nearTxHashes : [])],
      rawStatus,
      statusUpdatedAt: result.updatedAt
    }, now), supportUrl)
  }

  if (status === 'action-required') {
    // EXACT_INPUT needs the full amountIn; EXACT_OUTPUT and FLEX_INPUT need minAmountIn.
    const required = swapType === 'EXACT_INPUT' || minAmountIn === undefined ? toAmount(quote.amountIn) : minAmountIn
    const requiredAmount = required ?? 0n
    const depositedAmount = deposited ?? 0n

    result.actionRequired = {
      reason: 'INCOMPLETE_DEPOSIT',
      requiredAmount,
      depositedAmount,
      shortfall: requiredAmount > depositedAmount ? requiredAmount - depositedAmount : 0n,
      deadline: Number.isFinite(deadlineMs) ? Math.floor(deadlineMs / MS_PER_SECOND) : undefined,
      depositAddress,
      depositMemo
    }
  }

  return result
}
