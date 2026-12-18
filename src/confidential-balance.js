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

import { AccountRequiredError, ReadOnlyAccountRequiredError, ValueError } from '@tetherto/wdk-wallet/protocols'
import { DisposalError, NoSuchElementError } from '@tetherto/wdk-wallet'

import { ConfidentialSwapError, ConfidentialSwapErrorReason, OneClickApiError, copyApiDetails, mapAuthRejection } from './errors.js'
import { getOwner, getSigningStandard, hasSigningStandard, ownerUnsupportedMessage, signPayload } from './confidential-signers.js'
import { MAX_NEAR_RPC_URLS, buildAuthPayload, forgetCurrentSalt, getCurrentSalt, nearRpcUrlsOf } from './intents-nonce.js'
import { DEFAULT_VERIFYING_CONTRACTS, MAX_INTENT_LIFETIME_MS } from './confidential-intent.js'
import { dropIfDisposed, dropSession, readSession, sessionAccountOf } from './confidential-session.js'
import { MS_PER_SECOND } from './constants.js'
import { findOptional, parseServiceUrl } from './utils.js'
import { describeOwner, notOwnerError, validateOwnerRef } from './confidential-owner.js'

/** @typedef {import('@tetherto/wdk-wallet').IWalletAccount} IWalletAccount */
/** @typedef {import('@tetherto/wdk-wallet').IWalletAccountReadOnly} IWalletAccountReadOnly */

/** @typedef {import('./near-intents-swidge-protocol.js').NearIntentsConfidentialBalanceConfig} NearIntentsConfidentialBalanceConfig */
/** @typedef {import('./near-intents-swidge-protocol.js').ConfidentialBalanceEntry} ConfidentialBalanceEntry */
/** @typedef {import('./one-click-client.js').default} OneClickClient */
/** @typedef {import('./confidential-signers.js').ConfidentialOwner} ConfidentialOwner */
/** @typedef {import('./confidential-session.js').SessionGrant} SessionGrant */
/** @typedef {import('./one-click-client.js').SessionScope} SessionScope */
/** @typedef {import('./intents-nonce.js').SaltSource} SaltSource */
/** @typedef {import('./confidential-owner.js').ConfidentialOwnerRef} ConfidentialOwnerRef */

/**
 * The bound account, the 1Click client, the settings and the salt source of a NEAR Confidential
 * Balance request.
 *
 * @internal
 * @typedef {Object} ConfidentialRequest
 * @property {IWalletAccountReadOnly | undefined} account - The bound account, if any.
 * @property {OneClickClient} client - The 1Click API client.
 * @property {NearIntentsConfidentialBalanceConfig} settings - The 'confidentialBalance' configuration.
 * @property {SaltSource} saltSource - The fetch, cache scope and timeout of the intents.near salt read.
 * @property {string} method - The calling public method, named in the errors.
 * @property {ConfidentialOwnerRef} [foreignOwner] - The owner of 'confidentialBalance.owner' when the bound account is not it: the balance is read with the owner's session, and nothing is signed (default: the bound account is the owner).
 * @property {string} [accessToken] - A token to read with instead of the session cache or a new sign-in: the one session a wait with 'cacheSession' false signed for itself (default: none).
 * @property {AbortSignal} [signal] - The caller's abort signal, which ends the read and its retries (default: none).
 */

/**
 * A fresh read of a NEAR Confidential Balance and the access token it used.
 *
 * @internal
 * @typedef {Object} BalanceRead
 * @property {ConfidentialBalanceEntry[]} entries - The tokens of the balance with their available amounts.
 * @property {string} accessToken - The access token of the read; never returned to callers of the module.
 */

/** The default validity of the signed authentication payload: 5 minutes. */
const DEFAULT_SESSION_DEADLINE_MS = 300_000

/** The longest validity of the signed authentication payload: 1 hour. */
const MAX_SESSION_DEADLINE_MS = 3_600_000

/** How long before its expiry an access token is no longer used: 30 seconds. */
const SESSION_EXPIRY_MARGIN_MS = 30_000

/**
 * Checks a duration option of the 'confidentialBalance' configuration.
 *
 * @param {number | undefined} value - The option, if set.
 * @param {string} name - The option name, for the error.
 * @param {number} max - The largest allowed value, in ms.
 * @returns {void} Nothing; returns if the option is unset or an integer from 1 to `max`.
 * @throws {ValueError} If the option is not an integer from 1 to `max`.
 */
