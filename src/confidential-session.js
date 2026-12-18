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

// The NEAR Confidential Balance sessions of the process, in memory only. WDK core builds a new
// protocol instance on every getSwidgeProtocol call, so a session cannot live on the instance:
// it is keyed by the wallet account object, which the wallet manager caches per path, and by the
// session scope of the 1Click client (its base url and API key fingerprint), so a token opened
// against one host and key is never sent to another. The access token and the refresh token are
// held in closures, never in an enumerable property. A session is dropped when its account
// reports 'disposed', when it expires and cannot be renewed, when 1Click refuses its refresh
// token, and on request. A renewal (POST /v0/auth/refresh, no signature) replaces the access
// token and keeps the refresh token; concurrent callers share one renewal per session. The last
// account to open a session for an owner id is also kept by that id, so that instances bound to
// other accounts of the wallet ('confidentialBalance.owner') use the owner's session.

import { NoSuchElementError } from '@tetherto/wdk-wallet'

import { MS_PER_SECOND } from './constants.js'

/** @typedef {import('@tetherto/wdk-wallet').IWalletAccountReadOnly} IWalletAccountReadOnly */

/** @typedef {import('./near-intents-swidge-protocol.js').ConfidentialSigningStandard} ConfidentialSigningStandard */
/** @typedef {import('./one-click-client.js').OneClickAccessToken} OneClickAccessToken */

/**
 * The account fields the session store reads.
 *
 * @internal
 * @typedef {Object} SessionAccount
 * @property {boolean} [disposed] - True once the account has been disposed, if the account exposes it.
 */

/**
 * A NEAR Confidential Balance session to store.
 *
 * @internal
 * @typedef {Object} SessionGrant
 * @property {string} accountId - The owner id the session was opened for.
 * @property {ConfidentialSigningStandard} standard - The signing standard of the owner.
 * @property {number} expiresAtMs - When the access token expires (ms since epoch).
 * @property {string} accessToken - The User-Session access token.
 * @property {string} refreshToken - The refresh token, which renews the access token without a signature.
 * @property {number} refreshExpiresAtMs - When the refresh token expires (ms since epoch).
 */

/**
 * A stored NEAR Confidential Balance session.
 *
 * @internal
 * @typedef {Object} StoredSession
 * @property {string} accountId - The owner id the session was opened for.
 * @property {ConfidentialSigningStandard} standard - The signing standard of the owner.
 * @property {number} expiresAtMs - When the access token expires (ms since epoch).
 * @property {number} refreshExpiresAtMs - When the refresh token expires (ms since epoch).
 * @property {() => string} accessToken - Returns the access token, kept in a closure.
 * @property {() => string} refreshToken - Returns the refresh token, kept in a closure.
 */

/** @typedef {import('./one-click-client.js').SessionScope} SessionScope */

/**
 * The longest a refresh token is kept, whatever lifetime 1Click gives it: 30 days.
 *
 * @internal
 */
export const MAX_REFRESH_LIFETIME_MS = 30 * 86_400_000

/**
 * The sessions of the process, by wallet account, then by session scope.
 *
 * @type {WeakMap<IWalletAccountReadOnly, Map<SessionScope, StoredSession>>}
 */
const SESSIONS = new WeakMap()

/**
 * The renewal in flight of each session: concurrent callers share it, so a session sends one
 * refresh request at a time.
 *
 * @type {WeakMap<StoredSession, Promise<StoredSession>>}
 */
const RENEWALS = new WeakMap()

/**
 * The account that last opened a session, by owner id: how a protocol instance bound to another
 * account of the wallet ('confidentialBalance.owner') finds the owner's sessions. The sessions
 * themselves stay keyed by that account and its session scopes.
 *
 * @type {Map<string, IWalletAccountReadOnly>}
 */
const OWNER_ACCOUNTS = new Map()

/**
 * Builds a stored session, with its tokens in closures.
 *
 * @param {SessionGrant} grant - The owner, expiries and tokens of the session.
 * @returns {StoredSession} The frozen session.
 */
function storedSession ({ accountId, standard, expiresAtMs, accessToken, refreshToken, refreshExpiresAtMs }) {
  return Object.freeze({ accountId, standard, expiresAtMs, refreshExpiresAtMs, accessToken: () => accessToken, refreshToken: () => refreshToken })
}

/**
 * Stores the session of an account for a session scope, replacing any earlier one of that scope.
 *
 * @internal
 * @param {IWalletAccountReadOnly} account - The wallet account the session belongs to.
 * @param {SessionScope} scope - The session scope of the client that opened the session.
 * @param {SessionGrant} grant - The owner, expiries and tokens of the session.
 * @returns {void} Nothing; the session is stored.
 */
export function saveSession (account, scope, grant) {
  const sessions = SESSIONS.get(account) ?? new Map()
  sessions.set(scope, storedSession(grant))
  SESSIONS.set(account, sessions)
  OWNER_ACCOUNTS.set(grant.accountId, account)
}

/**
 * Renews the access token of a stored session with its refresh token, once for all concurrent
 * callers. The new token replaces the session's, unless the session was dropped or replaced in
 * the meantime (then the current session is returned, or NoSuchElementError if there is none).
 * Errors of the refresh request pass through unchanged; the caller decides what they mean.
 *
 * @internal
 * @param {IWalletAccountReadOnly} account - The wallet account the session belongs to.
 * @param {SessionScope} scope - The session scope of the session.
 * @param {StoredSession} session - The session to renew, as read from the store.
 * @param {(refreshToken: string) => Promise<OneClickAccessToken>} refresh - Sends the refresh request.
 * @returns {Promise<StoredSession>} The renewed session.
 * @throws {NoSuchElementError} If the session was dropped while the refresh was in flight.
 */
