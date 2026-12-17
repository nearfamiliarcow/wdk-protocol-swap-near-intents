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

// Shielding into a NEAR Confidential Balance: a 1Click quote from an origin chain
// (depositType ORIGIN_CHAIN) to the owner's NEAR Confidential Balance (recipientType
// CONFIDENTIAL_INTENTS, recipient = the owner id). The deposit is a normal chain send; nothing is
// signed for the balance. These checks run before any request.

import { ReadOnlyAccountRequiredError, ValueError } from '@tetherto/wdk-wallet/protocols'

import { ConfidentialSwapError, ConfidentialSwapErrorReason } from './errors.js'
import { getOwner, getSigningStandard, hasSigningStandard } from './confidential-signers.js'
import { asRecord, correlationIdOf } from './utils.js'

/** @typedef {import('@tetherto/wdk-wallet').IWalletAccountReadOnly} IWalletAccountReadOnly */

/** @typedef {import('./near-intents-swidge-protocol.js').QuoteProvider} QuoteProvider */
/** @typedef {import('./confidential-signers.js').ConfidentialOwner} ConfidentialOwner */

/**
 * The 1Click deposit, refund and recipient type of a NEAR Confidential Balance: the recipient
 * type of a quote that delivers into one, the deposit and refund type of a quote that spends
 * from one.
 *
 * @internal
 * @type {'CONFIDENTIAL_INTENTS'}
 */
export const CONFIDENTIAL_INTENTS_TYPE = 'CONFIDENTIAL_INTENTS'

/**
 * The setup a shield quote needs: how quotes reach 1Click.
 *
 * @internal
 * @typedef {Object} ShieldSetup
 * @property {boolean} authenticated - True if 'apiKey', 'baseUrl' or 'quoteProvider' is configured.
 * @property {QuoteProvider | undefined} quoteProvider - The configured quote provider, if any.
 */

/**
 * The swidge options a shield refuses, as far as the shield checks read them.
 *
 * @internal
 * @typedef {Object} ShieldOptionFields
 * @property {number | bigint} [toTokenAmount] - The exact-out amount, refused for a shield.
 * @property {string} [swapType] - The swap type; only 'EXACT_INPUT' is accepted.
 * @property {boolean} [confidential] - The confidentiality choice; false is refused.
 */

/**
 * Refuses a shield or a spend the configured setup cannot quote: a 'quoteProvider' cannot carry
 * the session token, and keyless 1Click quotes are public only.
 *
 * @internal
 * @param {ShieldSetup} setup - The authentication state and the quote provider of the protocol.
 * @param {string} method - The calling public method, named in the errors.
 * @param {'shield into' | 'spend from'} action - What the method does with the balance, named in the errors.
 * @returns {void} Nothing; returns if the setup can quote a shield or a spend.
 * @throws {ConfidentialSwapError} If a 'quoteProvider' is configured (reason CONFIDENTIAL_QUOTE_PROVIDER_UNSUPPORTED).
 * @throws {ConfidentialSwapError} If neither 'apiKey' nor 'baseUrl' is configured (reason CONFIDENTIAL_AUTHENTICATION_REQUIRED).
 */
export function checkShieldSetup ({ authenticated, quoteProvider }, method, action) {
  if (quoteProvider !== undefined) {
    throw new ConfidentialSwapError(`${method}() cannot ${action} a NEAR Confidential Balance with a 'quoteProvider': the session token is never handed to it. Configure 'apiKey' or a 'baseUrl' proxy instead. Nothing was sent.`, {
      reason: ConfidentialSwapErrorReason.QUOTE_PROVIDER_UNSUPPORTED
    })
  }

  if (!authenticated) {
    throw new ConfidentialSwapError(`${method}() needs a 1Click partner key to ${action} a NEAR Confidential Balance: configure 'apiKey', or a 'baseUrl' proxy that adds one. Nothing was sent.`, {
      reason: ConfidentialSwapErrorReason.AUTHENTICATION_REQUIRED
    })
  }
}

/**
 * Refuses the swidge options a shield cannot use: 1Click delivers into a NEAR Confidential
 * Balance only for EXACT_INPUT swaps, and a shield is always confidential.
 *
 * @internal
 * @param {ShieldOptionFields} options - The swidge options of the shield.
 * @returns {void} Nothing; returns if the options fit a shield.
 * @throws {ValueError} If 'toTokenAmount' is set.
 * @throws {ValueError} If 'swapType' is set to a value other than 'EXACT_INPUT'.
 * @throws {ValueError} If 'confidential' is false.
 */
export function checkShieldOptions (options) {
  if (options.toTokenAmount !== undefined) {
    throw new ValueError("A shield into a NEAR Confidential Balance is exact-in: use 'fromTokenAmount' or 'useMaxAmount', not 'toTokenAmount'.")
  }

  if (options.swapType !== undefined && options.swapType !== 'EXACT_INPUT') {
    throw new ValueError(`A shield into a NEAR Confidential Balance supports only the swap type 'EXACT_INPUT', not '${options.swapType}'.`)
  }

  if (options.confidential === false) {
    throw new ValueError("A shield into a NEAR Confidential Balance is always confidential: remove 'confidential: false'.")
  }
}

