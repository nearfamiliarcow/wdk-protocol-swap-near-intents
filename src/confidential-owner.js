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

// The canonical owner of a wallet's NEAR Confidential Balance (DESIGN-OWNER.md). WDK core builds
// every protocol with its own account only, and a protocol must not hold a second signer, so the
// owner is chosen once, outside the protocol, by resolveConfidentialOwner
// (src/confidential-owner-lock.js, which uses the helpers here), and handed to every protocol
// instance as the public reference 'confidentialBalance.owner'. The owner rule, the stored owner
// record and its check, and the owner checks of a protocol instance live here.

import { ProviderError, ValueError, WdkError } from '@tetherto/wdk-wallet/protocols'

import { ConfidentialSwapError, ConfidentialSwapErrorReason, NearIntentsErrorReason } from './errors.js'
import { getOwner, getSigningStandard, isBurnOwnerId, ownerRefusal } from './confidential-signers.js'
import { detectAccountFamily } from './chains.js'
import { errorMessage } from './utils.js'

/** @typedef {import('@tetherto/wdk-wallet').IWalletAccountReadOnly} IWalletAccountReadOnly */

/** @typedef {import('./near-intents-swidge-protocol.js').ConfidentialSigningStandard} ConfidentialSigningStandard */
/** @typedef {import('./confidential-signers.js').ConfidentialOwner} ConfidentialOwner */
/** @typedef {import('./confidential-signers.js').OwnerRefusal} OwnerRefusal */
/** @typedef {import('./near-intents-swidge-protocol.js').NearIntentsSwidgeProtocolConfig} NearIntentsSwidgeProtocolConfig */
/** @typedef {import('./near-intents-swidge-protocol.js').ConfidentialBalanceEntry} ConfidentialBalanceEntry */

/**
 * The wallet family of a NEAR Confidential Balance owner: 'evm', 'solana' or 'tron'.
 *
 * @typedef {'evm' | 'solana' | 'tron'} ConfidentialOwnerFamily
 */

/**
 * The owner of a wallet's NEAR Confidential Balance, as resolveConfidentialOwner returns it and
 * 'confidentialBalance.owner' takes it. Public data: store it with the app's settings.
 *
 * @typedef {Object} ConfidentialOwnerRef
 * @property {string} accountId - The owner id, as getConfidentialAccountId returns it: the lowercase 0x address of an EVM account, '0x' and the 20 address bytes of a Tron account, the 64 hex characters of a Solana public key.
 * @property {ConfidentialOwnerFamily} family - The wallet family of the owner account.
 * @property {number} index - The account index of the owner account in its wallet.
 * @property {string} [blockchain] - The WDK blockchain name the owner account was read from, e.g. 'ethereum' (named in errors only).
 */

/**
 * The owner chosen by the app instead of the default rule.
 *
 * @typedef {Object} ConfidentialOwnerChoice
 * @property {ConfidentialOwnerFamily} family - The wallet family of the owner.
 * @property {number} [index] - The account index, an integer from 0 to 2147483647 (default: 0).
 * @property {string} [blockchain] - The WDK blockchain to read the owner account from, one of 'blockchains' (default: every listed blockchain of the family, which must agree on the owner id).
 */

/**
 * The record of a wallet's owner that the app stores and passes back to resolveConfidentialOwner
 * as 'stored', so that the owner never changes on its own. Public data only (no token, no key):
 * JSON-safe, e.g. { version: 1, family: 'evm', index: 0, accountId: '0x724a...' }.
 *
 * @typedef {Object} ConfidentialOwnerRecord
 * @property {1} version - The format version of the record: 1.
 * @property {ConfidentialOwnerFamily} family - The wallet family of the owner account.
 * @property {number} index - The account index of the owner account in its wallet.
 * @property {string} accountId - The owner id.
 */

/**
 * The private balance of a funded candidate that discovery did not choose as the owner: the app
 * can offer a private send from it to the owner to merge the two balances.
 *
 * @typedef {Object} ConfidentialOwnerBalance
 * @property {string} accountId - The owner id of the candidate.
 * @property {ConfidentialOwnerFamily} family - The wallet family of the candidate account.
 * @property {number} index - The account index of the candidate account.
 * @property {string} [blockchain] - The WDK blockchain the candidate account was read from.
 * @property {ConfidentialBalanceEntry[]} balances - The tokens of its private balance, as getConfidentialBalances returns them.
 */