export function renewSession (account, scope, session, refresh) {
  const inFlight = RENEWALS.get(session)
  if (inFlight !== undefined) return inFlight

  const renewal = (async () => {
    const token = await refresh(session.refreshToken())
    const current = SESSIONS.get(account)?.get(scope)
    if (current === undefined) throw new NoSuchElementError('The NEAR Confidential Balance session was dropped while it was renewed.')
    // A new sign-in replaced the session meanwhile: keep it.
    if (current !== session) return current

    const renewed = storedSession({
      accountId: session.accountId,
      standard: session.standard,
      expiresAtMs: Date.now() + token.expiresIn * MS_PER_SECOND,
      accessToken: token.accessToken,
      refreshToken: session.refreshToken(),
      refreshExpiresAtMs: session.refreshExpiresAtMs
    })
    const sessions = /** @type {Map<SessionScope, StoredSession>} */ (SESSIONS.get(account))
    sessions.set(scope, renewed)
    return renewed
  })()

  RENEWALS.set(session, renewal)
  renewal.then(() => RENEWALS.delete(session), () => RENEWALS.delete(session))
  return renewal
}

/**
 * The sign-in in flight of ensureConfidentialSession, by account and session scope: concurrent
 * callers share it, so the wallet is asked for one signature.
 *
 * @type {WeakMap<IWalletAccountReadOnly, Map<SessionScope, Promise<unknown>>>}
 */
const SIGN_INS = new WeakMap()

/**
 * Runs a sign-in of an account for a session scope, or joins the one in flight.
 *
 * @internal
 * @template T
 * @param {IWalletAccountReadOnly} account - The wallet account that signs.
 * @param {SessionScope} scope - The session scope of the sign-in.
 * @param {() => Promise<T>} signIn - Starts the sign-in (one wallet signature); called only when none is in flight for the account and scope.
 * @returns {Promise<T>} The outcome of the sign-in in flight.
 */
export function shareSignIn (account, scope, signIn) {
  const inFlight = SIGN_INS.get(account) ?? new Map()
  SIGN_INS.set(account, inFlight)
  const running = inFlight.get(scope)
  if (running !== undefined) return /** @type {Promise<T>} */ (running)

  const started = signIn()
  inFlight.set(scope, started)
  started.then(() => inFlight.delete(scope), () => inFlight.delete(scope))
  return started
}

/**
 * Returns the account whose sessions belong to an owner id: the account that last opened a
 * session for it in this process and has not dropped all its sessions since.
 *
 * @internal
 * @param {string} accountId - The owner id.
 * @returns {IWalletAccountReadOnly} The owner's account.
 * @throws {NoSuchElementError} If no account opened a session for the owner id.
 */
export function sessionAccountOf (accountId) {
  const account = OWNER_ACCOUNTS.get(accountId)
  if (account === undefined) throw new NoSuchElementError('No account opened a NEAR Confidential Balance session for this owner.')
  return account
}

/**
 * Drops the sessions of an account that has been disposed. Called before every use of a session
 * and before every signature.
 *
 * @internal
 * @param {IWalletAccountReadOnly} account - The wallet account.
 * @returns {boolean} True if the account reports 'disposed' (its sessions, if any, are gone), false otherwise.
 */
export function dropIfDisposed (account) {
  if (/** @type {SessionAccount} */ (account).disposed !== true) return false
  dropAllSessions(account)
  return true
}

/**
 * Returns the stored session of an account for a session scope.
 *
 * @internal
 * @param {IWalletAccountReadOnly} account - The wallet account.
 * @param {SessionScope} scope - The session scope of the client that will use the session.
 * @returns {StoredSession} The session.
 * @throws {NoSuchElementError} If the account has no session for the scope.
 */
export function readSession (account, scope) {
  const session = SESSIONS.get(account)?.get(scope)
  if (session === undefined) throw new NoSuchElementError('The account has no NEAR Confidential Balance session for this base url and API key.')
  return session
}

/**
 * Drops the session of an account for a session scope, if it has one. With 'session', drops it
 * only if it is still that session (not one a later sign-in or renewal stored).
 *
 * @internal
 * @param {IWalletAccountReadOnly} account - The wallet account.
 * @param {SessionScope} scope - The session scope to drop.
 * @param {StoredSession} [session] - The session to drop (default: whatever session the scope has).
 * @returns {void} Nothing; the session is gone afterwards.
 */
export function dropSession (account, scope, session) {
  const sessions = SESSIONS.get(account)
  if (session === undefined || sessions?.get(scope) === session) sessions?.delete(scope)
}

/**
 * Drops every session of an account, whatever its scope.
 *
 * @internal
 * @param {IWalletAccountReadOnly} account - The wallet account.
 * @returns {void} Nothing; the account has no session afterwards.
 */
export function dropAllSessions (account) {
  SESSIONS.delete(account)
  for (const [accountId, owner] of OWNER_ACCOUNTS) {
    if (owner === account) OWNER_ACCOUNTS.delete(accountId)
  }
}
