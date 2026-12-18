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

/** The options of resolveConfidentialOwner. */
export type ResolveConfidentialOwnerOptions = {
  /** The blockchain names the app registered its wallets under, as passed to the WDK's registerWallet. */
  blockchains: string[]
  /** The owner chosen by the app (default: EVM account 0 if the wallet has an EVM wallet, else Solana account 0, else Tron account 0). */
  owner?: ConfidentialOwnerChoice
}

/** The part of a WDK instance resolveConfidentialOwner uses: its public getAccount. */
export type ConfidentialOwnerWallet = {
  /** Returns the account of a blockchain at an index (WDK getAccount). */
  getAccount: (blockchain: string, index?: number) => Promise<IWalletAccountReadOnly>
}

/**
 * Chooses the owner of a wallet's NEAR Confidential Balance: one owner for every chain of the
 * wallet, so that shields from any chain land in one private balance. Call it once, after the
 * wallets are registered, and pass the result to every protocol instance as
 * 'confidentialBalance.owner' (store it: it is public data).
 *
 * The default rule is fixed: EVM account 0 if the wallet has an EVM wallet, else Solana account 0,
 * else Tron account 0. 'owner' picks another family, account index or blockchain. An account whose
 * address is not the key it signs with (an ERC-4337 or Safe smart account, a Tron gas-free account,
 * a gasless account of an unknown package) cannot own a private balance: it is refused, and the
 * rule never moves on to another family by itself (register the plain wallet of the same seed and
 * set 'owner'). Solana gasless and EVM 7702 gasless accounts can own one. The same seed and the
 * same wallets give the same owner.
 * Changing the owner later hides the funds of the old owner's balance from the app until they are
 * moved with a private send from the old owner.
 *
 * Reads the accounts through the WDK's public getAccount and their addresses only: nothing is
 * signed, no key is read and no request is sent.
 *
 * @example
 * const owner = await resolveConfidentialOwner(wdk, { blockchains: ['ethereum', 'solana', 'bitcoin'] })
 * wdk.registerProtocol('ethereum', 'near-intents', NearIntentsSwidgeProtocol, { apiKey, confidentialBalance: { owner } })
 * @param wallet - The WDK instance (or anything with its getAccount).
 * @param options - The registered blockchains and the owner chosen by the app, if any.
 * @returns The owner: owner id, family, account index and blockchain.
 * @throws {ValueError} If 'blockchains' is empty, lists a blank name or lists a name twice.
 * @throws {ValueError} If 'owner.family' is not 'evm', 'solana' or 'tron'.
 * @throws {ValueError} If 'owner.index' is not an integer from 0 to 2147483647.
 * @throws {ValueError} If 'owner.blockchain' is not one of 'blockchains'.
 * @throws {ValueError} If the WDK does not return the account of a listed blockchain (e.g. no wallet is registered for it).
 * @throws {ValueError} If 'owner' is set and none of the blockchains is a wallet of its family.
 * @throws {ValueError} If two plain accounts of the owner family have different owner ids (custom derivation paths): set 'owner.blockchain'.
 * @throws {ConfidentialSwapError} If the chosen account's address is not the key it signs with: an ERC-4337 or Safe smart account, a Tron gas-free account or a gasless account of an unknown package (reason CONFIDENTIAL_OWNER_UNSUPPORTED; the message names the plain wallet to register).
 * @throws {ConfidentialSwapError} If 'owner' is not set and no blockchain is an EVM, Solana or Tron wallet, e.g. a Bitcoin-only wallet (reason CONFIDENTIAL_OWNER_UNSUPPORTED).
 * @throws {DisposalError} If the owner account has been disposed (the wallet's error, passed through unchanged, like every WDK error of the wallet).
 * @throws {ProviderError} If the wallet fails to return the address of the owner account with an error that is not a WDK error (reason OWNER_READ_FAILED).
 */
export function resolveConfidentialOwner (wallet: ConfidentialOwnerWallet, options: ResolveConfidentialOwnerOptions): Promise<ConfidentialOwnerRef>