/**
 * The result of resolveConfidentialOwner.
 *
 * @typedef {Object} ResolvedConfidentialOwner
 * @property {ConfidentialOwnerRef} owner - The owner: pass it to every protocol instance as 'confidentialBalance.owner'.
 * @property {ConfidentialOwnerRecord} ownerRecord - The record to store with the app's data and pass back as 'stored' on every later run.
 * @property {ConfidentialOwnerBalance[]} otherBalances - The funded candidates discovery did not choose, in the default order (empty without discovery).
 * @property {'stored' | 'funds' | 'rule'} source - How the owner was chosen: from the stored record, by the funds discovery found, or by the owner rule (no funds found, or no discovery).
 */

/**
 * The options of resolveConfidentialOwner.
 *
 * @typedef {Object} ResolveConfidentialOwnerOptions
 * @property {string[]} blockchains - The blockchain names the app registered its wallets under, as passed to the WDK's registerWallet.
 * @property {ConfidentialOwnerChoice} [owner] - The owner chosen by the app, e.g. its main chain (default: EVM account 0 if the wallet has an EVM wallet, else Solana account 0, else Tron account 0). It is the owner when no candidate is funded or discovery is off; with discovery it is the first candidate, and a funded candidate wins over it. With 'stored', it must name the stored family and index.
 * @property {ConfidentialOwnerRecord} [stored] - The record of an earlier run: its owner is returned after a check, nothing is signed or requested, and neither the rule nor discovery runs.
 * @property {boolean} [discover] - False to skip discovery and apply the rule without signing, e.g. for a wallet just created in the app or a hardware wallet (default: true when no record is stored).
 * @property {NearIntentsSwidgeProtocolConfig} [config] - The protocol config discovery signs in and reads balances with ('apiKey' or 'baseUrl'; 'confidentialBalance.owner' is ignored). Required for discovery.
 */

/**
 * An owner and one of its accounts.
 *
 * @internal
 * @typedef {Object} OwnerCandidate
 * @property {ConfidentialOwnerRef} owner - The owner.
 * @property {IWalletAccountReadOnly} account - An account of the owner (the first of its blockchains).
 */

/**
 * The part of a WDK instance resolveConfidentialOwner uses: its public getAccount.
 *
 * @typedef {Object} ConfidentialOwnerWallet
 * @property {(blockchain: string, index?: number) => Promise<IWalletAccountReadOnly>} getAccount - Returns the account of a blockchain at an index (WDK getAccount).
 */

/**
 * A wallet account of the candidates of resolveConfidentialOwner.
 *
 * @typedef {Object} Candidate
 * @property {string} blockchain - The blockchain name.
 * @property {IWalletAccountReadOnly} account - The account.
 * @property {ConfidentialOwnerFamily | undefined} family - The owner family of the account, if any.
 */

/** The owner families, in the order of the default rule. */
const FAMILIES = /** @type {const} */ (['evm', 'solana', 'tron'])

/**
 * The owner families, in the order of the default rule.
 *
 * @internal
 */
export const OWNER_FAMILIES = FAMILIES

/** The format version of an owner record. */
const OWNER_RECORD_VERSION = 1

/** The owner family of each account family detectAccountFamily returns. */
const FAMILY_OF = Object.freeze({ evm: 'evm', sol: 'solana', tron: 'tron' })

/** The name of each owner family in messages. */
const FAMILY_NAMES = Object.freeze({ evm: 'EVM', solana: 'Solana', tron: 'Tron' })

/** The article of each owner family name in messages. */
const FAMILY_ARTICLES = Object.freeze({ evm: 'an', solana: 'a', tron: 'a' })

/** The signing standard of each owner family. */
const FAMILY_STANDARDS = Object.freeze({ evm: 'erc191', solana: 'raw_ed25519', tron: 'tip191' })

/** The format of the owner id of each family. */
const OWNER_ID_FORMATS = Object.freeze({ evm: /^0x[0-9a-f]{40}$/, solana: /^[0-9a-f]{64}$/, tron: /^0x[0-9a-f]{40}$/ })

/** The largest account index (BIP-32 non-hardened range). */
const MAX_ACCOUNT_INDEX = 2_147_483_647

/**
 * Checks an account index option.
 *
 * @param {unknown} index - The index, if set.
 * @param {string} name - The option name, for the error.
 * @returns {void} Nothing; returns if the index is unset or an integer from 0 to 2147483647.
 * @throws {ValueError} If the index is not an integer from 0 to 2147483647.
 */
