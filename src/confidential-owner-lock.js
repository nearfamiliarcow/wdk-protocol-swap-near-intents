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

// Locking the owner of a wallet's NEAR Confidential Balance (DESIGN-OWNER.md, "Locking the
// owner"). A WDK protocol is stateless and this module stores nothing, so the app stores the owner
// record resolveConfidentialOwner returns and passes it back on every run: the owner then comes
// back after a check and is never chosen again. Without a record (first run, reinstall, restore
// on a new device), discovery signs in each candidate owner and reads its balance, so a restored
// wallet finds the balance it already has. Each candidate signs only through a protocol instance
// bound to its own account (WDK rule M8).

import NearIntentsSwidgeProtocol from './near-intents-swidge-protocol.js'
import { OWNER_FAMILIES, checkResolveOptions, familyOwner, ownerRecordOf, readCandidates, ruleOwner, storedOwner } from './confidential-owner.js'

/** @typedef {import('@tetherto/wdk-wallet').IWalletAccountReadOnly} IWalletAccountReadOnly */

/** @typedef {import('./near-intents-swidge-protocol.js').NearIntentsSwidgeProtocolConfig} NearIntentsSwidgeProtocolConfig */
/** @typedef {import('./near-intents-swidge-protocol.js').ConfidentialBalanceEntry} ConfidentialBalanceEntry */
/** @typedef {import('./confidential-owner.js').ConfidentialOwnerWallet} ConfidentialOwnerWallet */
/** @typedef {import('./confidential-owner.js').ConfidentialOwnerChoice} ConfidentialOwnerChoice */
/** @typedef {import('./confidential-owner.js').ConfidentialOwnerBalance} ConfidentialOwnerBalance */
/** @typedef {import('./confidential-owner.js').ResolveConfidentialOwnerOptions} ResolveConfidentialOwnerOptions */
/** @typedef {import('./confidential-owner.js').ResolvedConfidentialOwner} ResolvedConfidentialOwner */
/** @typedef {import('./confidential-owner.js').OwnerCandidate} OwnerCandidate */

/**
 * Returns the candidates of discovery, once per owner id: the 'owner' choice first, if the wallet
 * has it, then EVM account 0, Solana account 0 and Tron account 0. An account that cannot own a
 * balance (a smart or gas-free account) is no candidate.
 *
 * @param {ConfidentialOwnerWallet} wallet - The WDK instance.
 * @param {string[]} blockchains - The registered blockchains.
 * @param {ConfidentialOwnerChoice} [choice] - The 'owner' choice, if any.
 * @returns {Promise<OwnerCandidate[]>} The candidates, in the order of the owner rule.
 */
async function discoveryCandidates (wallet, blockchains, choice) {
  /** @type {OwnerCandidate[]} */
  const candidates = []
  const add = (/** @type {OwnerCandidate | undefined} */ found) => {
    if (found !== undefined && !candidates.some(({ owner }) => owner.accountId === found.owner.accountId)) candidates.push(found)
  }

  if (choice !== undefined) {
    const index = choice.index ?? 0
    add(await familyOwner(await readCandidates(wallet, choice.blockchain !== undefined ? [choice.blockchain] : blockchains, index), choice.family, index, true))
  }
  const defaults = await readCandidates(wallet, blockchains, 0)
  for (const family of OWNER_FAMILIES) add(await familyOwner(defaults, family, 0, true))
  return candidates
}

/**
 * Signs in a candidate and reads its private balance, through a protocol instance bound to the
 * candidate's account: one signature (with 'cacheSession' false, the balance read signs in), no
 * quote, no retry of the sign-in. The session stays cached as the config says.
 *
 * @param {IWalletAccountReadOnly} account - The candidate's account.
 * @param {NearIntentsSwidgeProtocolConfig} config - The protocol config.
 * @returns {Promise<ConfidentialBalanceEntry[]>} The tokens of its private balance.
 */
async function readCandidateBalances (account, config) {
  const { owner, ...settings } = config.confidentialBalance ?? {}
  const protocol = new NearIntentsSwidgeProtocol(account, { ...config, confidentialBalance: settings })
  if (settings.cacheSession !== false) await protocol.authenticateConfidentialBalance()
  return protocol.getConfidentialBalances()
}

