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

import { ConfidentialSwapError, ConfidentialSwapErrorReason, OneClickApiError, OneClickRequestError, copyApiDetails, mapAuthRejection } from './errors.js'
import { getOwner, getSigningStandard, hasSigningStandard, ownerUnsupportedMessage, signPayload } from './confidential-signers.js'
import { MAX_NEAR_RPC_URLS, buildAuthPayload, forgetCurrentSalt, getCurrentSalt, nearRpcUrlsOf } from './intents-nonce.js'
import { DEFAULT_VERIFYING_CONTRACTS, MAX_INTENT_LIFETIME_MS } from './confidential-intent.js'
import { MAX_REFRESH_LIFETIME_MS, dropIfDisposed, dropSession, readSession, renewSession, sessionAccountOf } from './confidential-session.js'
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
 * @property {number} [minValidityMs] - How long the cached session must stay valid after the read; a token closer to its expiry is renewed first, without a signature, and a session that cannot be renewed is not used (default: 5 minutes, and a token valid for more than 30 seconds is used if its renewal fails transiently).
 */

/** @typedef {import('./one-click-client.js').OneClickBalanceEntry} OneClickBalanceEntry */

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
 * How long before its expiry an access token is renewed with the refresh token (no signature),
 * and the default 'minValidityMs' of ensureConfidentialSession: 5 minutes.
 *
 * @internal
 */
export const SESSION_RENEW_MARGIN_MS = 300_000

/**
 * How long the session must stay valid when a spend reads the balance before its live quote: 10
 * minutes, so it covers the quote, generate-intent, the signature and submit-intent. It fits a
 * 1Click access token of 15 minutes (expiresIn 900, measured on mainnet 2026-12-18).
 *
 * @internal
 */
export const SPEND_SESSION_MS = 600_000

/**
 * The longest 'minValidityMs' ensureConfidentialSession accepts: the spend window, 10 minutes.
 * 1Click access tokens last 15 minutes and refresh tokens 7 days (measured on mainnet
 * 2026-12-18); the module uses the expiresIn 1Click returns, never a fixed lifetime. A renewed
 * token shorter than 'minValidityMs' is used as it is (see liveSession): a short server lifetime
 * never asks for a signature.
 *
 * @internal
 */
export const MAX_MIN_VALIDITY_MS = SPEND_SESSION_MS

/** The wallet family of each signing standard. */
const FAMILY_OF_STANDARD = Object.freeze({ erc191: 'evm', raw_ed25519: 'solana', tip191: 'tron' })

/**
 * The session a NEAR Confidential Balance request uses, and who signs it in again if it cannot be
 * had without a signature.
 *
 * @internal
 * @typedef {Object} SessionHolder
 * @property {IWalletAccountReadOnly | undefined} account - The account whose session is used: the bound account, or the owner's account found through the owner-id index; undefined if there is none.
 * @property {OneClickClient} client - The 1Click client; its session scope picks the session.
 * @property {() => Promise<ConfidentialReauth | undefined>} reauth - Returns the account that must sign in again.
 * @property {ConfidentialOwnerRef} [foreignOwner] - The configured owner, if the bound account is not it (named in the messages).
 * @property {number} [minValidityMs] - How long the access token must stay valid; a token closer to its expiry is renewed (default: 5 minutes).
 * @property {boolean} [strict] - True if a token that does not cover 'minValidityMs' must not be used when its renewal fails (default: false: a token valid for more than 30 seconds is used).
 * @property {string} [outcome] - What was not done when no session can be had, a sentence for the error message (default: 'Nothing was sent.').
 */

/**
 * A usable session and how it was had.
 *
 * @internal
 * @typedef {Object} LiveSession
 * @property {StoredSession} session - The session; its access token is valid.
 * @property {'cached' | 'refreshed'} obtained - 'cached' if it was used as stored, 'refreshed' if it was renewed with its refresh token.
 */

/** @typedef {import('./confidential-session.js').StoredSession} StoredSession */
/** @typedef {import('./errors.js').ConfidentialReauth} ConfidentialReauth */