function checkMsOption (value, name, max) {
  if (value !== undefined && !(Number.isSafeInteger(value) && value > 0 && value <= max)) {
    throw new ValueError(`The 'confidentialBalance.${name}' option must be an integer from 1 to ${max} (ms).`)
  }
}

/**
 * Validates the 'confidentialBalance' configuration.
 *
 * @internal
 * @param {NearIntentsConfidentialBalanceConfig} [settings] - The configuration, if set (default: none).
 * @returns {void} Nothing; returns if the configuration is valid.
 * @throws {ValueError} If 'sessionDeadlineMs' is not an integer from 1 to 3600000.
 * @throws {ValueError} If 'nonceSalt' is not 8 hex characters.
 * @throws {ValueError} If 'maxIntentLifetimeMs' is not an integer from 1 to 345600000.
 * @throws {ValueError} If 'verifyingContracts' is empty.
 * @throws {ValueError} If 'nearRpcUrl' is an empty list or lists more than 5 urls.
 * @throws {ValueError} If 'nearRpcUrl' is, or lists, a url that is not a valid https url.
 * @throws {ValueError} If 'nearRpcUrl' is, or lists, a url that contains credentials.
 * @throws {ValueError} If 'owner' is not a valid owner reference (see validateOwnerRef).
 */
export function validateConfidentialBalanceConfig (settings = {}) {
  const { sessionDeadlineMs, nonceSalt, maxIntentLifetimeMs, verifyingContracts, nearRpcUrl, owner } = settings
  if (owner !== undefined) validateOwnerRef(owner)
  if (Array.isArray(nearRpcUrl) && (nearRpcUrl.length === 0 || nearRpcUrl.length > MAX_NEAR_RPC_URLS)) {
    throw new ValueError(`The 'confidentialBalance.nearRpcUrl' option must be an https url or a list of 1 to ${MAX_NEAR_RPC_URLS} https urls.`)
  }
  if (nearRpcUrl !== undefined) {
    for (const url of nearRpcUrlsOf(nearRpcUrl)) parseServiceUrl(url, 'confidentialBalance.nearRpcUrl', true)
  }
  checkMsOption(sessionDeadlineMs, 'sessionDeadlineMs', MAX_SESSION_DEADLINE_MS)
  checkMsOption(maxIntentLifetimeMs, 'maxIntentLifetimeMs', MAX_INTENT_LIFETIME_MS)
  if (verifyingContracts?.length === 0) {
    const contracts = DEFAULT_VERIFYING_CONTRACTS.map(contract => `'${contract}'`).join(' and ')
    throw new ValueError(`The 'confidentialBalance.verifyingContracts' option must list at least one of ${contracts}.`)
  }
  if (nonceSalt !== undefined && !/^[0-9a-f]{8}$/i.test(nonceSalt)) {
    throw new ValueError("The 'confidentialBalance.nonceSalt' option must be 8 hex characters, e.g. '0a0b0c0d'.")
  }
}

/**
 * Returns the NEAR Confidential Balance owner of the bound account.
 *
 * @internal
 * @param {IWalletAccountReadOnly | undefined} account - The bound account, if any.
 * @param {string} method - The calling public method, named in the errors.
 * @returns {Promise<ConfidentialOwner>} The owner: signing standard, address and owner id.
 * @throws {ReadOnlyAccountRequiredError} If no account is bound.
 * @throws {UnsupportedOperationError} If the account has no NEAR Confidential Balance signing standard.
 */
export async function getConfidentialOwner (account, method) {
  if (account === undefined) {
    throw new ReadOnlyAccountRequiredError(`${method}() requires a wallet account.`)
  }

  return getOwner(account, getSigningStandard(account, method))
}

/**
 * Signs an authentication payload with the bound account and exchanges it with 1Click for a
 * User-Session access token. Stores nothing but the salt cache.
 *
 * The nonce salt is 'nonceSalt' if set; otherwise the current salt of intents.near, read from
 * the NEAR RPCs ('nearRpcUrl', tried in order) before anything is signed and cached for 5 minutes. A refused
 * sign-in drops the cached salt, so the next sign-in reads it again.
 *
 * @internal
 * @param {ConfidentialRequest} request - The account, client, settings, salt source and calling method.
 * @returns {Promise<SessionGrant>} The owner id, standard, expiry and access token of the new session.
 * @throws {ProviderError} If the salt of intents.near cannot be read (reason NONCE_SALT_READ_FAILED); nothing is signed.
 */