function checkIndex (index, name) {
  if (index !== undefined && !(Number.isSafeInteger(index) && /** @type {number} */ (index) >= 0 && /** @type {number} */ (index) <= MAX_ACCOUNT_INDEX)) {
    throw new ValueError(`The '${name}' option must be an integer from 0 to ${MAX_ACCOUNT_INDEX}.`)
  }
}

/**
 * Checks a family option.
 *
 * @param {unknown} family - The family.
 * @param {string} name - The option name, for the error.
 * @returns {void} Nothing; returns if the family is 'evm', 'solana' or 'tron'.
 * @throws {ValueError} If the family is not 'evm', 'solana' or 'tron'.
 */
function checkFamily (family, name) {
  if (!FAMILIES.includes(/** @type {ConfidentialOwnerFamily} */ (family))) {
    throw new ValueError(`The '${name}' option must be 'evm', 'solana' or 'tron', not '${family}'.`)
  }
}

/**
 * Validates the 'confidentialBalance.owner' option: the family, the index, an owner id of the
 * family's format that is not a burn id, and a non-blank blockchain name if set.
 *
 * @internal
 * @param {ConfidentialOwnerRef} owner - The owner reference.
 * @returns {void} Nothing; returns if the reference is valid.
 * @throws {ValueError} If 'family' is not 'evm', 'solana' or 'tron'.
 * @throws {ValueError} If 'index' is not an integer from 0 to 2147483647.
 * @throws {ValueError} If 'accountId' is not an owner id of the family (lowercase, as resolveConfidentialOwner returns it).
 * @throws {ValueError} If 'accountId' is an id nobody can sign for (see isBurnOwnerId).
 * @throws {ValueError} If 'blockchain' is blank.
 */
export function validateOwnerRef (owner) {
  const name = 'confidentialBalance.owner'
  checkFamily(owner.family, `${name}.family`)
  checkIndex(owner.index, `${name}.index`)
  if (!OWNER_ID_FORMATS[owner.family].test(owner.accountId)) {
    throw new ValueError(`The '${name}.accountId' option '${owner.accountId}' is not ${FAMILY_ARTICLES[owner.family]} ${FAMILY_NAMES[owner.family]} owner id: pass the owner resolveConfidentialOwner returned.`)
  }
  if (isBurnOwnerId(owner.accountId)) {
    throw new ValueError(`The '${name}.accountId' option '${owner.accountId}' is an id nobody can sign for.`)
  }
  if (owner.blockchain !== undefined && owner.blockchain.trim() === '') {
    throw new ValueError(`The '${name}.blockchain' option must not be blank.`)
  }
}

/**
 * Describes an owner for messages, e.g. "EVM account 0 on 'ethereum' (0x...)".
 *
 * @internal
 * @param {ConfidentialOwnerRef} owner - The owner reference.
 * @returns {string} The description.
 */
export function describeOwner (owner) {
  const on = owner.blockchain !== undefined ? ` on '${owner.blockchain}'` : ''
  return `${FAMILY_NAMES[owner.family]} account ${owner.index}${on} (${owner.accountId})`
}

/**
 * Builds the error of a NEAR Confidential Balance operation only the owner account may do.
 *
 * @internal
 * @param {ConfidentialOwnerRef} owner - The owner reference.
 * @returns {ConfidentialSwapError} A ConfidentialSwapError with reason CONFIDENTIAL_NOT_OWNER.
 */
export function notOwnerError (owner) {
  return new ConfidentialSwapError(`This private balance is owned by ${describeOwner(owner)}: use the protocol of that account to sign in, spend, swap, withdraw or send privately. Nothing was sent.`, {
    reason: ConfidentialSwapErrorReason.NOT_OWNER
  })
}

/**
 * Tells whether an account of an owner family can own a NEAR Confidential Balance: the same rule
 * as the per-instance owner (ownerRefusal). Plain accounts, EVM 7702 gasless and Solana gasless
 * accounts can;
 * ERC-4337 smart accounts, Tron gas-free accounts and unknown gasless accounts cannot.
 *
 * @param {IWalletAccountReadOnly} account - The account.
 * @returns {boolean} True if the account can own a private balance.
 */
function canOwn (account) {
  return ownerRefusal(account) === undefined
}