/**
 * Returns the account that signs in again for a bound account that owns its balance.
 *
 * @internal
 * @param {IWalletAccountReadOnly | undefined} account - The bound account, if any.
 * @returns {Promise<ConfidentialReauth | undefined>} The owner id and family of the account, or undefined if there is no account that can own a balance.
 */
export async function reauthOfAccount (account) {
  if (account === undefined || !hasSigningStandard(account)) return undefined
  const owner = await getOwner(account, getSigningStandard(account, 'ensureConfidentialSession'))
  return { ownerId: owner.accountId, family: /** @type {ConfidentialReauth['family']} */ (FAMILY_OF_STANDARD[owner.standard]) }
}

/**
 * Returns the account that signs in again for a configured owner.
 *
 * @internal
 * @param {ConfidentialOwnerRef} owner - The owner of 'confidentialBalance.owner'.
 * @returns {ConfidentialReauth} Its owner id, family and account index.
 */
export function reauthOfOwner (owner) {
  return { ownerId: owner.accountId, family: owner.family, accountIndex: owner.index }
}

/**
 * Builds the error that asks for a new sign-in: CONFIDENTIAL_SESSION_REQUIRED or
 * CONFIDENTIAL_SESSION_EXPIRED, with 'reauth' and a message that says to call
 * ensureConfidentialSession on the account that signs and try again.
 *
 * @internal
 * @param {SessionHolder} holder - The session holder of the request.
 * @param {boolean} expired - True for CONFIDENTIAL_SESSION_EXPIRED, false for CONFIDENTIAL_SESSION_REQUIRED.
 * @param {string} problem - What is wrong with the session, a sentence.
 * @param {string} [outcome] - What was not done, a sentence (default: the holder's 'outcome', else 'Nothing was sent.').
 * @param {unknown} [cause] - The 1Click error, if any (default: none).
 * @returns {Promise<ConfidentialSwapError>} The error.
 */
export async function signInError (holder, expired, problem, outcome = holder.outcome ?? 'Nothing was sent.', cause = undefined) {
  const reauth = await holder.reauth()
  const who = holder.foreignOwner !== undefined ? `of the owner account, ${describeOwner(holder.foreignOwner)},` : 'of this account'
  const action = reauth !== undefined ? ` Call ensureConfidentialSession() on the protocol ${who} (one wallet signature, at a moment the app chooses) and try again.` : ''
  const error = new ConfidentialSwapError(`${problem}${action} ${outcome}`, {
    reason: expired ? ConfidentialSwapErrorReason.SESSION_EXPIRED : ConfidentialSwapErrorReason.SESSION_REQUIRED,
    cause,
    reauth
  })
  return copyApiDetails(error, cause)
}

/**
 * Tells whether an error is a 1Click refusal of the session's access token (HTTP 401).
 *
 * @internal
 * @param {unknown} error - The error of a session request.
 * @returns {boolean} True for HTTP 401.
 */
export function isSessionRefused (error) {
  return error instanceof OneClickApiError && error.status === 401
}

/**
 * Returns a usable session of the holder's account without a signature: the stored one if its
 * access token stays valid for 'minValidityMs' (default 5 minutes), else one renewed with the
 * refresh token (POST /v0/auth/refresh; one renewal in flight per session, shared by concurrent
 * callers). With 'after', the access token of that session was refused (HTTP 401): a session a
 * concurrent caller renewed since is used, else the session is renewed once.
 *
 * A renewed token is used whatever lifetime 1Click gives it ('expiresIn', at least 60 seconds),
 * even one shorter than 'minValidityMs', also when 'strict': the expiry it reports is the real
 * one, and a short server lifetime never ends the session or asks for a signature.
 *
 * A refused renewal (any HTTP 4xx, 401 for an invalid or expired refresh token) or a refresh
 * token past its expiry ends the session: it is dropped, and the error asks for a new sign-in.
 * A renewal that fails otherwise (5xx, timeout, network error, malformed answer; retried once by
 * the client) leaves the session as it is: unless 'strict' or 'after', a token still valid for
 * more than 30 seconds is used, else the 1Click error is thrown.
 *
 * @internal
 * @param {SessionHolder} holder - The account, client, reauth target and validity needed.
 * @param {StoredSession} [after] - The session whose access token 1Click just refused (default: none).
 * @returns {Promise<LiveSession>} The session and how it was had.
 * @throws {ConfidentialSwapError} If there is no account, or the account is disposed or has no session for the client's scope (reason CONFIDENTIAL_SESSION_REQUIRED, with 'reauth').
 * @throws {ConfidentialSwapError} If the session cannot be renewed and its token does not cover the need (reason CONFIDENTIAL_SESSION_EXPIRED, with 'reauth'; the session is dropped).
 * @throws {OneClickApiError} If the renewal fails transiently or with a malformed answer, and the token cannot be used meanwhile.
 */