export async function openConfidentialSession ({ account, client, settings, saltSource, method }) {
  const signer = /** @type {IWalletAccount | undefined} */ (account)
  if (signer === undefined || typeof signer.sign !== 'function') {
    throw new AccountRequiredError(`${method}() requires a wallet account that can sign (not read-only).`)
  }

  if (dropIfDisposed(signer)) {
    throw new DisposalError('The account has been disposed. Nothing was signed.')
  }

  const owner = await getConfidentialOwner(signer, method)
  const rpcUrls = nearRpcUrlsOf(settings.nearRpcUrl)
  const salt = settings.nonceSalt ?? await getCurrentSalt(saltSource, rpcUrls)
  const startMs = Date.now()
  const payload = buildAuthPayload({
    signerId: owner.accountId,
    salt,
    deadlineMs: startMs + (settings.sessionDeadlineMs ?? DEFAULT_SESSION_DEADLINE_MS),
    startMs
  })

  const signedData = await signPayload(signer, owner, payload)

  let token
  try {
    token = await client.authenticate(signedData)
  } catch (error) {
    const mapped = mapAuthRejection(error)
    if (mapped !== error && settings.nonceSalt === undefined) forgetCurrentSalt(saltSource, rpcUrls)
    throw mapped
  }

  return {
    accountId: owner.accountId,
    standard: owner.standard,
    expiresAtMs: Date.now() + token.expiresIn * MS_PER_SECOND,
    accessToken: token.accessToken
  }
}

/**
 * Returns the access token of the bound account's session for the client's scope, if it is
 * still valid.
 *
 * @param {IWalletAccountReadOnly | undefined} account - The bound account, if any.
 * @param {SessionScope} scope - The session scope of the client the token is for.
 * @returns {string} The access token.
 * @throws {ConfidentialSwapError} If there is no account or no session for the scope (reason CONFIDENTIAL_SESSION_REQUIRED), or the session expires within 30 seconds (CONFIDENTIAL_SESSION_EXPIRED; the session is dropped).
 */
function sessionToken (account, scope) {
  const session = account === undefined ? undefined : findOptional(() => readSession(account, scope))
  if (session === undefined) {
    throw new ConfidentialSwapError('This account has no NEAR Confidential Balance session: call authenticateConfidentialBalance() first. Nothing was sent.', {
      reason: ConfidentialSwapErrorReason.SESSION_REQUIRED
    })
  }

  if (Date.now() >= session.expiresAtMs - SESSION_EXPIRY_MARGIN_MS) {
    dropSession(/** @type {IWalletAccountReadOnly} */ (account), scope)
    throw new ConfidentialSwapError('The NEAR Confidential Balance session of this account has expired: call authenticateConfidentialBalance() again. Nothing was sent.', {
      reason: ConfidentialSwapErrorReason.SESSION_EXPIRED
    })
  }

  return session.accessToken()
}

/**
 * Returns the access token of the account's valid session for a session scope. A session that
 * expires within 30 seconds, or whose account has been disposed, is dropped and does not count.
 *
 * @internal
 * @param {IWalletAccountReadOnly | undefined} account - The bound account, if any.
 * @param {SessionScope} scope - The session scope of the client the token is for.
 * @returns {string} The access token.
 * @throws {NoSuchElementError} If there is no account.
 * @throws {NoSuchElementError} If the account has been disposed (its sessions are dropped).
 * @throws {NoSuchElementError} If the account has no session for the scope.
 * @throws {NoSuchElementError} If the session expires within 30 seconds (the session is dropped).
 */
export function activeSessionToken (account, scope) {
  if (account === undefined || dropIfDisposed(account)) {
    throw new NoSuchElementError('There is no live account with a NEAR Confidential Balance session.')
  }

  const session = readSession(account, scope)

  if (Date.now() >= session.expiresAtMs - SESSION_EXPIRY_MARGIN_MS) {
    dropSession(account, scope)
    throw new NoSuchElementError('The NEAR Confidential Balance session of the account has expired.')
  }

  return session.accessToken()
}

/**
 * Returns the account whose session reads the balance of an owner the bound account is not:
 * the owner's account, if it opened a session in this process for the client's scope. The bound
 * account cannot sign for the owner, so 'cacheSession' false is refused.
 *
 * @internal
 * @param {ConfidentialOwnerRef} owner - The owner of 'confidentialBalance.owner'.
 * @param {OneClickClient} client - The 1Click client; its session scope must match the owner's session.
 * @param {NearIntentsConfidentialBalanceConfig} settings - The 'confidentialBalance' configuration.
 * @returns {IWalletAccountReadOnly} The owner's account, with a session for the scope.
 * @throws {ConfidentialSwapError} If 'cacheSession' is false (reason CONFIDENTIAL_NOT_OWNER).
 * @throws {ConfidentialSwapError} If the owner account has no session for the scope, or has been disposed (reason CONFIDENTIAL_SESSION_REQUIRED).
 */