/**
 * Returns the NEAR Confidential Balance owner of the bound account, for a quote or swidge that
 * shields into or spends from its balance.
 *
 * @internal
 * @param {IWalletAccountReadOnly | undefined} account - The bound account, if any.
 * @param {string} method - The calling public method, named in the errors.
 * @param {'shield into' | 'spend from'} action - What the method does with the balance, named in the errors.
 * @returns {Promise<ConfidentialOwner>} The owner: signing standard, address and owner id.
 * @throws {ReadOnlyAccountRequiredError} If no account is bound.
 * @throws {ConfidentialSwapError} If the account has no NEAR Confidential Balance signing standard (reason CONFIDENTIAL_OWNER_UNSUPPORTED).
 */
export async function getBalanceOwner (account, method, action) {
  if (account === undefined) {
    throw new ReadOnlyAccountRequiredError(`${method}() requires a wallet account to ${action} its NEAR Confidential Balance.`)
  }

  if (!hasSigningStandard(account)) {
    throw new ConfidentialSwapError('This account has no NEAR Confidential Balance: only EVM, Solana and Tron accounts can own one. Nothing was sent.', {
      reason: ConfidentialSwapErrorReason.OWNER_UNSUPPORTED
    })
  }

  return getOwner(account, getSigningStandard(account, method))
}

/**
 * Returns the owner id a shield delivers to: the NEAR Confidential Balance of the bound account.
 *
 * @internal
 * @param {IWalletAccountReadOnly | undefined} account - The bound account, if any.
 * @param {string | undefined} recipient - The 'recipient' option, if set; it must be the owner id.
 * @param {string} method - The calling public method, named in the errors.
 * @returns {Promise<string>} The owner id of the bound account.
 * @throws {ReadOnlyAccountRequiredError} If no account is bound.
 * @throws {ConfidentialSwapError} If the account has no NEAR Confidential Balance signing standard (reason CONFIDENTIAL_OWNER_UNSUPPORTED).
 * @throws {ValueError} If 'recipient' is set to another id than the owner id.
 */
export async function getShieldRecipient (account, recipient, method) {
  const { accountId } = await getBalanceOwner(account, method, 'shield into')
  return checkShieldRecipient(accountId, recipient)
}

/**
 * Returns the owner id a shield delivers to, once the 'recipient' option is checked against it.
 *
 * @internal
 * @param {string} accountId - The owner id of the balance the shield delivers into.
 * @param {string | undefined} recipient - The 'recipient' option, if set; it must be the owner id.
 * @returns {string} The owner id.
 * @throws {ValueError} If 'recipient' is set to another id than the owner id.
 */
export function checkShieldRecipient (accountId, recipient) {
  if (recipient !== undefined && recipient.toLowerCase() !== accountId) {
    throw new ValueError(`A shield delivers into the account's own NEAR Confidential Balance ('${accountId}'): remove the 'recipient' option '${recipient}'.`)
  }

  return accountId
}

/**
 * Maps a 1Click refusal of a shield quote that asks for user authentication to a
 * ConfidentialSwapError with reason 'CONFIDENTIAL_SESSION_REQUIRED': HTTP 401 or 403, or an
 * authentication message, about confidential or user authentication. The quote is never
 * retried.
 *
 * @internal
 * @param {unknown} error - The error of POST /v0/quote.
 * @param {boolean} sentSession - True if the quote carried the account's session token.
 * @returns {ConfidentialSwapError | undefined} The mapped error, with the request details and the original as 'cause', or undefined if the error is not about authentication.
 */
export function mapShieldRejection (error, sentSession) {
  const source = asRecord(error)
  const message = typeof source.apiMessage === 'string' ? source.apiMessage : ''
  const status = typeof source.status === 'number' ? source.status : undefined
  const authRequired = /confidential|user authentication/i.test(message) &&
    (status === 401 || status === 403 || /authenticat|unauthori[sz]ed/i.test(message))
  if (!authRequired) return undefined

  const correlationId = correlationIdOf(error)
  const correlation = correlationId !== undefined ? ` (correlationId: ${correlationId})` : ''
  const action = sentSession
    ? 'did not accept the session of this account: call authenticateConfidentialBalance() again'
    : 'requires a session for this account: call authenticateConfidentialBalance() first'

  const mapped = new ConfidentialSwapError(`1Click ${action}, then quote again (${message})${correlation}. Nothing was sent.`, {
    reason: ConfidentialSwapErrorReason.SESSION_REQUIRED, cause: error
  })

  const target = /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (mapped))
  for (const key of ['method', 'path', 'status', 'correlationId', 'body', 'apiMessage']) {
    if (source[key] !== undefined) target[key] = source[key]
  }
  return mapped
}