export async function liveSession (holder, after) {
  const { account, client, minValidityMs = SESSION_RENEW_MARGIN_MS, strict = false } = holder
  const scope = client.sessionScope()
  const session = account === undefined || dropIfDisposed(account) ? undefined : findOptional(() => readSession(account, scope))
  if (session === undefined) {
    throw await signInError(holder, false, 'There is no NEAR Confidential Balance session for this base url and API key.')
  }
  const owner = /** @type {IWalletAccountReadOnly} */ (account)

  const now = Date.now()
  const remaining = session.expiresAtMs - now
  // A session a concurrent caller renewed (or a new sign-in stored) after the refused token.
  const fresh = after === undefined || session !== after
  if (fresh && remaining >= Math.max(minValidityMs, SESSION_EXPIRY_MARGIN_MS)) return { session, obtained: 'cached' }

  const usable = fresh && !strict && remaining > SESSION_EXPIRY_MARGIN_MS
  if (now >= session.refreshExpiresAtMs - SESSION_EXPIRY_MARGIN_MS) {
    if (usable) return { session, obtained: 'cached' }
    dropSession(owner, scope, session)
    throw await signInError(holder, true, 'The NEAR Confidential Balance session has expired and its refresh token too.')
  }

  try {
    return { session: await renewSession(owner, scope, session, token => client.refreshSession(token)), obtained: 'refreshed' }
  } catch (error) {
    if (error instanceof NoSuchElementError) {
      throw await signInError(holder, false, 'The NEAR Confidential Balance session was dropped while it was renewed.')
    }
    const status = /** @type {{ status?: number }} */ (error).status
    if ((error instanceof OneClickApiError || error instanceof OneClickRequestError) && status !== undefined && status >= 400 && status < 500) {
      dropSession(owner, scope, session)
      throw await signInError(holder, true, `1Click refused to renew the NEAR Confidential Balance session (HTTP ${status}).`, undefined, error)
    }
    if (usable) return { session, obtained: 'cached' }
    throw error
  }
}

/**
 * Sends a session request with a usable session (see {@link liveSession}). After an HTTP 401,
 * the session is renewed once (no signature) and the request sent once more; a second 401 drops
 * the session and asks for a new sign-in. Only for requests that may be sent twice: GET requests
 * and dry quotes, never a live quote or a submission.
 *
 * @internal
 * @template T
 * @param {SessionHolder} holder - The account, client, reauth target and validity needed.
 * @param {(accessToken: string) => Promise<T>} send - Sends the request with an access token.
 * @returns {Promise<T>} The answer of the request.
 * @throws {ConfidentialSwapError} If no session can be had without a signature, or 1Click refuses the renewed one (reasons CONFIDENTIAL_SESSION_REQUIRED and CONFIDENTIAL_SESSION_EXPIRED, with 'reauth').
 * @throws {OneClickApiError} If the renewal fails transiently, or the request fails otherwise.
 */