export function ownerSessionAccount (owner, client, settings) {
  if (settings.cacheSession === false) throw notOwnerError(owner)

  const scope = client.sessionScope()
  const account = findOptional(() => sessionAccountOf(owner.accountId))
  if (account === undefined || dropIfDisposed(account) || findOptional(() => readSession(account, scope)) === undefined) {
    throw new ConfidentialSwapError(`The owner of this private balance, ${describeOwner(owner)}, has no NEAR Confidential Balance session for this base url and API key: call authenticateConfidentialBalance() on the protocol of that account first. Nothing was sent.`, {
      reason: ConfidentialSwapErrorReason.SESSION_REQUIRED
    })
  }
  return account
}

/**
 * Checks the account of a balance read before any request: it can own a balance and is not
 * disposed.
 *
 * @param {IWalletAccountReadOnly | undefined} account - The account whose balance is read, if any.
 * @returns {void} Nothing; returns if the read may go on.
 * @throws {ConfidentialSwapError} If the account cannot own a NEAR Confidential Balance (reason CONFIDENTIAL_OWNER_UNSUPPORTED).
 * @throws {DisposalError} If the account has been disposed; its sessions are dropped.
 */
function checkReadAccount (account) {
  if (account !== undefined && !hasSigningStandard(account)) {
    throw new ConfidentialSwapError(ownerUnsupportedMessage(account), {
      reason: ConfidentialSwapErrorReason.OWNER_UNSUPPORTED
    })
  }

  if (account !== undefined && dropIfDisposed(account)) {
    throw new DisposalError('The account has been disposed; its NEAR Confidential Balance session was dropped. Nothing was sent.')
  }
}

/**
 * Signs one session for a series of balance reads with 'cacheSession' false (a settlement wait),
 * after the checks of a balance read: the reads reuse its token, so a poll never asks for a
 * signature. The token is not cached.
 *
 * @internal
 * @param {ConfidentialRequest} request - The account, client, settings, salt source and calling method.
 * @returns {Promise<string>} The access token of the new session; never returned to callers of the module.
 */
export async function openReadSession (request) {
  checkReadAccount(request.account)
  return (await openConfidentialSession(request)).accessToken
}

/**
 * Reads the NEAR Confidential Balance of the bound account with its session (or, with
 * 'cacheSession' false, a new one), and keeps the entries with source 'private'.
 *
 * @internal
 * @param {ConfidentialRequest} request - The account, client, settings, salt source and calling method.
 * @returns {Promise<ConfidentialBalanceEntry[]>} The tokens of the balance with their available amounts.
 */
export async function readConfidentialBalances (request) {
  return (await readBalancesWithSession(request)).entries
}

/**
 * Reads the NEAR Confidential Balance like {@link readConfidentialBalances}, and also returns the
 * access token the read used, for the quote of a spend that follows. The token stays inside the
 * module.
 *
 * @internal
 * @param {ConfidentialRequest} request - The account, client, settings, salt source and calling method.
 * @returns {Promise<BalanceRead>} The private balance entries and the access token.
 */
export async function readBalancesWithSession ({ account, client, settings, saltSource, method, foreignOwner, accessToken: fixedToken, signal }) {
  if (foreignOwner !== undefined) {
    return readBalancesWithSession({ account: ownerSessionAccount(foreignOwner, client, settings), client, settings, saltSource, method, signal })
  }

  checkReadAccount(account)

  const scope = client.sessionScope()
  let accessToken = fixedToken
  if (accessToken === undefined) {
    accessToken = settings.cacheSession === false
      ? (await openConfidentialSession({ account, client, settings, saltSource, method })).accessToken
      : sessionToken(account, scope)
  }

  let entries
  try {
    entries = await client.getAccountBalances(accessToken, signal)
  } catch (error) {
    if (!(error instanceof OneClickApiError) || error.status !== 401) throw error

    if (account !== undefined) dropSession(account, scope)
    throw copyApiDetails(new ConfidentialSwapError('1Click no longer accepts the NEAR Confidential Balance session of this account: call authenticateConfidentialBalance() again.', {
      reason: ConfidentialSwapErrorReason.SESSION_EXPIRED, cause: error
    }), error)
  }

  return {
    entries: entries
      .filter(entry => entry.source === 'private')
      .map(entry => ({ token: entry.tokenId, amount: BigInt(entry.available) })),
    accessToken
  }
}
