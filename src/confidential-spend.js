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

import { InvalidTokenError, ProviderError, SwidgeError, SwidgeErrorReason, ValueError } from '@tetherto/wdk-wallet/protocols'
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
import { hasOwnerIdChecksum, isBurnOwnerId, isHexOwnerId, parseOwnerId, signPayload } from './confidential-signers.js'
import { dropIfDisposed } from './confidential-session.js'
import { CONFIDENTIAL_INTENTS_TYPE } from './confidential-shield.js'
import { isValidAddress, isValidAssetId, looksLikeAssetId } from './addresses.js'
import { resolveListedChain } from './source-chain.js'
import { getDefaultDeadlineMs } from './chains.js'
import { errorMessage, findOptional, impliedSwapType } from './utils.js'
import { supportHint, supportIds, withSupport } from './support.js'

/** @typedef {import('@tetherto/wdk-wallet').IWalletAccount} IWalletAccount */

/** @typedef {import('./near-intents-swidge-protocol.js').AppFee} AppFee */
/** @typedef {import('./near-intents-swidge-protocol.js').NearIntentsSwapType} NearIntentsSwapType */
/** @typedef {import('./near-intents-swidge-protocol.js').ExactSwapType} ExactSwapType */
/** @typedef {import('./near-intents-swidge-protocol.js').NearIntentsSwidgeExtraOptions} NearIntentsSwidgeExtraOptions */
/** @typedef {import('./near-intents-swidge-protocol.js').ConfidentialBalanceEntry} ConfidentialBalanceEntry */
/** @typedef {import('./near-intents-swidge-protocol.js').ConfidentialVerifyingContract} ConfidentialVerifyingContract */
/** @typedef {import('./near-intents-swidge-protocol.js').OneClickQuoteRequest} OneClickQuoteRequest */
/** @typedef {import('./near-intents-swidge-protocol.js').OneClickQuoteResponse} OneClickQuoteResponse */
/** @typedef {import('./near-intents-swidge-protocol.js').QuoteRequestPlan} QuoteRequestPlan */
/** @typedef {import('./token-registry.js').TokenSnapshot} TokenSnapshot */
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
 * @property {number | bigint} [fromTokenAmount] - The exact-in amount.
 * @property {number | bigint} [toTokenAmount] - The exact-out amount: the spend is EXACT_OUTPUT.
 * @property {boolean} [useMaxAmount] - True to spend the whole balance of the token.
 * @property {NearIntentsSwapType} [swapType] - The swap type; 'EXACT_INPUT' or 'EXACT_OUTPUT', matching the amount option.
 * @property {boolean} [confidential] - The confidentiality choice; false is refused.
 * @property {string | number} [fromChain] - The source chain, refused: the balance is the source.
 * @property {string} [refundAddress] - The refund address, refused: refunds go back into the balance.
 * @property {boolean} [toConfidentialBalance] - True for a private swap or send into a balance, else a withdraw.
 * @property {string | number} [toChain] - The destination chain, required for a withdraw.
 * @property {string} [recipient] - The recipient: required for a withdraw; for a spend into a balance, an owner id if set.
 * @property {boolean} [allowUnchecksummedRecipient] - True to allow a private send to another owner's 0x id without an EIP-55 checksum (in one letter case, or with no letters).
 */

/**
 * The tokens, chain and recipient of a spend, as the request builder reads them.
 *
 * @internal
 * @typedef {Object} SpendTarget
 * @property {string} fromToken - The 1Click asset id the NEAR Confidential Balance holds.
 * @property {string} toToken - The output token: a 1Click asset id, or a token on 'toChain'.
 * @property {string | number} [toChain] - The destination chain, if set.
 * @property {string} [recipient] - The withdraw's recipient, or for a spend into a balance the owner id it goes to (default: the owner's own).
 * @property {boolean} [toConfidentialBalance] - True for a private swap or send into a balance, else a withdraw.
 */

/**
 * The resolved tokens and recipient of a spend.
 *
 * @internal
 * @typedef {Object} SpendTokens
 * @property {OneClickToken} originToken - The token the NEAR Confidential Balance holds and spends.
 * @property {OneClickToken} destinationToken - The output token.
 * @property {string} recipient - The withdraw's address, or the owner id whose balance receives the output.
 * @property {boolean} toBalance - True if the output goes into a NEAR Confidential Balance.
 */