/**
 * Chooses and locks the one owner of a wallet's NEAR Confidential Balance, to pass to the protocol
 * of every chain as 'confidentialBalance.owner'. The owner never changes on its own: the app stores
 * 'ownerRecord' (public data: no token, no key) and passes it back as 'stored'; the module stores
 * nothing. Call it after the wallets are registered.
 *
 * The owner, in order:
 * 1. With 'stored': the stored owner, after a check that the wallet's account at the record's
 *    family and index still derives its owner id. Nothing is scanned, signed or requested.
 * 2. Without 'stored', unless 'discover' is false: discovery signs in each candidate (the 'owner'
 *    choice, then EVM account 0, Solana account 0 and Tron account 0, once per owner id, skipping
 *    accounts that cannot own a balance; one off-chain message signature each, no gas) and reads
 *    its private balance. The first funded candidate is the owner, even over the 'owner' choice,
 *    and the other funded candidates are returned in 'otherBalances'. Discovery never quotes,
 *    spends or retries a sign-in, stops at the first failed sign-in or balance read (no owner is
 *    chosen on partial data), and leaves the sign-ins cached as 'config' says.
 * 3. No funded candidate, or 'discover' false: the 'owner' choice, else EVM account 0 if the wallet
 *    has an EVM wallet, else Solana account 0, else Tron account 0. With 'discover' false nothing
 *    is signed, and a restored wallet whose balance is under another candidate shows an empty
 *    balance until the app passes the right record or 'owner' choice.
 *
 * An account whose address is not the key it signs with (an ERC-4337 or Safe smart account, a Tron
 * gas-free account, a gasless account of an unknown package) cannot own a private balance: it is
 * refused, and the rule never moves on to another family by itself (register the plain wallet of
 * the same seed and set 'owner'). Solana gasless and EVM 7702 gasless accounts can own one.
 *
 * @example
 * // A wallet just created in the app: no discovery, no signature.
 * const { owner, ownerRecord } = await resolveConfidentialOwner(wdk, { blockchains: ['ethereum', 'solana'], owner: { family: 'evm' }, discover: false })
 * await saveRecord(ownerRecord)
 * wdk.registerProtocol('ethereum', 'near-intents', NearIntentsSwidgeProtocol, { ...config, confidentialBalance: { owner } })
 * // Every later launch: the saved record, checked, nothing signed.
 * const { owner: sameOwner } = await resolveConfidentialOwner(wdk, { blockchains: ['ethereum', 'solana'], stored: await loadRecord() })
 * // A restore without a record: discovery, funds win.
 * const restored = await resolveConfidentialOwner(wdk, { blockchains: ['ethereum', 'solana'], owner: { family: 'evm' }, config })
 * @param {ConfidentialOwnerWallet} wallet - The WDK instance (or anything with its getAccount).
 * @param {ResolveConfidentialOwnerOptions} options - The registered blockchains, the stored record, the owner chosen by the app, and the discovery settings.
 * @returns {Promise<ResolvedConfidentialOwner>} The owner, the record to store, the other funded candidates and how the owner was chosen.
 * @throws {ValueError} If 'blockchains' is empty, lists a blank name or lists a name twice.
 * @throws {ValueError} If 'owner.family' is not 'evm', 'solana' or 'tron'.
 * @throws {ValueError} If 'owner.index' is not an integer from 0 to 2147483647.
 * @throws {ValueError} If 'owner.blockchain' is not one of 'blockchains'.
 * @throws {ValueError} If 'stored' is not a record resolveConfidentialOwner returned (version, family, index, owner id).
 * @throws {ValueError} If 'stored' and 'owner' name different owners.
 * @throws {ValueError} If no record is stored, 'discover' is not false and 'config' is not set.
 * @throws {ValueError} If the WDK does not return the account of a listed blockchain (e.g. no wallet is registered for it).
 * @throws {ValueError} If 'owner' or 'stored' is set and none of the blockchains is a wallet of its family.
 * @throws {ValueError} If two plain accounts of an owner family have different owner ids (custom derivation paths): set 'owner.blockchain'.
 * @throws {ConfidentialSwapError} If the chosen account's address is not the key it signs with: an ERC-4337 or Safe smart account, a Tron gas-free account or a gasless account of an unknown package (reason CONFIDENTIAL_OWNER_UNSUPPORTED; the message names the plain wallet to register).
 * @throws {ConfidentialSwapError} If 'owner' is not set and no blockchain is an EVM, Solana or Tron wallet, e.g. a Bitcoin-only wallet (reason CONFIDENTIAL_OWNER_UNSUPPORTED).
 * @throws {ConfidentialSwapError} If the wallet's account at the stored family and index derives another owner id: another seed or wallet (reason CONFIDENTIAL_OWNER_MISMATCH).
 * @throws {ConfidentialSwapError} If a discovery sign-in or balance read fails with one (e.g. CONFIDENTIAL_AUTH_REJECTED, CONFIDENTIAL_AUTHENTICATION_REQUIRED without 'apiKey' or 'baseUrl'), unchanged, as authenticateConfidentialBalance and getConfidentialBalances throw it.
 * @throws {SwidgeError} If a wallet policy denies a discovery sign-in (reason POLICY_VIOLATION), unchanged.
 * @throws {DisposalError} If an account has been disposed (the wallet's error, passed through unchanged, like every WDK error of the wallet).
 * @throws {ProviderError} If the wallet fails to return the address of an account with an error that is not a WDK error (reason OWNER_READ_FAILED).
 * @throws {ProviderError} If a discovery sign-in or balance read fails at 1Click, the NEAR RPC or the wallet's signature (e.g. OneClickApiError, NONCE_SALT_READ_FAILED, INTENT_SIGN_FAILED), unchanged.
 */
export async function resolveConfidentialOwner (wallet, options) {
  checkResolveOptions(options)
  const { blockchains, owner: choice, stored, discover, config } = options

  if (stored !== undefined) {
    const owner = await storedOwner(wallet, blockchains, stored, choice?.blockchain)
    return { owner, ownerRecord: ownerRecordOf(owner), otherBalances: [], source: 'stored' }
  }

  if (discover !== false) {
    /** @type {ConfidentialOwnerBalance[]} */
    const funded = []
    for (const { owner, account } of await discoveryCandidates(wallet, blockchains, choice)) {
      const balances = await readCandidateBalances(account, /** @type {NearIntentsSwidgeProtocolConfig} */ (config))
      if (balances.some(({ amount }) => amount > 0n)) funded.push({ ...owner, balances })
    }
    if (funded.length > 0) {
      const [{ balances, ...owner }, ...otherBalances] = funded
      return { owner, ownerRecord: ownerRecordOf(owner), otherBalances, source: 'funds' }
    }
  }

  const { owner } = await ruleOwner(wallet, blockchains, choice)
  return { owner, ownerRecord: ownerRecordOf(owner), otherBalances: [], source: 'rule' }
}
