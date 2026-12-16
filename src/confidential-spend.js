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

// Spending from a NEAR Confidential Balance: a 1Click quote whose deposit comes from the balance
// (depositType CONFIDENTIAL_INTENTS, refunds back into it), executed as a signed intent instead
// of a chain transaction. The flow after the live quote: 1Click generates the intent (a transfer
// of the quoted input to the deposit address), the module verifies it (confidential-intent.js),
// the account signs the exact payload string with `account.sign`, and the signed intent is
// submitted once. Nothing here is retried.

import { ProviderError, SwidgeError, SwidgeErrorReason, ValueError } from '@tetherto/wdk-wallet/protocols'
import { DisposalError } from '@tetherto/wdk-wallet'

import {
  ConfidentialSwapError,
  ConfidentialSwapErrorReason,
  NearIntentsErrorReason,
  OneClickApiError,
  OneClickRequestError,
  copyApiDetails
} from './errors.js'
import { verifyConfidentialIntent } from './confidential-intent.js'
import { signPayload } from './confidential-signers.js'
import { dropIfDisposed } from './confidential-session.js'
import { errorMessage } from './utils.js'

/** @typedef {import('@tetherto/wdk-wallet').IWalletAccount} IWalletAccount */

/** @typedef {import('./near-intents-swidge-protocol.js').ConfidentialBalanceEntry} ConfidentialBalanceEntry */
/** @typedef {import('./near-intents-swidge-protocol.js').OneClickQuoteResponse} OneClickQuoteResponse */
/** @typedef {import('./one-click-client.js').default} OneClickClient */
/** @typedef {import('./one-click-client.js').OneClickToken} OneClickToken */
/** @typedef {import('./confidential-signers.js').ConfidentialOwner} ConfidentialOwner */
/** @typedef {import('./errors.js').IntentErrorDetails} IntentErrorDetails */

/**
 * The swidge options a spend from a NEAR Confidential Balance refuses or requires, as far as the
 * spend checks read them.
 *
 * @internal
 * @typedef {Object} SpendOptionFields
 * @property {number | bigint} [toTokenAmount] - The exact-out amount, refused for a spend.
 * @property {boolean} [useMaxAmount] - The max. send flag, refused for a spend.
 * @property {string} [swapType] - The swap type; only 'EXACT_INPUT' is accepted.
 * @property {boolean} [confidential] - The confidentiality choice; false is refused.
 * @property {string | number} [fromChain] - The source chain, refused: the balance is the source.
 * @property {string} [refundAddress] - The refund address, refused: refunds go back into the balance.
 * @property {boolean} [toConfidentialBalance] - True for a private swap into the balance, else a withdraw.
 * @property {string | number} [toChain] - The destination chain, required for a withdraw.
 * @property {string} [recipient] - The recipient, required for a withdraw.
 */

/**
 * The unsigned intent of a spend, verified and ready to sign.
 *
 * @internal
 * @typedef {Object} VerifiedSpendIntent
 * @property {string} payload - The exact payload string 1Click generated, to sign as is.
 * @property {string} [correlationId] - The 1Click correlation id of the generation, if any.
 */

/**
 * The signed intent of a spend, as 1Click accepted it.
 *
 * @internal
 * @typedef {Object} SubmittedSpend
 * @property {string} intentHash - The hash of the submitted intent.
 * @property {string} [correlationId] - The 1Click correlation id of the submission, else of the generation, if any.
 */

/**
 * The 1Click messages of a signed intent whose signature 1Click did not accept.
 *
 * @internal
 */
const SIGNATURE_REJECTION = /signature verification failed|invalid nonce|timestamp validation failed/i

/**
 * Refuses the swidge options a spend from a NEAR Confidential Balance cannot use, before any
 * request: it is exact-in and confidential, its source and refunds are the balance, and a
 * withdraw names its chain and recipient.
 *
 * @internal
 * @param {SpendOptionFields} options - The swidge options of the spend.
 * @returns {void} Nothing; returns if the options fit a spend.
 * @throws {ValueError} If 'toTokenAmount' is set.
 * @throws {ValueError} If 'useMaxAmount' is set.
 * @throws {ValueError} If 'swapType' is set to a value other than 'EXACT_INPUT'.
 * @throws {ValueError} If 'confidential' is false.
 * @throws {ValueError} If 'fromChain' is set.
 * @throws {ValueError} If 'refundAddress' is set.
 * @throws {ValueError} If a withdraw ('toConfidentialBalance' not set) has no 'toChain'.
 * @throws {ValueError} If a withdraw ('toConfidentialBalance' not set) has no 'recipient'.
 */