/**
 * The validated amount and the protocol settings of a spend quote request.
 *
 * @internal
 * @typedef {Object} SpendRequestSettings
 * @property {boolean} dry - True for a dry quote, which creates no deposit address.
 * @property {ExactSwapType} swapType - The swap type: exact-in, or exact-out with 'amount' the output.
 * @property {bigint} amount - The input amount (exact-in) or the output amount (exact-out), in base units.
 * @property {number} slippageBps - The slippage tolerance, in basis points.
 * @property {number} [deadlineMs] - The configured validity of the deposit address, in ms (default: the chain default).
 * @property {string} referral - The 1Click referral tag.
 * @property {AppFee[]} [appFees] - The configured app fees, if any.
 * @property {number} [quoteWaitingTimeMs] - The configured solver waiting time, in ms, if set.
 */

/**
 * The unsigned intent of a spend, verified and ready to sign.
 *
 * @internal
 * @typedef {Object} VerifiedSpendIntent
 * @property {string} payload - The exact payload string 1Click generated, to sign as is.
 * @property {string} deadline - The payload deadline, as the payload writes it.
 * @property {string} [correlationId] - The 1Click correlation id of the generation, if any.
 */

/**
 * The configured limits of the intent of a spend, from the 'confidentialBalance' configuration.
 *
 * @internal
 * @typedef {Object} IntentLimits
 * @property {number} maxLifetimeMs - The longest allowed time from now to the intent deadline, in ms ('maxIntentLifetimeMs').
 * @property {readonly ConfidentialVerifyingContract[]} verifyingContracts - The contracts a spend intent may name as its verifying contract ('confidentialBalance.verifyingContracts', default: 'intents.near' and 'intents.far').
 */

/**
 * The signed intent of a spend, as 1Click accepted it.
 *
 * @internal
 * @typedef {Object} SubmittedSpend
 * @property {string} intentHash - The hash of the submitted intent.
 * @property {string} [correlationId] - The 1Click correlation id of the submission, else of the generation, if any.
 */

// Decision of 2026-12-18 (Tyler, after mainnet T7): a spend 1Click rejects before publishing will
// not go through, so say so. T7 (a tampered signature) got HTTP 400 'Signed intent simulation
// failed'; nothing moved and the status stayed PENDING_DEPOSIT. A 5xx is never a rejection: the
// server may have published the intent before it failed.

/**
 * The HTTP statuses with which 1Click rejects a signed intent before publishing it: 400 (OpenAPI,
 * POST /v0/submit-intent: 'Bad Request - Invalid signature or intent data'; mainnet T7: 'Signed
 * intent simulation failed'), 401 (OpenAPI: 'Unauthorized - API key or JWT token is invalid', a
 * refusal before the intent is read) and 422 (a validation refusal). Any of them is
 * ConfidentialSwapError 'CONFIDENTIAL_SUBMIT_REJECTED': not executed, will not execute.
 *
 * @internal
 */
const REJECTION_STATUSES = new Set([400, 401, 422])

/**
 * The owner ids with a spend in progress in this process, the in-memory spend lock.
 *
 * @type {Set<string>}
 */
const SPENDS_IN_PROGRESS = new Set()

// Two concurrent spends of one owner would both pass the balance check, and the second would fail
// at the intents contract after its deposit address was used: the second one fails fast instead.

/**
 * Runs a spend while it holds the in-memory spend lock of its owner, and releases the lock when
 * the spend settles, whatever the outcome. A second spend of the same owner id in this process
 * (another protocol instance or account object included) fails before any request. The lock is
 * per process; it does not cover other processes or devices.
 *
 * @internal
 * @template {unknown} T
 * @param {ConfidentialOwner} owner - The owner of the balance the spend comes from.
 * @param {() => Promise<T>} spend - The spend, from the token list to the submission.
 * @returns {Promise<T>} What the spend returns.
 * @throws {SwidgeError} If a spend of the same owner id is already in progress in this process (reason SPEND_IN_PROGRESS); nothing was requested.
 */
