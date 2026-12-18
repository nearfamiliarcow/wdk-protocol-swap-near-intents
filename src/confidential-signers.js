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

import { ProviderError, UnsupportedOperationError } from '@tetherto/wdk-wallet/protocols'
import { sha256 } from '@noble/hashes/sha2.js'
import { keccak_256 as keccak256 } from '@noble/hashes/sha3.js'
import { base58, base58check, hex } from '@scure/base'

import { detectAccountFamily } from './chains.js'
import { isEvmAddress, isNearImplicitAccount, isTronAddress } from './addresses.js'
import { getAccountFeeProfile } from './account-types.js'
import { NearIntentsErrorReason } from './errors.js'
import { walletError } from './wallet-errors.js'

// The owner of a NEAR Confidential Balance is the host account itself: the module signs only
// with `account.sign(payload)`, the wallet's message signature, and never reads key material.
// Per standard (1Click MultiPayload):
// - erc191 (WalletAccountEvm): owner id is the lowercase 0x address; the wallet signs
//   keccak256("\x19Ethereum Signed Message:\n" + length + payload) and returns 0x r s v, v 27/28.
// - tip191 (WalletAccountTron): owner id is 0x + the 20 address bytes of the base58check address
//   (the 0x41 prefix dropped); the wallet signs with the "\x19TRON Signed Message:\n" prefix.
// - raw_ed25519 (WalletAccountSolana): owner id is the hex of the 32-byte public key; the wallet
//   signs the UTF-8 payload bytes and returns the 64-byte signature as hex.

/** @typedef {import('@tetherto/wdk-wallet').IWalletAccount} IWalletAccount */
/** @typedef {import('@tetherto/wdk-wallet').IWalletAccountReadOnly} IWalletAccountReadOnly */

/** @typedef {import('./near-intents-swidge-protocol.js').ConfidentialSigningStandard} ConfidentialSigningStandard */

/**
 * The NEAR Confidential Balance owner of an account.
 *
 * @internal
 * @typedef {Object} ConfidentialOwner
 * @property {ConfidentialSigningStandard} standard - The signing standard of the account's family.
 * @property {string} address - The account's address, as the wallet returns it.
 * @property {string} accountId - The owner id 1Click knows the account by.
 */

/**
 * A payload signed by the account, in the 1Click MultiPayload format.
 *
 * @internal
 * @typedef {Object} SignedPayload
 * @property {ConfidentialSigningStandard} standard - The signing standard.
 * @property {string} payload - The signed payload, unchanged.
 * @property {string} signature - The signature: 'secp256k1:<base58 of 65 bytes>' or 'ed25519:<base58 of 64 bytes>'.
 * @property {string} [public_key] - The signer's public key, 'ed25519:<base58>', for raw_ed25519 only.
 */

/**
 * The signing standard of each supported account family.
 *
 * @type {Readonly<Record<string, ConfidentialSigningStandard>>}
 */
const STANDARDS = Object.freeze({ evm: 'erc191', sol: 'raw_ed25519', tron: 'tip191' })

/** The length of a secp256k1 signature with its recovery byte. */
const SECP256K1_SIGNATURE_LENGTH = 65

/** The length of an ed25519 signature. */
const ED25519_SIGNATURE_LENGTH = 64

/** The recovery byte values the wallets return, which 1Click wants as 0 and 1. */
const RECOVERY_OFFSET = 27

/** The base58check coder of Tron addresses. */
const TRON_BASE58CHECK = base58check(sha256)

/** The length of the version prefix (0x41) of a decoded Tron address. */
const TRON_PREFIX_LENGTH = 1

/** The prefix of a 0x owner id (EVM and Tron owners). */
const HEX_PREFIX = '0x'

/** A hex digit of the EIP-55 hash from which the address letter at its position is upper case. */
const EIP55_UPPER_NIBBLE = 8

/** The number of hex digits of a 0x owner id (20 address bytes). */
const HEX_OWNER_ID_DIGITS = 40

/** The largest number of significant hex digits of an address below 0x10000. */
const SMALL_ADDRESS_DIGITS = 4

/** Hex digits that are one digit repeated (the zero address or key, 0xffff..., ...). */
const ONE_DIGIT_REPEATED = /^(.)\1*$/

/** The digits of a 0x id below 0x10000: the zero address, the precompiles and 0x...dEaD. */
const BELOW_0X10000 = new RegExp(`^0{${HEX_OWNER_ID_DIGITS - SMALL_ADDRESS_DIGITS}}`)

/** The digits of the burn address '0xdead' followed by zeros. */
const DEAD_THEN_ZEROS = /^dead0+$/