/**
 * Builds the error of a candidate that cannot own a private balance (see canOwn).
 *
 * @param {Candidate} candidate - The candidate, of an owner family.
 * @param {number} index - The account index.
 * @returns {ConfidentialSwapError} A ConfidentialSwapError with reason CONFIDENTIAL_OWNER_UNSUPPORTED.
 */
function refusedOwnerError ({ blockchain, account, family }, index) {
  const refusal = /** @type {OwnerRefusal} */ (ownerRefusal(account))
  return new ConfidentialSwapError(`${FAMILY_NAMES[/** @type {ConfidentialOwnerFamily} */ (family)]} account ${index} on '${blockchain}' is ${refusal.name}: ${refusal.why}, so it cannot own a private balance, and the owner is not moved to another family on its own. ${refusal.advice} Set 'owner' to the account of that wallet.`, {
    reason: ConfidentialSwapErrorReason.OWNER_UNSUPPORTED
  })
}

/**
 * Returns the owner family of an account, if it has one.
 *
 * @param {IWalletAccountReadOnly} account - The account.
 * @returns {ConfidentialOwnerFamily | undefined} The family, or undefined for Bitcoin, TON, Aptos and unknown accounts.
 */
function ownerFamilyOf (account) {
  const family = detectAccountFamily(account)
  return family !== undefined && Object.hasOwn(FAMILY_OF, family) ? FAMILY_OF[/** @type {keyof typeof FAMILY_OF} */ (family)] : undefined
}

/**
 * Tells whether the bound account is the owner of a reference: a plain account of the owner's
 * family whose owner id is the reference's.
 *
 * @internal
 * @param {IWalletAccountReadOnly | undefined} account - The bound account, if any.
 * @param {ConfidentialOwnerRef} owner - The owner reference.
 * @returns {Promise<boolean>} True if the account is the owner.
 */
export async function isOwnerAccount (account, owner) {
  if (account === undefined || !canOwn(account) || ownerFamilyOf(account) !== owner.family) return false
  const own = await getOwner(account, FAMILY_STANDARDS[owner.family])
  return own.accountId === owner.accountId
}

/**
 * Checks the options of resolveConfidentialOwner, the stored record included. Reads nothing.
 *
 * @internal
 * @param {ResolveConfidentialOwnerOptions} options - The options.
 * @returns {void} Nothing; returns if the options are valid.
 */
export function checkResolveOptions ({ blockchains, owner, stored, discover, config }) {
  if (blockchains.length === 0 || blockchains.some(blockchain => blockchain.trim() === '')) {
    throw new ValueError("The 'blockchains' option must list the wallets of the WDK, e.g. ['ethereum', 'solana'].")
  }
  const duplicate = blockchains.find((blockchain, index) => blockchains.indexOf(blockchain) !== index)
  if (duplicate !== undefined) throw new ValueError(`The 'blockchains' option lists '${duplicate}' twice.`)

  if (owner !== undefined) {
    checkFamily(owner.family, 'owner.family')
    checkIndex(owner.index, 'owner.index')
    if (owner.blockchain !== undefined && !blockchains.includes(owner.blockchain)) {
      throw new ValueError(`The 'owner.blockchain' option '${owner.blockchain}' is not one of the 'blockchains'.`)
    }
  }

  if (stored !== undefined) {
    validateOwnerRecord(stored)
    if (owner !== undefined && (owner.family !== stored.family || (owner.index ?? 0) !== stored.index)) {
      throw new ValueError(`The stored owner is ${FAMILY_NAMES[stored.family]} account ${stored.index}, but 'owner' asks for ${FAMILY_NAMES[owner.family]} account ${owner.index ?? 0}: the owner never changes on its own. Pass the stored record alone, or move the funds with a private send before you choose another owner.`)
    }
  } else if (discover !== false && config === undefined) {
    throw new ValueError("Discovery signs in each candidate owner and reads its private balance: pass 'config' (the protocol config, with 'apiKey' or 'baseUrl'), or set 'discover: false' to apply the default rule without it.")
  }
}

/**
 * Validates a stored owner record: the format version, the family, the index and an owner id of
 * the family's format that is not a burn id.
 *
 * @param {ConfidentialOwnerRecord} record - The record the app stored.
 * @returns {void} Nothing; returns if the record is valid.
 * @throws {ValueError} If the record is not one resolveConfidentialOwner returned.
 */
