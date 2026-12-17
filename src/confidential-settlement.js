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

// 1Click GET /v0/status answers HTTP 404 for the deposit address of every confidential quote
// (live, mainnet, 2026-12-17: a shield that was credited and a spend that submit-intent took
// with HTTP 201). The only signal the module has is the owner's NEAR Confidential Balance: these
// helpers read what a shield or spend must change in it, from the verified quote of the result,
// and compare two balance reads. They only read; nothing is quoted, signed or sent.

import { ValueError } from '@tetherto/wdk-wallet/protocols'

import { CONFIDENTIAL_INTENTS_TYPE } from './confidential-shield.js'

/** @typedef {import('./near-intents-swidge-protocol.js').ConfidentialBalanceEntry} ConfidentialBalanceEntry */
/** @typedef {import('./near-intents-swidge-protocol.js').ConfidentialOperation} ConfidentialOperation */
/** @typedef {import('./near-intents-swidge-protocol.js').ConfidentialBalanceChange} ConfidentialBalanceChange */
/** @typedef {import('./near-intents-swidge-protocol.js').OneClickQuoteResponse} OneClickQuoteResponse */

/**
 * What a shield or spend must change in the owner's NEAR Confidential Balance.
 *
 * @internal
 * @typedef {Object} SettlementPlan
 * @property {ConfidentialOperation} operation - The kind of operation.
 * @property {{ token: string, amount: bigint, partial: boolean } | undefined} debit - The token and amount the balance must lose (spends); with 'partial' (exact-out), any loss counts.
 * @property {{ token: string, amount: bigint } | undefined} credit - The token and min. amount the balance must gain (a shield or a private swap).
 */

/**
 * The changes seen between two balance reads, and whether they settle the operation.
 *
 * @internal
 * @typedef {Object} SettlementObservation
 * @property {boolean} settled - True if every expected change is seen.
 * @property {ConfidentialBalanceChange | undefined} debit - The expected and observed debit, for a spend.
 * @property {ConfidentialBalanceChange | undefined} credit - The expected min. and observed credit, for a shield or a private swap.
 */

/**
 * Returns the amount of a token in a balance read, 0 if the read does not list it.
 *
 * @internal
 * @param {ConfidentialBalanceEntry[]} entries - A balance read.
 * @param {string} token - The 1Click asset id.
 * @returns {bigint} The amount held, in base units.
 */
export function heldIn (entries, token) {
  let total = 0n
  for (const entry of entries) {
    if (entry.token === token) total += entry.amount
  }
  return total
}

/**
 * Returns the entries of a balance read for the given tokens, one per token (amount 0 if the
 * read does not list it): the snapshot a spend result keeps, without the rest of the balance.
 *
 * @internal
 * @param {ConfidentialBalanceEntry[]} entries - A balance read.
 * @param {string[]} tokens - The 1Click asset ids to keep.
 * @returns {ConfidentialBalanceEntry[]} One entry per distinct token.
 */
export function balanceSnapshot (entries, tokens) {
  return [...new Set(tokens)].map(token => ({ token, amount: heldIn(entries, token) }))
}

/**
 * Reads what a shield or spend must change in the NEAR Confidential Balance of the owner, from
 * the verified quote of its result.
 *
 * - shield (deposit from a chain, recipient type CONFIDENTIAL_INTENTS, the owner as recipient):
 *   a credit of at least the quote's 'minAmountOut' of the destination asset;
 * - private swap (deposit and recipient type CONFIDENTIAL_INTENTS, the owner as recipient): a
 *   debit of the quote's 'amountIn' of the origin asset and that credit;
 * - private send (recipient another owner) and withdraw (recipient type DESTINATION_CHAIN): the
 *   debit only; the recipient's credit or the on-chain arrival is the caller's to check.
 *
 * An exact-out spend may get part of its input back as a refund, so its debit counts once some
 * of the origin asset left the balance (the quoted input stays the expected amount).
 *
 * @internal
 * @param {OneClickQuoteResponse} quoteResponse - The verified quote of the shield or spend.
 * @param {string} ownerId - The owner id of the bound account.
 * @returns {SettlementPlan} The expected changes.
 * @throws {ValueError} If the quote is not a shield or spend.
 * @throws {ValueError} If the quote is a shield into another owner's balance, or a spend from another owner's balance.
 */
export function planSettlement (quoteResponse, ownerId) {
  const request = quoteResponse.quoteRequest
  const quote = quoteResponse.quote
  const owner = ownerId.toLowerCase()
  const toOwner = request.recipientType === CONFIDENTIAL_INTENTS_TYPE && request.recipient.toLowerCase() === owner
  const credit = { token: request.destinationAsset, amount: BigInt(quote.minAmountOut) }

  if (request.depositType !== CONFIDENTIAL_INTENTS_TYPE) {
    if (request.recipientType !== CONFIDENTIAL_INTENTS_TYPE) {
      throw new ValueError('The result is not a shield or a spend of a NEAR Confidential Balance: follow it with waitForCompletion().')
    }
    if (!toOwner) {
      throw new ValueError(`The shield credits the NEAR Confidential Balance of '${request.recipient}', not of the bound account '${owner}': only its owner can read it.`)
    }
    return { operation: 'shield', debit: undefined, credit }
  }

  if (request.refundTo.toLowerCase() !== owner) {
    throw new ValueError(`The spend comes from the NEAR Confidential Balance of '${request.refundTo}', not of the bound account '${owner}': only its owner can read it.`)
  }

  // An exact-out spend may get the unused part of its input back: any debit counts.
  const debit = { token: request.originAsset, amount: BigInt(quote.amountIn), partial: request.swapType === 'EXACT_OUTPUT' }
  if (toOwner) return { operation: 'private-swap', debit, credit }
  return {
    operation: request.recipientType === CONFIDENTIAL_INTENTS_TYPE ? 'private-send' : 'withdraw',
    debit,
    credit: undefined
  }
}

/**
 * Compares a balance read with the read from before the operation.
 *
 * @internal
 * @param {SettlementPlan} plan - The expected changes.
 * @param {ConfidentialBalanceEntry[]} before - The read from before the operation.
 * @param {ConfidentialBalanceEntry[]} after - The latest read.
 * @returns {SettlementObservation} The observed changes, and whether they settle the operation.
 */
export function observeSettlement (plan, before, after) {
  const debit = plan.debit && {
    token: plan.debit.token,
    expected: plan.debit.amount,
    observed: heldIn(before, plan.debit.token) - heldIn(after, plan.debit.token)
  }
  const credit = plan.credit && {
    token: plan.credit.token,
    expected: plan.credit.amount,
    observed: heldIn(after, plan.credit.token) - heldIn(before, plan.credit.token)
  }

  const debited = debit === undefined ||
    (plan.debit?.partial ? debit.observed > 0n : debit.observed >= debit.expected)
  const settled = debited &&
    (credit === undefined || credit.observed >= credit.expected)

  return { settled, debit, credit }
}