/** The errors a wallet signature may pass through unchanged: the disposal of the account. */
const SIGN_CONTRACT = ['DisposalError']

/**
 * Why an account of an owner family cannot own a NEAR Confidential Balance.
 *
 * @internal
 * @typedef {Object} OwnerRefusal
 * @property {string} name - What the account is, e.g. 'an ERC-4337 smart account'.
 * @property {string} why - Why intents.near would not verify its signature for its address.
 * @property {string} advice - What to register for the owner instead, and what the account is still good for.
 */

/**
 * The account kinds (account-types.js) of an owner family that cannot own a NEAR Confidential
 * Balance: intents.near verifies a signature for the address the account reports, and the
 * address of these accounts is not the key their sign() signs with (DESIGN-OWNER.md, checked in
 * the published packages). A Solana gasless account can: it reports and signs with the key of
 * the plain Solana wallet, and the paymaster only pays the transaction fee. So can an EVM 7702
 * gasless account: its address is the EOA and it signs with the EOA. An unknown paymaster
 * account is refused (fail closed). Sign-ins and spends are off-chain signatures, so no owner
 * ever needs a gas feature.
 */
const REFUSED_KINDS = Object.freeze({
  'evm-erc-4337': { name: 'an ERC-4337 smart account', why: 'its address is a smart contract (a Safe), not the key it signs with' },
  'tron-gasfree': { name: 'a Tron gas-free account', why: 'its address is a GasFree contract account, not the key it signs with' },
  gasless: { name: 'a gasless account of an unknown wallet package', why: 'the module cannot tell whether its address is the key it signs with' }
})

/** The plain wallet package of each owner family, named in the refusal advice. */
const PLAIN_WALLETS = Object.freeze({ evm: 'EVM wallet (@tetherto/wdk-wallet-evm)', sol: 'Solana wallet (@tetherto/wdk-wallet-solana)', tron: 'Tron wallet (@tetherto/wdk-wallet-tron)' })

/**
 * Tells why an account of an owner family cannot own a NEAR Confidential Balance, if it cannot:
 * the one owner rule of both the per-instance owner and resolveConfidentialOwner.
 *
 * @internal
 * @param {IWalletAccountReadOnly} account - The wallet account.
 * @returns {OwnerRefusal | undefined} The refusal, or undefined if the account is not a refused kind or not of an owner family (the family is checked apart).
 */
export function ownerRefusal (account) {
  const kind = getAccountFeeProfile(account).kind
  const family = detectAccountFamily(account) ?? ''
  if (!Object.hasOwn(REFUSED_KINDS, kind) || !Object.hasOwn(PLAIN_WALLETS, family)) return undefined
  return {
    ...REFUSED_KINDS[/** @type {keyof typeof REFUSED_KINDS} */ (kind)],
    advice: `Register the plain ${PLAIN_WALLETS[/** @type {keyof typeof PLAIN_WALLETS} */ (family)]} of the same seed for the owner, and keep this account for funding: a shield from it is a normal send.`
  }
}

/**
 * Tells whether an account can own a NEAR Confidential Balance: plain EVM, Solana and Tron
 * accounts, EVM 7702 gasless and Solana gasless accounts can; ERC-4337 smart accounts, Tron gas-free accounts,
 * unknown gasless accounts and every other family (Bitcoin, TON, Aptos, unknown) cannot.
 *
 * @internal
 * @param {IWalletAccountReadOnly} account - The wallet account.
 * @returns {boolean} True if the account can own a NEAR Confidential Balance.
 */
export function hasSigningStandard (account) {
  return Object.hasOwn(STANDARDS, detectAccountFamily(account) ?? '') && ownerRefusal(account) === undefined
}

/**
 * Builds the message of a refused owner account for a ConfidentialSwapError.
 *
 * @internal
 * @param {IWalletAccountReadOnly} account - The wallet account, which cannot own a balance.
 * @returns {string} The message.
 */
export function ownerUnsupportedMessage (account) {
  const refusal = ownerRefusal(account)
  if (refusal === undefined) return 'This account has no NEAR Confidential Balance: only EVM, Solana and Tron accounts can own one. Nothing was sent.'
  return `This account is ${refusal.name}: ${refusal.why}, so it cannot own a NEAR Confidential Balance. ${refusal.advice} Nothing was sent.`
}

/**
 * Returns the NEAR Confidential Balance signing standard of an account: erc191 for EVM accounts,
 * raw_ed25519 for Solana accounts and tip191 for Tron accounts.
 *
 * @internal
 * @param {IWalletAccountReadOnly} account - The wallet account.
 * @param {string} method - The calling public method, named in the error.
 * @returns {ConfidentialSigningStandard} The signing standard.
 * @throws {UnsupportedOperationError} If the account has no signing standard (see {@link hasSigningStandard}).
 */