function validateOwnerRecord (record) {
  if (record.version !== OWNER_RECORD_VERSION) {
    throw new ValueError(`The 'stored.version' option must be ${OWNER_RECORD_VERSION}, not '${record.version}'.`)
  }
  checkFamily(record.family, 'stored.family')
  checkIndex(record.index, 'stored.index')
  if (!OWNER_ID_FORMATS[record.family].test(record.accountId)) {
    throw new ValueError(`The 'stored.accountId' option '${record.accountId}' is not ${FAMILY_ARTICLES[record.family]} ${FAMILY_NAMES[record.family]} owner id: pass the ownerRecord resolveConfidentialOwner returned.`)
  }
  if (isBurnOwnerId(record.accountId)) {
    throw new ValueError(`The 'stored.accountId' option '${record.accountId}' is an id nobody can sign for.`)
  }
}

/**
 * Returns the record an app stores for an owner: public data only.
 *
 * @internal
 * @param {ConfidentialOwnerRef} owner - The owner.
 * @returns {ConfidentialOwnerRecord} The record.
 */
export function ownerRecordOf ({ accountId, family, index }) {
  return { version: OWNER_RECORD_VERSION, family, index, accountId }
}

/**
 * Reads the accounts of blockchains at an account index through the WDK's getAccount.
 *
 * @internal
 * @param {ConfidentialOwnerWallet} wallet - The WDK instance.
 * @param {string[]} chains - The blockchain names.
 * @param {number} index - The account index.
 * @returns {Promise<Candidate[]>} The accounts, with their owner families.
 * @throws {ValueError} If the WDK does not return the account of a blockchain.
 */
export async function readCandidates (wallet, chains, index) {
  /** @type {Candidate[]} */
  const candidates = []
  for (const blockchain of chains) {
    let account
    try {
      account = await wallet.getAccount(blockchain, index)
    } catch (error) {
      throw new ValueError(`The WDK did not return account ${index} of '${blockchain}' (${errorMessage(error)}).`, { cause: error })
    }
    candidates.push({ blockchain, account, family: ownerFamilyOf(account) })
  }
  return candidates
}

/**
 * Returns the owner a family of candidates gives: the owner id their accounts derive, if one of
 * them is of the family. An account that cannot own a balance is refused, or skipped.
 *
 * @internal
 * @param {Candidate[]} candidates - The accounts of the blockchains at the index.
 * @param {ConfidentialOwnerFamily} family - The family.
 * @param {number} index - The account index.
 * @param {boolean} [skipRefused] - True to return undefined, instead of throwing, for an account that cannot own a balance (default: false).
 * @returns {Promise<OwnerCandidate | undefined>} The owner and one of its accounts, or undefined if no candidate is of the family (or one is refused and skipped).
 * @throws {ConfidentialSwapError} If an account of the family cannot own a balance and 'skipRefused' is not set (reason CONFIDENTIAL_OWNER_UNSUPPORTED).
 * @throws {ValueError} If two accounts of the family have different owner ids.
 */
export async function familyOwner (candidates, family, index, skipRefused = false) {
  const matches = candidates.filter(candidate => candidate.family === family)
  if (matches.length === 0) return undefined

  const unsupported = matches.find(({ account }) => !canOwn(account))
  if (unsupported !== undefined) {
    if (skipRefused) return undefined
    throw refusedOwnerError(unsupported, index)
  }

  const ids = []
  for (const match of matches) ids.push(await ownerIdOf(match, index))
  const distinct = [...new Set(ids)]
  if (distinct.length > 1) {
    throw new ValueError(`The ${FAMILY_NAMES[family]} accounts ${index} of ${listNames(matches.map(match => match.blockchain))} have different owner ids (${distinct.join(', ')}): set 'owner.blockchain' to the one that owns the private balance.`)
  }

  return { owner: { accountId: distinct[0], family, index, blockchain: matches[0].blockchain }, account: matches[0].account }
}

/**
 * Applies the owner rule: the override, or the first of EVM, Solana and Tron the wallet has.
 *
 * @internal
 * @param {ConfidentialOwnerWallet} wallet - The WDK instance.
 * @param {string[]} blockchains - The registered blockchains.
 * @param {ConfidentialOwnerChoice} [choice] - The override, if any.
 * @returns {Promise<OwnerCandidate>} The owner and one of its accounts.
 */
