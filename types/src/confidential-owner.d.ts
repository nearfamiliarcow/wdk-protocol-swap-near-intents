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

import type { IWalletAccountReadOnly } from '@tetherto/wdk-wallet'

import type { ConfidentialBalanceEntry, NearIntentsSwidgeProtocolConfig } from './near-intents-swidge-protocol.js'

/** The wallet family of a NEAR Confidential Balance owner: 'evm', 'solana' or 'tron'. */
export type ConfidentialOwnerFamily = 'evm' | 'solana' | 'tron'

/**
 * The owner of a wallet's NEAR Confidential Balance, as resolveConfidentialOwner returns it and
 * 'confidentialBalance.owner' takes it. Public data: store it with the app's settings.
 */
export type ConfidentialOwnerRef = {
  /** The owner id, as getConfidentialAccountId returns it: the lowercase 0x address of an EVM account, '0x' and the 20 address bytes of a Tron account, the 64 hex characters of a Solana public key. */
  accountId: string
  /** The wallet family of the owner account. */
  family: ConfidentialOwnerFamily
  /** The account index of the owner account in its wallet. */
  index: number
  /** The WDK blockchain name the owner account was read from, e.g. 'ethereum' (named in errors only). */
  blockchain?: string
}

/** The owner chosen by the app instead of the default rule. */
export type ConfidentialOwnerChoice = {
  /** The wallet family of the owner. */
  family: ConfidentialOwnerFamily
  /** The account index, an integer from 0 to 2147483647 (default: 0). */
  index?: number
  /** The WDK blockchain to read the owner account from, one of 'blockchains' (default: every listed blockchain of the family, which must agree on the owner id). */
  blockchain?: string
}

/**
 * The record of a wallet's owner that the app stores and passes back to resolveConfidentialOwner
 * as 'stored', so that the owner never changes on its own. Public data only (no token, no key):
 * JSON-safe, e.g. { version: 1, family: 'evm', index: 0, accountId: '0x724a...' }.
 */
export type ConfidentialOwnerRecord = {
  /** The format version of the record: 1. */
  version: 1
  /** The wallet family of the owner account. */
  family: ConfidentialOwnerFamily
  /** The account index of the owner account in its wallet. */
  index: number
  /** The owner id. */
  accountId: string
}

/**
 * The private balance of a funded candidate that discovery did not choose as the owner: the app
 * can offer a private send from it to the owner to merge the two balances.
 */
export type ConfidentialOwnerBalance = {
  /** The owner id of the candidate. */
  accountId: string
  /** The wallet family of the candidate account. */
  family: ConfidentialOwnerFamily
  /** The account index of the candidate account. */
  index: number
  /** The WDK blockchain the candidate account was read from. */
  blockchain?: string
  /** The tokens of its private balance, as getConfidentialBalances returns them. */
  balances: ConfidentialBalanceEntry[]
}

/** The result of resolveConfidentialOwner. */
export type ResolvedConfidentialOwner = {
  /** The owner: pass it to every protocol instance as 'confidentialBalance.owner'. */
  owner: ConfidentialOwnerRef
  /** The record to store with the app's data and pass back as 'stored' on every later run. */
  ownerRecord: ConfidentialOwnerRecord
  /** The funded candidates discovery did not choose, in the default order (empty without discovery). */
  otherBalances: ConfidentialOwnerBalance[]
  /** How the owner was chosen: from the stored record, by the funds discovery found, or by the owner rule (no funds found, or no discovery). */
  source: 'stored' | 'funds' | 'rule'
}

/** The options of resolveConfidentialOwner. */
export type ResolveConfidentialOwnerOptions = {
  /** The blockchain names the app registered its wallets under, as passed to the WDK's registerWallet. */
  blockchains: string[]
  /** The owner chosen by the app, e.g. its main chain (default: EVM account 0 if the wallet has an EVM wallet, else Solana account 0, else Tron account 0). It is the owner when no candidate is funded or discovery is off; with discovery it is the first candidate, and a funded candidate wins over it. With 'stored', it must name the stored family and index. */
  owner?: ConfidentialOwnerChoice
  /** The record of an earlier run: its owner is returned after a check, nothing is signed or requested, and neither the rule nor discovery runs. */
  stored?: ConfidentialOwnerRecord
  /** False to skip discovery and apply the rule without signing, e.g. for a wallet just created in the app or a hardware wallet (default: true when no record is stored). */
  discover?: boolean
  /** The protocol config discovery signs in and reads balances with ('apiKey' or 'baseUrl'; 'confidentialBalance.owner' is ignored). Required for discovery. */
  config?: NearIntentsSwidgeProtocolConfig
}

/** The part of a WDK instance resolveConfidentialOwner uses: its public getAccount. */
export type ConfidentialOwnerWallet = {
  /** Returns the account of a blockchain at an index (WDK getAccount). */
  getAccount: (blockchain: string, index?: number) => Promise<IWalletAccountReadOnly>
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
 * @param wallet - The WDK instance (or anything with its getAccount).
 * @param options - The registered blockchains, the stored record, the owner chosen by the app, and the discovery settings.
 * @returns The owner, the record to store, the other funded candidates and how the owner was chosen.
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
export function resolveConfidentialOwner (wallet: ConfidentialOwnerWallet, options: ResolveConfidentialOwnerOptions): Promise<ResolvedConfidentialOwner>