export function getSigningStandard (account, method) {
  if (!hasSigningStandard(account)) {
    const refusal = ownerRefusal(account)
    throw new UnsupportedOperationError(refusal === undefined
      ? `${method} (only EVM, Solana and Tron accounts own a NEAR Confidential Balance)`
      : `${method} (${refusal.name} cannot own a NEAR Confidential Balance: ${refusal.why}. ${refusal.advice})`)
  }
  return STANDARDS[/** @type {string} */ (detectAccountFamily(account))]
}

/**
 * Returns the NEAR Confidential Balance owner of an account: its standard, its address and the
 * owner id derived from the address.
 *
 * @internal
 * @param {IWalletAccountReadOnly} account - The wallet account.
 * @param {ConfidentialSigningStandard} standard - The account's signing standard.
 * @returns {Promise<ConfidentialOwner>} The owner.
 */
export async function getOwner (account, standard) {
  const address = await account.getAddress()

  let accountId
  if (standard === 'erc191') accountId = address.toLowerCase()
  else if (standard === 'raw_ed25519') accountId = hex.encode(base58.decode(address))
  else accountId = tronOwnerId(address)

  return { standard, address, accountId }
}

/**
 * Returns the owner id of a Tron address: '0x' and the 20 address bytes of the base58check
 * address in lowercase hex, the 0x41 prefix dropped.
 *
 * @param {string} address - A Tron 'T...' address with a valid base58check checksum.
 * @returns {string} The owner id: '0x' and 40 lowercase hex characters.
 */
function tronOwnerId (address) {
  return `${HEX_PREFIX}${hex.encode(TRON_BASE58CHECK.decode(address).subarray(TRON_PREFIX_LENGTH))}`
}

/**
 * Tells whether a 0x address in mixed letter case carries a valid EIP-55 checksum.
 *
 * @see https://eips.ethereum.org/EIPS/eip-55
 * @param {string} address - A '0x' address of 40 hex characters.
 * @returns {boolean} True if the letter case matches the EIP-55 checksum of the address.
 */
function hasEip55Checksum (address) {
  const digits = address.slice(HEX_PREFIX.length)
  const hash = hex.encode(keccak256(new TextEncoder().encode(digits.toLowerCase())))
  return [...digits].every((char, index) => {
    if (!/[a-f]/i.test(char)) return true
    const upper = Number.parseInt(hash[index], 16) >= EIP55_UPPER_NIBBLE
    return upper ? char === char.toUpperCase() : char === char.toLowerCase()
  })
}

/**
 * Reads a NEAR Confidential Balance owner id given as a recipient, in one of the formats of the
 * supported families: '0x' and 40 hex characters (an EVM owner, erc191, or a Tron owner,
 * tip191), a Tron 'T...' address (a Tron owner, read as its 0x owner id), or 64 hex characters
 * (a Solana owner, raw_ed25519). A 0x id in mixed letter case must carry a valid EIP-55
 * checksum; a Tron address must carry a valid base58check checksum (isTronAddress); a
 * 64-character id must be lowercase, as owner ids are. A Solana base58 address is not an owner
 * id.
 *
 * @internal
 * @param {string} value - The recipient to read.
 * @returns {string | undefined} The owner id in lowercase, or undefined if the value is not an owner id.
 */
export function parseOwnerId (value) {
  if (isNearImplicitAccount(value)) return value
  if (isTronAddress(value)) return tronOwnerId(value)
  if (!isEvmAddress(value)) return undefined

  return !hasOwnerIdChecksum(value) || hasEip55Checksum(value) ? value.toLowerCase() : undefined
}

/**
 * Tells whether an owner id is a 0x id (an EVM or Tron owner), not a 64-character id (a Solana
 * owner).
 *
 * @internal
 * @param {string} accountId - An owner id, as parseOwnerId returns it.
 * @returns {boolean} True for a 0x owner id.
 */
export function isHexOwnerId (accountId) {
  return accountId.startsWith(HEX_PREFIX)
}

/**
 * Returns the hex digits of an owner id: without the '0x' prefix of an EVM or Tron owner id.
 *
 * @param {string} accountId - An owner id.
 * @returns {string} The hex digits.
 */
function ownerIdDigits (accountId) {
  return isHexOwnerId(accountId) ? accountId.slice(HEX_PREFIX.length) : accountId
}

/**
 * Tells whether a 0x owner id, as the caller gave it, carries a checksum: a Tron 'T...' address
 * carries its base58check checksum; a 0x id carries an EIP-55 checksum when its letters are in
 * mixed case. A 0x id in one letter case, or with no letters, carries none.
 *
 * @internal
 * @param {string} value - A '0x' id of 40 hex characters, or a Tron 'T...' address.
 * @returns {boolean} True for a Tron address or a 0x id in mixed letter case.
 */