export async function ruleOwner (wallet, blockchains, choice) {
  const index = choice?.index ?? 0
  const chains = choice?.blockchain !== undefined ? [choice.blockchain] : blockchains
  const candidates = await readCandidates(wallet, chains, index)

  for (const family of choice !== undefined ? [choice.family] : FAMILIES) {
    const found = await familyOwner(candidates, family, index)
    if (found !== undefined) return found
  }

  if (choice !== undefined) {
    throw new ValueError(`None of the wallets ${listNames(chains)} is ${FAMILY_ARTICLES[choice.family]} ${FAMILY_NAMES[choice.family]} wallet: register one, or choose another 'owner.family'.`)
  }
  throw new ConfidentialSwapError(`None of the wallets ${listNames(chains)} is an EVM, Solana or Tron wallet: a private balance needs one of them as its owner. Shield from the other chains into a balance owned by an EVM, Solana or Tron account.`, {
    reason: ConfidentialSwapErrorReason.OWNER_UNSUPPORTED
  })
}

/**
 * Returns the owner of a stored record after checking that the wallet still derives it: the
 * account at the record's family and index must give the record's owner id. Never falls back.
 *
 * @internal
 * @param {ConfidentialOwnerWallet} wallet - The WDK instance.
 * @param {string[]} blockchains - The registered blockchains.
 * @param {ConfidentialOwnerRecord} record - The stored record (validated).
 * @param {string} [blockchain] - The blockchain to read the owner account from, if the app named one.
 * @returns {Promise<ConfidentialOwnerRef>} The owner.
 * @throws {ValueError} If no blockchain is a wallet of the record's family.
 * @throws {ConfidentialSwapError} If the account cannot own a balance any more (reason CONFIDENTIAL_OWNER_UNSUPPORTED).
 * @throws {ConfidentialSwapError} If the account derives another owner id (reason CONFIDENTIAL_OWNER_MISMATCH).
 */
export async function storedOwner (wallet, blockchains, record, blockchain) {
  const { family, index, accountId } = record
  const name = `${FAMILY_NAMES[family]} account ${index}`
  const chains = blockchain !== undefined ? [blockchain] : blockchains
  const candidates = (await readCandidates(wallet, chains, index)).filter(candidate => candidate.family === family)
  if (candidates.length === 0) {
    throw new ValueError(`None of the wallets ${listNames(chains)} is ${FAMILY_ARTICLES[family]} ${FAMILY_NAMES[family]} wallet: register the ${FAMILY_NAMES[family]} wallet of the stored owner (${name}).`)
  }

  const refused = candidates.find(({ account }) => !canOwn(account))
  if (refused !== undefined) throw refusedOwnerError(refused, index)

  let derived
  for (const candidate of candidates) {
    const id = await ownerIdOf(candidate, index)
    if (id === accountId) return { accountId, family, index, blockchain: candidate.blockchain }
    derived ??= `${name} on '${candidate.blockchain}' is ${id}`
  }
  throw new ConfidentialSwapError(`The stored owner ${accountId} (${name}) is not an account of this wallet: ${derived}. The seed or the wallet changed: restore the wallet the owner was created with. The owner is never replaced on its own.`, {
    reason: ConfidentialSwapErrorReason.OWNER_MISMATCH
  })
}

/**
 * Returns the owner id of a candidate account.
 *
 * @param {Candidate} candidate - The candidate, of an owner family.
 * @param {number} index - The account index.
 * @returns {Promise<string>} The owner id.
 */
async function ownerIdOf ({ blockchain, account, family }, index) {
  const name = FAMILY_NAMES[/** @type {ConfidentialOwnerFamily} */ (family)]
  try {
    return (await getOwner(account, getSigningStandard(account, 'resolveConfidentialOwner'))).accountId
  } catch (error) {
    if (error instanceof WdkError) throw error
    throw new ProviderError(`The wallet failed to return the address of ${name} account ${index} on '${blockchain}': ${errorMessage(error)}`, {
      reason: NearIntentsErrorReason.OWNER_READ_FAILED, cause: error
    })
  }
}

/**
 * Lists blockchain names for messages: 'a', 'a' and 'b', 'a', 'b' and 'c'.
 *
 * @param {string[]} names - The names.
 * @returns {string} The list.
 */
function listNames (names) {
  const quoted = names.map(name => `'${name}'`)
  return quoted.length === 1 ? quoted[0] : `${quoted.slice(0, -1).join(', ')} and ${quoted[quoted.length - 1]}`
}