export function checkSpendOptions (options) {
  if (options.toTokenAmount !== undefined || options.useMaxAmount !== undefined) {
    throw new ValueError("A spend from a NEAR Confidential Balance is exact-in: use 'fromTokenAmount', not 'toTokenAmount' or 'useMaxAmount'.")
  }

  if (options.swapType !== undefined && options.swapType !== 'EXACT_INPUT') {
    throw new ValueError(`A spend from a NEAR Confidential Balance supports only the swap type 'EXACT_INPUT', not '${options.swapType}'.`)
  }

  if (options.confidential === false) {
    throw new ValueError("A spend from a NEAR Confidential Balance is always confidential: remove 'confidential: false'.")
  }

  if (options.fromChain !== undefined || options.refundAddress !== undefined) {
    throw new ValueError("A spend from a NEAR Confidential Balance has the balance as its source and refunds into it: remove 'fromChain' and 'refundAddress'.")
  }

  if (options.toConfidentialBalance !== true && (options.toChain === undefined || options.recipient === undefined)) {
    throw new ValueError("A withdraw from a NEAR Confidential Balance needs 'toChain' and 'recipient': the chain and the address that receive the output.")
  }
}

/**
 * Checks a fresh read of the NEAR Confidential Balance against the amount of a spend.
 *
 * @internal
 * @param {ConfidentialBalanceEntry[]} entries - The private balance entries, read just before.
 * @param {OneClickToken} originToken - The token the spend takes from the balance.
 * @param {bigint} amount - The amount to spend, in base units.
 * @returns {void} Nothing; returns if the balance covers the amount.
 * @throws {SwidgeError} If the balance holds less than the amount (reason INSUFFICIENT_TOKEN_BALANCE).
 */
export function checkPrivateBalance (entries, originToken, amount) {
  const held = entries.filter(entry => entry.token === originToken.assetId).reduce((sum, entry) => sum + entry.amount, 0n)

  if (held < amount) {
    throw new SwidgeError(`The NEAR Confidential Balance holds ${held} of '${originToken.assetId}' (${originToken.symbol}), less than the ${amount} to spend. Nothing was quoted or signed.`, {
      reason: SwidgeErrorReason.INSUFFICIENT_TOKEN_BALANCE
    })
  }
}

/**
 * Asks 1Click for the intent of a verified live spend quote (POST /v0/generate-intent, once) and
 * verifies it with {@link verifyConfidentialIntent}. Nothing is signed.
 *
 * @internal
 * @param {OneClickClient} client - The 1Click API client.
 * @param {ConfidentialOwner} owner - The owner: standard and owner id.
 * @param {OneClickQuoteResponse} response - The verified live quote.
 * @param {string} depositAddress - The quote's deposit address.
 * @returns {Promise<VerifiedSpendIntent>} The payload string to sign and the correlation id.
 * @throws {ConfidentialSwapError} If the intent is not exactly the expected transfer (reason CONFIDENTIAL_INTENT_REJECTED).
 * @throws {OneClickRequestError} If 1Click rejects the request (HTTP 400 or 422).
 * @throws {OneClickApiError} If the 1Click API fails, or returns no intent.
 */
export async function generateSpendIntent (client, owner, response, depositAddress) {
  const intent = await client.generateIntent({ type: 'swap_transfer', standard: owner.standard, signerId: owner.accountId, depositAddress })

  const payload = verifyConfidentialIntent(intent, {
    standard: owner.standard,
    signerId: owner.accountId,
    depositAddress,
    originAsset: response.quoteRequest.originAsset,
    amountIn: response.quote.amountIn,
    quoteDeadlineMs: Date.parse(/** @type {string} */ (response.quote.deadline)),
    nowMs: Date.now()
  })

  return { payload, correlationId: intent.correlationId }
}