export function hasOwnerIdChecksum (value) {
  if (isTronAddress(value)) return true
  const digits = ownerIdDigits(value)
  return digits !== digits.toLowerCase() && digits !== digits.toUpperCase()
}

/**
 * Tells whether an owner id is one nobody can sign for, by an obvious pattern: one hex digit
 * repeated (the zero address or key included); for a 0x id (EVM or Tron owner) also an address
 * below 0x10000 (the precompiles and the burn address 0x...dEaD) and '0xdead' followed by zeros.
 * Other ids nobody controls (contracts, smart accounts, lost keys) cannot be told apart from an
 * owner's id.
 *
 * @internal
 * @param {string} accountId - An owner id in lowercase, as parseOwnerId returns it.
 * @returns {boolean} True if the id matches a burn pattern.
 */
export function isBurnOwnerId (accountId) {
  const digits = ownerIdDigits(accountId)
  if (ONE_DIGIT_REPEATED.test(digits)) return true
  return isHexOwnerId(accountId) && (BELOW_0X10000.test(digits) || DEAD_THEN_ZEROS.test(digits))
}

/**
 * Builds the error of a signature in an unexpected format.
 *
 * @param {string} problem - What is wrong with the signature.
 * @returns {ProviderError} A ProviderError with reason INTENT_SIGN_FAILED.
 */
function malformedSignature (problem) {
  return new ProviderError(`The wallet returned a signature in an unexpected format (${problem}). Nothing was sent.`, {
    reason: NearIntentsErrorReason.INTENT_SIGN_FAILED
  })
}

/**
 * Decodes the hex signature a wallet returns, with or without a '0x' prefix.
 *
 * @param {unknown} signature - The wallet's return value.
 * @param {number} length - The expected length, in bytes.
 * @returns {Uint8Array} The signature bytes.
 * @throws {ProviderError} If the value is not a hex string of the expected length (reason INTENT_SIGN_FAILED).
 */
function decodeSignature (signature, length) {
  const text = typeof signature === 'string' ? signature.replace(/^0x/i, '') : ''
  if (!/^[0-9a-f]*$/i.test(text) || text.length !== length * 2) {
    throw malformedSignature(`expected ${length} bytes as hex`)
  }
  return hex.decode(text.toLowerCase())
}

/**
 * Signs a payload with the account's message signature, `account.sign(payload)`, and returns it
 * in the 1Click MultiPayload format. The payload is passed to the wallet unchanged. For erc191
 * and tip191 the recovery byte 27 or 28 becomes 0 or 1; raw_ed25519 adds the public key.
 *
 * @internal
 * @param {IWalletAccount} account - The wallet account that signs.
 * @param {ConfidentialOwner} owner - The account's owner: standard and address.
 * @param {string} payload - The exact payload string to sign.
 * @returns {Promise<SignedPayload>} The signed payload.
 * @throws {DisposalError} If the account has been disposed (the wallet's error, passed through unchanged).
 * @throws {SwidgeError} If a wallet policy denies the signature (reason POLICY_VIOLATION).
 * @throws {ProviderError} If the wallet fails to sign, or returns a signature in an unexpected format (reason INTENT_SIGN_FAILED).
 */
export async function signPayload (account, owner, payload) {
  let signature
  try {
    signature = await account.sign(payload)
  } catch (error) {
    throw walletError(error, {
      contract: SIGN_CONTRACT,
      reason: NearIntentsErrorReason.INTENT_SIGN_FAILED,
      native: true,
      action: 'sign the NEAR Confidential Balance payload'
    })
  }

  if (owner.standard === 'raw_ed25519') {
    const bytes = decodeSignature(signature, ED25519_SIGNATURE_LENGTH)
    return {
      standard: owner.standard,
      payload,
      public_key: `ed25519:${owner.address}`,
      signature: `ed25519:${base58.encode(bytes)}`
    }
  }

  const bytes = decodeSignature(signature, SECP256K1_SIGNATURE_LENGTH)
  const recovery = bytes[SECP256K1_SIGNATURE_LENGTH - 1] - RECOVERY_OFFSET
  if (recovery !== 0 && recovery !== 1) {
    throw malformedSignature(`recovery byte ${bytes[SECP256K1_SIGNATURE_LENGTH - 1]}, expected 27 or 28`)
  }
  bytes[SECP256K1_SIGNATURE_LENGTH - 1] = recovery

  return { standard: owner.standard, payload, signature: `secp256k1:${base58.encode(bytes)}` }
}
