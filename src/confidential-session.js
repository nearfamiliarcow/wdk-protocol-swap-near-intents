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
// against one host and key is never sent to another. The access token is held in a closure,
// never in an enumerable property; no refresh token is kept. A session is dropped when its
// account reports 'disposed', when it expires, and on request. The last account to open a
// session for an owner id is also kept by that id, so that instances bound to other accounts of
// the wallet ('confidentialBalance.owner') read the owner's balance with the owner's session.

import { NoSuchElementError } from '@tetherto/wdk-wallet'

/** @typedef {import('@tetherto/wdk-wallet').IWalletAccountReadOnly} IWalletAccountReadOnly */

/** @typedef {import('./near-intents-swidge-protocol.js').ConfidentialSigningStandard} ConfidentialSigningStandard */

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
 */

/**
 * A stored NEAR Confidential Balance session.
 *
 * @internal
 * @typedef {Object} StoredSession
 * @property {string} accountId - The owner id the session was opened for.
 * @property {ConfidentialSigningStandard} standard - The signing standard of the owner.
 * @property {number} expiresAtMs - When the access token expires (ms since epoch).
 * @property {() => string} accessToken - Returns the access token, kept in a closure.
 */

/** @typedef {import('./one-click-client.js').SessionScope} SessionScope */

/**
 * The sessions of the process, by wallet account, then by session scope.
 *
 * @type {WeakMap<IWalletAccountReadOnly, Map<SessionScope, StoredSession>>}
 */
const SESSIONS = new WeakMap()

/**
 * The account that last opened a session, by owner id: how a protocol instance bound to another
 * account of the wallet ('confidentialBalance.owner') finds the owner's sessions. The sessions
 * themselves stay keyed by that account and its session scopes.
 *
 * @type {Map<string, IWalletAccountReadOnly>}
 */
const OWNER_ACCOUNTS = new Map()

/**
 * Stores the session of an account for a session scope, replacing any earlier one of that scope.
 *
 * @internal
 * @param {IWalletAccountReadOnly} account - The wallet account the session belongs to.
 * @param {SessionScope} scope - The session scope of the client that opened the session.
 * @param {SessionGrant} grant - The owner, expiry and access token of the session.
 * @returns {void} Nothing; the session is stored.
 */
export function saveSession (account, scope, { accountId, standard, expiresAtMs, accessToken }) {
  const token = accessToken
  const sessions = SESSIONS.get(account) ?? new Map()
  sessions.set(scope, Object.freeze({ accountId, standard, expiresAtMs, accessToken: () => token }))
  SESSIONS.set(account, sessions)
  OWNER_ACCOUNTS.set(accountId, account)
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
 * Drops the session of an account for a session scope, if it has one.
 *
 * @internal
 * @param {IWalletAccountReadOnly} account - The wallet account.
 * @param {SessionScope} scope - The session scope to drop.
 * @returns {void} Nothing; the account has no session for the scope afterwards.
 */
export function dropSession (account, scope) {
  SESSIONS.get(account)?.delete(scope)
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