export async function withSpendLock (owner, spend) {
  if (SPENDS_IN_PROGRESS.has(owner.accountId)) {
    throw new SwidgeError(`Another spend from the NEAR Confidential Balance of '${owner.accountId}' is in progress in this process: wait for it to settle, then read the balance again. Nothing was quoted or signed.`, {
      reason: NearIntentsErrorReason.SPEND_IN_PROGRESS
    })
  }

  SPENDS_IN_PROGRESS.add(owner.accountId)
  try {
    return await spend()
  } finally {
    SPENDS_IN_PROGRESS.delete(owner.accountId)
  }
}

/**
 * Refuses the 'toIntentsBalance' option, before any request: moving funds into a public NEAR
 * Intents balance (1Click recipient type INTENTS) is not supported.
 *
 * @internal
 * @param {Pick<NearIntentsSwidgeExtraOptions, 'toIntentsBalance'>} options - The swidge options of the call.
 * @returns {void} Nothing; returns if 'toIntentsBalance' is not set to true.
 * @throws {ValueError} If 'toIntentsBalance' is true.
 */
export function refuseIntentsBalance (options) {
  // The NEAR Intents Agent API refuses moves from a confidential balance back to the public
  // balance, and whether 1Click keeps the CONFIDENTIAL_INTENTS to INTENTS route is open (Q5).
  if (options.toIntentsBalance === true) {
    throw new ValueError("'toIntentsBalance' is not supported: this module does not move funds into a public NEAR Intents balance (1Click recipient type INTENTS). The NEAR Intents Agent API refuses moves from a confidential balance back to the public balance, and 1Click has not confirmed that the route stays. Withdraw to an address with 'toChain' and 'recipient' instead. Nothing was sent.")
  }
}

/**
 * Refuses the swidge options a spend from a NEAR Confidential Balance cannot use, before any
 * request: it is exact-in or exact-out and confidential, its source and refunds are the balance,
 * and a withdraw names its chain and recipient.
 *
 * @internal
 * @param {SpendOptionFields} options - The swidge options of the spend.
 * @returns {void} Nothing; returns if the options fit a spend.
 * @throws {ValueError} If more than one of 'fromTokenAmount', 'toTokenAmount' and 'useMaxAmount' is set.
 * @throws {ValueError} If 'swapType' is 'FLEX_INPUT'.
 * @throws {ValueError} If 'swapType' does not match the amount option ('EXACT_OUTPUT' needs 'toTokenAmount').
 * @throws {ValueError} If 'confidential' is false.
 * @throws {ValueError} If 'fromChain' is set.
 * @throws {ValueError} If 'refundAddress' is set.
 * @throws {ValueError} If a withdraw ('toConfidentialBalance' not set) has no 'toChain'.
 * @throws {ValueError} If a withdraw ('toConfidentialBalance' not set) has no 'recipient'.
 */