/**
 * Maps a failed submission of a signed intent, as the 1Click client reports it. A refused
 * signature, nonce or timestamp means 1Click did not execute the intent: ConfidentialSwapError
 * 'CONFIDENTIAL_SIGNATURE_REJECTED'. Any other failure (a timeout, a network error, any other HTTP
 * status, a malformed answer) may follow an execution: ProviderError 'INTENT_OUTCOME_UNKNOWN'.
 * Both carry the spend's 'id' and 'depositAddress', and the original as 'cause'.
 *
 * @internal
 * @param {OneClickApiError | OneClickRequestError} error - The error of POST /v0/submit-intent.
 * @param {IntentErrorDetails} details - The spend's id, deposit address and correlation id.
 * @returns {Error & IntentErrorDetails} The error to throw.
 */
export function mapSubmitError (error, details) {
  const status = error.status
  const apiMessage = error.apiMessage ?? ''

  if (status !== undefined && status >= 400 && status < 500 && SIGNATURE_REJECTION.test(apiMessage)) {
    const correlation = error.correlationId !== undefined ? ` (correlationId: ${error.correlationId})` : ''
    const mapped = new ConfidentialSwapError(`1Click refused the signed intent (${apiMessage})${correlation}: it was not executed. The quote is marked used: request a new quote and sign again.`, {
      reason: ConfidentialSwapErrorReason.SIGNATURE_REJECTED, cause: error
    })
    return Object.assign(copyApiDetails(mapped, error), { id: details.id, depositAddress: details.depositAddress })
  }

  const correlationId = error.correlationId ?? details.correlationId
  const unknown = new ProviderError(`The submission of the signed intent failed (${errorMessage(error)}): 1Click may have executed it. Check getSwidgeStatus('${details.id}') before a new quote. The quote is marked used.`, {
    reason: NearIntentsErrorReason.INTENT_OUTCOME_UNKNOWN, cause: error
  })
  return Object.assign(unknown, { id: details.id, depositAddress: details.depositAddress, correlationId })
}

/**
 * Signs the verified payload of a spend with the account, `account.sign(payload)` over the exact
 * string, and submits it to 1Click (POST /v0/submit-intent, once).
 *
 * @internal
 * @param {OneClickClient} client - The 1Click API client.
 * @param {IWalletAccount} account - The bound account: the owner that signs.
 * @param {ConfidentialOwner} owner - The owner: standard, address and owner id.
 * @param {VerifiedSpendIntent} intent - The verified payload and the correlation id of its generation.
 * @param {string} depositAddress - The quote's deposit address, also the spend's id.
 * @returns {Promise<SubmittedSpend>} The intent hash and the correlation id.
 * @throws {DisposalError} If the account has been disposed: checked before signing, or the wallet's error passed through unchanged.
 * @throws {SwidgeError} If a wallet policy denies the signature (reason POLICY_VIOLATION).
 * @throws {ProviderError} If the wallet fails to sign, or returns a signature in an unexpected format (reason INTENT_SIGN_FAILED).
 * @throws {ConfidentialSwapError} If 1Click refuses the signature, nonce or timestamp (reason CONFIDENTIAL_SIGNATURE_REJECTED).
 * @throws {ProviderError} If the submission fails otherwise (reason INTENT_OUTCOME_UNKNOWN).
 */
export async function submitSpendIntent (client, account, owner, intent, depositAddress) {
  if (dropIfDisposed(account)) {
    throw new DisposalError('The account has been disposed. Nothing was signed.')
  }

  const signedData = await signPayload(account, owner, intent.payload)

  let submitted
  try {
    submitted = await client.submitIntent(signedData)
  } catch (error) {
    // The client throws only its own errors (transport failures included); anything else is a bug.
    if (!(error instanceof OneClickApiError || error instanceof OneClickRequestError)) throw error
    throw mapSubmitError(error, { id: depositAddress, depositAddress, correlationId: intent.correlationId })
  }

  return { intentHash: submitted.intentHash, correlationId: submitted.correlationId ?? intent.correlationId }
}