export async function withSession (holder, send) {
  const { session } = await liveSession(holder)
  try {
    return await send(session.accessToken())
  } catch (error) {
    if (!isSessionRefused(error)) throw error
    const { session: renewed } = await liveSession(holder, session)
    try {
      return await send(renewed.accessToken())
    } catch (second) {
      if (!isSessionRefused(second)) throw second
      dropSession(/** @type {IWalletAccountReadOnly} */ (holder.account), holder.client.sessionScope(), renewed)
      throw await signInError(holder, true, '1Click no longer accepts the NEAR Confidential Balance session, even renewed.', 'The request was refused.', second)
    }
  }
}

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

  const now = Date.now()
  return {
    accountId: owner.accountId,
    standard: owner.standard,
    expiresAtMs: now + token.expiresIn * MS_PER_SECOND,
    accessToken: token.accessToken,
    refreshToken: token.refreshToken,
    refreshExpiresAtMs: now + Math.min(token.refreshExpiresIn * MS_PER_SECOND, MAX_REFRESH_LIFETIME_MS)
  }
}

/**
 * Returns the session holder of a NEAR Confidential Balance request: the bound account, or, if
 * the bound account is not the configured owner, the owner's account through the owner-id index
 * (undefined if that owner opened no session in this process). Signs nothing.
 *
 * @internal
 * @param {IWalletAccountReadOnly | undefined} account - The bound account, if any.
 * @param {OneClickClient} client - The 1Click client.
 * @param {ConfidentialOwnerRef | undefined} foreignOwner - The configured owner, if the bound account is not it.
 * @returns {SessionHolder} The holder, with the default validity.
 */
export function sessionHolder (account, client, foreignOwner) {
  if (foreignOwner === undefined) return { account, client, reauth: () => reauthOfAccount(account) }
  const ownerAccount = findOptional(() => sessionAccountOf(foreignOwner.accountId))
  return { account: ownerAccount, client, foreignOwner, reauth: async () => reauthOfOwner(foreignOwner) }
}

/**
 * Returns the access token of a usable session of the holder, if one can be had without a
 * signature (see {@link liveSession}), for a request where the session is optional (the quote
 * of a shield or a spend preview, the status of a shield or spend).
 *
 * @internal
 * @param {SessionHolder} holder - The account, client and reauth target.
 * @returns {Promise<StoredSession | undefined>} The session, or undefined if none can be had without a signature.
 * @throws {OneClickApiError} If a renewal fails transiently and the token cannot be used meanwhile.
 */
export async function optionalSession (holder) {
  try {
    return (await liveSession(holder)).session
  } catch (error) {
    if (error instanceof ConfidentialSwapError) return undefined
    throw error
  }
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
export async function readBalancesWithSession ({ account, client, settings, saltSource, method, foreignOwner, accessToken: fixedToken, signal, minValidityMs }) {
  if (foreignOwner !== undefined && settings.cacheSession === false) throw notOwnerError(foreignOwner)
  if (foreignOwner === undefined) checkReadAccount(account)

  /** @type {{ entries: OneClickBalanceEntry[], accessToken: string }} */
  let read
  if (fixedToken !== undefined || settings.cacheSession === false) {
    // 'cacheSession' false: a token of its own, signed for this read or for the whole wait, and
    // never kept, so never renewed.
    const accessToken = fixedToken ?? (await openConfidentialSession({ account, client, settings, saltSource, method })).accessToken
    try {
      read = { entries: await client.getAccountBalances(accessToken, signal), accessToken }
    } catch (error) {
      if (!isSessionRefused(error)) throw error
      throw copyApiDetails(new ConfidentialSwapError('1Click no longer accepts the NEAR Confidential Balance session of this read (\'cacheSession\' false keeps no session to renew).', {
        reason: ConfidentialSwapErrorReason.SESSION_EXPIRED, cause: error
      }), error)
    }
  } else {
    const holder = { ...sessionHolder(account, client, foreignOwner), minValidityMs, strict: minValidityMs !== undefined }
    read = await withSession(holder, async accessToken => ({ entries: await client.getAccountBalances(accessToken, signal), accessToken }))
  }

  return {
    entries: read.entries
      .filter(entry => entry.source === 'private')
      .map(entry => ({ token: entry.tokenId, amount: BigInt(entry.available) })),
    accessToken: read.accessToken
  }
}