export function checkSpendOptions (options) {
  // The types do not exclude 'useMaxAmount' with an amount; a spend signs a transfer, so a mix
  // is refused, not resolved.
  const amountOptions = [options.fromTokenAmount !== undefined, options.toTokenAmount !== undefined, options.useMaxAmount === true]
  if (amountOptions.filter(Boolean).length > 1) {
    throw new ValueError("A spend from a NEAR Confidential Balance takes one amount option: 'fromTokenAmount', 'toTokenAmount' or 'useMaxAmount'.")
  }

  if (options.swapType === 'FLEX_INPUT') {
    throw new ValueError("A spend from a NEAR Confidential Balance supports the swap types 'EXACT_INPUT' and 'EXACT_OUTPUT', not 'FLEX_INPUT': the signed transfer must be the exact quoted input.")
  }
  impliedSwapType(options.swapType, options.toTokenAmount === undefined)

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

// Funds sent to an owner id nobody can sign for are lost, and a 0x id without an EIP-55 checksum
// hides a typo; the module cannot tell whether anyone controls an id, or whether it is a contract.

/**
 * Checks the 'recipient' of a spend into a NEAR Confidential Balance, once the owner is known and
 * before any request: it must be an owner id; for another owner's id (a private send) the obvious
 * burn ids are refused, and so is a 0x id without an EIP-55 checksum unless
 * 'allowUnchecksummedRecipient' is true. A Tron 'T...' address is read as its 0x owner id and
 * counts as checksummed (base58check). The owner's own id (a private swap) is not checked further.
 *
 * @internal
 * @param {SpendOptionFields} options - The swidge options of the spend.
 * @param {ConfidentialOwner} owner - The owner of the balance the spend comes from.
 * @returns {void} Nothing; returns if the recipient may receive the spend.
 * @throws {ValueError} If the recipient is not an owner id (see parseOwnerId).
 * @throws {ValueError} If the recipient is an owner id nobody can sign for by an obvious pattern (see isBurnOwnerId).
 * @throws {ValueError} If the recipient is another owner's 0x id without an EIP-55 checksum (in one letter case, or with no letters), and 'allowUnchecksummedRecipient' is not true.
 */
export function checkSendRecipient (options, owner) {
  const recipient = options.recipient
  if (options.toConfidentialBalance !== true || recipient === undefined || recipient.trim() === '') return

  const accountId = parseOwnerId(recipient)
  if (accountId === undefined) {
    throw new ValueError(`The recipient '${recipient}' is not a NEAR Confidential Balance owner id. Use the id the recipient's getConfidentialAccountId() returns: '0x' and 40 hex characters for an EVM or Tron owner, 64 lowercase hex characters for a Solana owner. A Tron owner may also give its 'T...' address. A Solana base58 address is not an owner id.`)
  }
  if (accountId === owner.accountId) return

  if (isBurnOwnerId(accountId)) {
    throw new ValueError(`The recipient '${recipient}' is an owner id nobody can sign for (the zero address or key, a burn address such as 0x...dEaD, a precompile, or one digit repeated): funds sent there are lost for good. Nothing was sent.`)
  }

  if (isHexOwnerId(accountId) && !hasOwnerIdChecksum(recipient) && options.allowUnchecksummedRecipient !== true) {
    throw new ValueError(`The recipient '${recipient}' is a 0x owner id without an EIP-55 checksum (in one letter case, or with no letters): a typo in it cannot be detected, and funds sent to a wrong owner id are lost for good. Pass the id with its EIP-55 checksum (mixed case), or set 'allowUnchecksummedRecipient: true' once the recipient has confirmed the id. The module cannot tell whether anyone controls an owner id, or whether it is a contract. Nothing was sent.`)
  }
}

/**
 * Resolves a token reference of a spend that must be a listed 1Click asset id: the token the
 * balance holds, or the token a private swap delivers into it without 'toChain'.
 *
 * @param {TokenSnapshot} snapshot - The token list snapshot to look the asset up in.
 * @param {string} reference - The 'fromToken' or 'toToken' option.
 * @param {'fromToken' | 'toToken'} name - The option name, for errors.
 * @returns {OneClickToken} The listed token.
 * @throws {ValueError} If the reference is not a well-formed 1Click asset id.
 * @throws {InvalidTokenError} If 1Click does not list the asset.
 */
function resolveBalanceToken (snapshot, reference, name) {
  const assetId = reference.trim()
  if (!looksLikeAssetId(assetId) || !isValidAssetId(assetId)) {
    throw new ValueError(`The '${name}' option of a spend from a NEAR Confidential Balance must be a 1Click asset id as getConfidentialBalances() returns it, e.g. 'nep141:usdt.tether-token.near'${name === 'toToken' ? ", or set 'toChain'" : ''}.`)
  }

  const token = findOptional(() => snapshot.findByAssetId(assetId))
  if (token === undefined) throw new InvalidTokenError(`1Click lists no asset '${assetId}'.`, {})
  return token
}

/**
 * Returns the owner id a spend into a NEAR Confidential Balance delivers to: the owner's own id
 * (a private swap) or another owner id (a private send), and checks that the spend moves
 * something. A private swap needs another token; a private send moves one token as is.
 *
 * @param {string | undefined} recipientOption - The 'recipient' option, if set: an owner id, checked by checkSpendOptions.
 * @param {ConfidentialOwner} owner - The owner of the balance the spend comes from.
 * @param {boolean} sameAsset - True if the source and destination are the same asset.
 * @returns {string} The owner id that receives the output, in lowercase.
 * @throws {ValueError} If the spend goes to the owner's own balance with the same asset (a no-op).
 * @throws {ValueError} If the spend goes to another owner with another asset.
 */
function balanceRecipient (recipientOption, owner, sameAsset) {
  const recipient = recipientOption === undefined ? owner.accountId : /** @type {string} */ (parseOwnerId(recipientOption))

  if (recipient === owner.accountId) {
    if (sameAsset) {
      throw new ValueError('A private swap needs another token: the source and destination are the same asset in the same NEAR Confidential Balance.')
    }
  } else if (!sameAsset) {
    throw new ValueError("A private send to another NEAR Confidential Balance moves one token as is: set 'toToken' to the 'fromToken' asset. Swapping into another owner's balance is not supported.")
  }

  return recipient
}

/**
 * Resolves the tokens and the recipient of a spend from the owner's NEAR Confidential Balance:
 * the token the balance holds, the output token, and where the output goes: 'recipient' on
 * 'toChain' (withdraw), the owner's own balance (private swap) or another owner's balance
 * (private send).
 *
 * @internal
 * @param {TokenSnapshot} snapshot - The token list snapshot to resolve the tokens and chain in.
 * @param {SpendTarget} target - The tokens, chain and recipient of the spend.
 * @param {ConfidentialOwner} owner - The owner of the balance.
 * @returns {SpendTokens} The resolved tokens and recipient.
 * @throws {ValueError} If 'fromToken' is not a 1Click asset id.
 * @throws {ValueError} If 'toChain' is not set and 'toToken' is not a 1Click asset id.
 * @throws {ValueError} If 'toChain' is not listed by 1Click.
 * @throws {ValueError} If a spend into the owner's own balance has the same asset on both sides.
 * @throws {ValueError} If a private send to another owner has another asset on the destination side.
 * @throws {ValueError} If a withdraw's recipient is not a valid address on the destination chain.
 * @throws {InvalidTokenError} If a token is not listed by 1Click (on 'toChain', if set).
 */
export function resolveSpendTokens (snapshot, target, owner) {
  const originToken = resolveBalanceToken(snapshot, target.fromToken, 'fromToken')
  const destinationToken = target.toChain === undefined
    ? resolveBalanceToken(snapshot, target.toToken, 'toToken')
    : snapshot.resolve(resolveListedChain(snapshot, target.toChain, 'toChain'), target.toToken)

  if (target.toConfidentialBalance === true) {
    const recipient = balanceRecipient(target.recipient, owner, originToken.assetId === destinationToken.assetId)
    return { originToken, destinationToken, recipient, toBalance: true }
  }

  const recipient = /** @type {string} */ (target.recipient)
  if (!isValidAddress(destinationToken.blockchain, recipient)) {
    throw new ValueError(`The recipient '${recipient}' is not a valid address on '${destinationToken.blockchain}'.`)
  }
  return { originToken, destinationToken, recipient, toBalance: false }
}

/**
 * Builds the quote request body (POST /v0/quote) of a spend from the owner's NEAR Confidential
 * Balance: deposit and refunds in the balance (CONFIDENTIAL_INTENTS, refunds to the owner id),
 * the output to the resolved recipient. Exact-in or exact-out, always confidentiality 'basic'.
 *
 * @internal
 * @param {TokenSnapshot} snapshot - The token list snapshot the tokens were resolved in.
 * @param {SpendTokens} tokens - The resolved tokens and recipient of the spend.
 * @param {ConfidentialOwner} owner - The owner of the balance.
 * @param {SpendRequestSettings} settings - The validated amount, swap type and protocol settings.
 * @returns {QuoteRequestPlan} The request body and its resolved chains, tokens and settings.
 */
export function buildSpendRequest (snapshot, tokens, owner, settings) {
  const { originToken, destinationToken, recipient, toBalance } = tokens
  const sourceChain = originToken.blockchain
  const deadlineMs = settings.deadlineMs ?? getDefaultDeadlineMs(sourceChain)

  /** @type {OneClickQuoteRequest} */
  const request = {
    dry: settings.dry,
    swapType: settings.swapType,
    slippageTolerance: settings.slippageBps,
    originAsset: originToken.assetId,
    depositType: CONFIDENTIAL_INTENTS_TYPE,
    destinationAsset: destinationToken.assetId,
    amount: settings.amount.toString(),
    refundTo: owner.accountId,
    refundType: CONFIDENTIAL_INTENTS_TYPE,
    recipient,
    recipientType: toBalance ? CONFIDENTIAL_INTENTS_TYPE : 'DESTINATION_CHAIN',
    deadline: new Date(Date.now() + deadlineMs).toISOString(),
    referral: settings.referral,
    confidentiality: 'basic'
  }

  if (settings.appFees) request.appFees = settings.appFees.map(fee => ({ ...fee }))
  if (settings.quoteWaitingTimeMs !== undefined) request.quoteWaitingTimeMs = settings.quoteWaitingTimeMs

  return {
    request,
    context: {
      sourceChain,
      destinationChain: destinationToken.blockchain,
      originToken,
      destinationToken,
      amount: settings.amount,
      swapType: settings.swapType,
      confidential: true,
      address: owner.address,
      snapshot
    }
  }
}

/**
 * Returns the amount of a token a read of the NEAR Confidential Balance holds.
 *
 * @param {ConfidentialBalanceEntry[]} entries - The private balance entries.
 * @param {OneClickToken} token - The token whose held amount to sum, matched by its 1Click asset id.
 * @returns {bigint} The amount held, in base units (0 if the balance has no entry for the token).
 */
function heldAmount (entries, token) {
  return entries.filter(entry => entry.token === token.assetId).reduce((sum, entry) => sum + entry.amount, 0n)
}

/**
 * Builds the balance error of a spend whose input the NEAR Confidential Balance does not cover.
 *
 * @param {bigint} held - The amount of the token the balance holds, in base units.
 * @param {OneClickToken} originToken - The token the spend takes from the balance.
 * @param {string} shortOf - What the balance is short of, and what was not done, for the message.
 * @returns {SwidgeError} A SwidgeError with reason INSUFFICIENT_TOKEN_BALANCE.
 */
function balanceShortError (held, originToken, shortOf) {
  return new SwidgeError(`The NEAR Confidential Balance holds ${held} of '${originToken.assetId}' (${originToken.symbol}), less than ${shortOf}.`, {
    reason: SwidgeErrorReason.INSUFFICIENT_TOKEN_BALANCE
  })
}

/**
 * Checks a fresh read of the NEAR Confidential Balance against the amount of an exact-in spend,
 * before the live quote.
 *
 * @internal
 * @param {ConfidentialBalanceEntry[]} entries - The private balance entries, read just before.
 * @param {OneClickToken} originToken - The token the spend takes from the balance.
 * @param {bigint} amount - The amount to spend, in base units.
 * @returns {void} Nothing; returns if the balance covers the amount.
 * @throws {SwidgeError} If the balance holds less than the amount (reason INSUFFICIENT_TOKEN_BALANCE).
 */
export function checkPrivateBalance (entries, originToken, amount) {
  const held = heldAmount(entries, originToken)
  if (held < amount) throw balanceShortError(held, originToken, `the ${amount} to spend. Nothing was quoted or signed`)
}

/**
 * Checks the read of the NEAR Confidential Balance taken before the live quote of an exact-out
 * spend against the quote's input, which the signed transfer moves.
 *
 * @internal
 * @param {ConfidentialBalanceEntry[]} entries - The private balance entries, read just before the live quote.
 * @param {OneClickToken} originToken - The token the spend takes from the balance.
 * @param {bigint} amountIn - The quote's input, in base units.
 * @returns {void} Nothing; returns if the balance covers the quoted input.
 * @throws {SwidgeError} If the balance holds less than the quoted input (reason INSUFFICIENT_TOKEN_BALANCE).
 */
export function checkQuotedInputCovered (entries, originToken, amountIn) {
  const held = heldAmount(entries, originToken)
  if (held < amountIn) throw balanceShortError(held, originToken, `the quoted input ${amountIn} of this exact-out spend. Nothing was signed`)
}

/**
 * Checks that a fresh read of the NEAR Confidential Balance holds some of a token, before the
 * live quote of a spend whose input is not known yet: an exact-out spend, or a max. spend of the
 * whole balance of the token.
 *
 * @internal
 * @param {ConfidentialBalanceEntry[]} entries - The private balance entries, read just before.
 * @param {OneClickToken} originToken - The token the spend takes from the balance.
 * @returns {bigint} The amount held, in base units, greater than zero.
 * @throws {SwidgeError} If the balance holds none of the token (reason INSUFFICIENT_TOKEN_BALANCE).
 */
export function requirePrivateBalance (entries, originToken) {
  const held = heldAmount(entries, originToken)

  if (held <= 0n) {
    throw new SwidgeError(`The NEAR Confidential Balance holds none of '${originToken.assetId}' (${originToken.symbol}). Nothing was quoted or signed.`, {
      reason: SwidgeErrorReason.INSUFFICIENT_TOKEN_BALANCE
    })
  }
  return held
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
 * @param {IntentLimits} limits - The intent deadline cap and the allowed verifying contracts.
 * @returns {Promise<VerifiedSpendIntent>} The payload string to sign, its deadline and the correlation id.
 * @throws {ConfidentialSwapError} If the intent is not exactly the expected transfer (reason CONFIDENTIAL_INTENT_REJECTED).
 * @throws {OneClickRequestError} If 1Click rejects the request (HTTP 400 or 422).
 * @throws {OneClickApiError} If the 1Click API fails, or returns no intent.
 */
export async function generateSpendIntent (client, owner, response, depositAddress, { maxLifetimeMs, verifyingContracts }) {
  const intent = await client.generateIntent({ type: 'swap_transfer', standard: owner.standard, signerId: owner.accountId, depositAddress })

  const { payload, deadline } = verifyConfidentialIntent(intent, {
    standard: owner.standard,
    signerId: owner.accountId,
    depositAddress,
    originAsset: response.quoteRequest.originAsset,
    amountIn: response.quote.amountIn,
    quoteDeadlineMs: Date.parse(/** @type {string} */ (response.quote.deadline)),
    nowMs: Date.now(),
    maxLifetimeMs,
    verifyingContracts
  })

  return { payload, deadline, correlationId: intent.correlationId }
}

/**
 * Maps a failed submission of a signed intent, as the 1Click client reports it.
 *
 * - HTTP 400, 401 or 422 (a OneClickRequestError, or a OneClickApiError with HTTP 401): 1Click
 *   rejected the signed intent before publishing it. ConfidentialSwapError
 *   'CONFIDENTIAL_SUBMIT_REJECTED' with 'outcome' 'rejected', the 1Click message and correlation id:
 *   it was not executed and will not execute, nothing was spent. 'rejectedBy' is 'auth' for HTTP
 *   401 (the API key or session was refused: fix it before a new quote), else 'intent' (a new
 *   quote is safe).
 * - Anything else (a 5xx, any other status, a timeout, a network error, a malformed answer):
 *   ProviderError 'INTENT_OUTCOME_UNKNOWN' with 'outcome' 'unknown' and the support path: 1Click
 *   may have executed it, or may until its deadline. Check again, then open a support ticket.
 *
 * Both carry the spend's 'id', 'depositAddress', 'intentDeadline', 'quoteResponse' and
 * 'confidentialBalanceBefore', and the original as 'cause', so waitForConfidentialSettlement(error)
 * works.
 *
 * @internal
 * @param {OneClickApiError | OneClickRequestError} error - The error of POST /v0/submit-intent.
 * @param {Omit<IntentErrorDetails, 'outcome'>} details - The spend's id, deposit address, intent deadline, correlation id, quote and balance read before it.
 * @param {string} supportUrl - The support page of an unknown outcome: the resolved 'supportUrl' option.
 * @returns {Error & IntentErrorDetails} The error to throw.
 */
export function mapSubmitError (error, details, supportUrl) {
  const status = error.status ?? 0
  const { id, depositAddress, intentDeadline, quoteResponse, confidentialBalanceBefore } = details
  const spend = { id, depositAddress, intentDeadline, quoteResponse, confidentialBalanceBefore }

  if (REJECTION_STATUSES.has(status)) {
    const apiMessage = error.apiMessage
    const refusal = `HTTP ${status}${apiMessage ? `: ${apiMessage}` : ''}${error.correlationId !== undefined ? `, correlationId: ${error.correlationId}` : ''}`
    const rejectedBy = status === 401 ? /** @type {const} */ ('auth') : /** @type {const} */ ('intent')
    // An authentication refusal (HTTP 401) comes before 1Click reads the intent: the intent was
    // not accepted, but a new quote fails the same way until the app fixes its credentials.
    const message = rejectedBy === 'auth'
      ? `1Click refused the authentication of the submission (${refusal}): the API key or session was not accepted, so 1Click did not accept the signed intent. It was not executed and will not execute, and nothing was spent. Fix the API key or session (for a proxy 'baseUrl', the proxy's credentials) before a new quote; this one is marked used.`
      : `1Click rejected the signed intent (${refusal}): it was not executed and will not execute, and nothing was spent. It is safe to get a new quote; this one is marked used.`
    const mapped = new ConfidentialSwapError(message, { reason: ConfidentialSwapErrorReason.SUBMIT_REJECTED, cause: error })
    return Object.assign(copyApiDetails(mapped, error), spend, { outcome: /** @type {const} */ ('rejected'), rejectedBy })
  }

  const correlationId = error.correlationId ?? details.correlationId
  const summary = `The submission of the signed intent of the NEAR Confidential Balance spend '${id}' failed (${errorMessage(error)}): 1Click may have executed it, or may still execute it until its deadline ${intentDeadline}.`
  const checks = `waitForConfidentialSettlement(error) or getSwidgeStatus('${id}') (with the owner signed in)`
  const unknown = new ProviderError(`${summary} Do not request a new quote before the outcome is known: a second spend can execute next to the first. The quote is marked used.${supportHint(checks, 'error', supportUrl)}`, {
    reason: NearIntentsErrorReason.INTENT_OUTCOME_UNKNOWN, cause: error
  })
  const ids = supportIds({ id, quoteResponse, correlationIds: [details.correlationId, error.correlationId], intentDeadline }, Date.now())
  return withSupport(Object.assign(unknown, spend, { correlationId, outcome: /** @type {const} */ ('unknown') }), summary, ids, supportUrl)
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
 * @param {Pick<IntentErrorDetails, 'quoteResponse' | 'confidentialBalanceBefore'>} spend - The spend's verified quote and the balance read before it, set on a submission error.
 * @param {string} supportUrl - The support page of an unknown outcome: the resolved 'supportUrl' option.
 * @returns {Promise<SubmittedSpend>} The intent hash and the correlation id.
 * @throws {DisposalError} If the account has been disposed: checked before signing, or the wallet's error passed through unchanged.
 * @throws {SwidgeError} If a wallet policy denies the signature (reason POLICY_VIOLATION).
 * @throws {ProviderError} If the wallet fails to sign, or returns a signature in an unexpected format (reason INTENT_SIGN_FAILED).
 * @throws {ConfidentialSwapError} If 1Click rejects the signed intent with HTTP 400, 401 or 422 (reason CONFIDENTIAL_SUBMIT_REJECTED, 'outcome' 'rejected', 'rejectedBy' 'auth' for 401, else 'intent'): not executed, nothing spent.
 * @throws {ProviderError} If the submission fails otherwise (reason INTENT_OUTCOME_UNKNOWN, 'outcome' 'unknown', with the support path).
 */
export async function submitSpendIntent (client, account, owner, intent, depositAddress, spend, supportUrl) {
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
    throw mapSubmitError(error, { id: depositAddress, depositAddress, intentDeadline: intent.deadline, correlationId: intent.correlationId, ...spend }, supportUrl)
  }

  return { intentHash: submitted.intentHash, correlationId: submitted.correlationId ?? intent.correlationId }
}
