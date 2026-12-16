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

// Detection of gasless and smart accounts by duck-typing on their documented methods and
// configuration, never by class identity: accounts may be policy Proxies
// (`@tetherto/wdk-policies`) or come from another copy of a wallet package. Signals per package:
//
// - `@tetherto/wdk-wallet-evm-erc-4337`: `getUserOperationReceipt()`. Mode from `_config`:
//   `useNativeCoins` (gas in ETH), `isSponsored` (paymaster pays), else the `paymasterToken`.
//   `hash` is the UserOperation hash, not the bundle transaction hash.
// - `@tetherto/wdk-wallet-solana-gasless`: `getPaymasterTokenBalance()` and a Kora
//   `_paymaster.getPaymentInstruction()`. Fees always in `_config.paymasterToken`.
// - `@tetherto/wdk-wallet-ton-gasless`: `getPaymasterTokenBalance()` and `_tonApiClient.gasless`.
//   Fees in `_config.paymasterToken`; jetton transfers only.
// - `@tetherto/wdk-wallet-tron-gasfree`: `_getGasfreeAccount()` or `_config.gasFreeProvider`.
//   Fees in the transferred token; TRC-20 transfers only; `hash` is the gas-free provider's
//   transfer id.

/** @typedef {import('@tetherto/wdk-wallet').IWalletAccountReadOnly} IWalletAccountReadOnly */

/** @typedef {import('./near-intents-swidge-protocol.js').NetworkFeeMode} NetworkFeeMode */
/** @typedef {import('./near-intents-swidge-protocol.js').DepositHashType} DepositHashType */

/**
 * How a wallet account pays network fees and what its returned transaction hash identifies.
 *
 * @internal
 * @typedef {Object} AccountFeeProfile
 * @property {'standard' | 'evm-erc-4337' | 'solana-gasless' | 'ton-gasless' | 'tron-gasfree' | 'gasless'} kind - The detected account kind: 'standard' for a regular account, 'gasless' for a paymaster account of no specific known package.
 * @property {NetworkFeeMode} feeMode - How the account pays network fees.
 * @property {string} [feeToken] - In 'token' mode, the fee token's contract address, or 'source-token' when fees are paid in the transferred token. Undefined if the account does not expose it.
 * @property {boolean} nativeSends - False if the account cannot send the chain's native token.
 * @property {DepositHashType} hashType - What the hash returned by the wallet identifies: an on-chain transaction, an ERC-4337 UserOperation, or a gas-free provider transfer.
 */

/**
 * The fee profile of a standard account, which pays network fees in the native token.
 *
 * @type {AccountFeeProfile}
 */
const STANDARD = Object.freeze({ kind: 'standard', feeMode: 'native', nativeSends: true, hashType: 'transaction' })

/**
 * Reads a property without letting a throwing getter or Proxy trap escape.
 *
 * @param {unknown} target - The object to read from; null and undefined yield undefined.
 * @param {string} key - The name of the property to read.
 * @returns {unknown} The property's value, or undefined if the target is nullish or the read throws.
 */
function read (target, key) {
  try {
    return target == null ? undefined : /** @type {Record<string, unknown>} */ (target)[key]
  } catch {
    return undefined
  }
}

/**
 * Tells whether an object has a method of the given name, without letting a throwing getter or
 * Proxy trap escape.
 *
 * @param {unknown} target - The object to inspect.
 * @param {string} key - The method name.
 * @returns {boolean} True if the object has a method of that name.
 */
function hasMethod (target, key) {
  return typeof read(target, key) === 'function'
}

/**
 * Reads the paymaster token address from an account configuration, given either as an address
 * string or as an object with an 'address' property.
 *
 * @param {unknown} config - The account configuration.
 * @returns {string | undefined} The configured paymaster token address, or undefined if none is set.
 */
function paymasterToken (config) {
  const token = read(config, 'paymasterToken')
  const address = typeof token === 'string' ? token : read(token, 'address')
  return typeof address === 'string' && address !== '' ? address : undefined
}

/**
 * Detects how an account pays network fees, by duck-typing on the methods and configuration of
 * the WDK gasless and smart-account wallet packages. An undefined or unrecognised account gets
 * the standard profile (native fees, on-chain transaction hashes).
 *
 * @internal
 * @param {IWalletAccountReadOnly} [account] - The wallet account (possibly a policy Proxy), or undefined if none is bound.
 * @returns {AccountFeeProfile} The account's fee profile.
 */
export function getAccountFeeProfile (account) {
  if (account === undefined) return STANDARD

  const config = read(account, '_config')

  if (hasMethod(account, 'getUserOperationReceipt')) {
    const useNative = read(config, 'useNativeCoins') === true
    const sponsored = read(config, 'isSponsored') === true
    return {
      kind: 'evm-erc-4337',
      feeMode: useNative ? 'native' : sponsored ? 'sponsored' : 'token',
      feeToken: useNative || sponsored ? undefined : paymasterToken(config),
      nativeSends: true,
      hashType: 'user-operation'
    }
  }

  if (hasMethod(account, '_getGasfreeAccount') || read(config, 'gasFreeProvider') !== undefined) {
    return { kind: 'tron-gasfree', feeMode: 'token', feeToken: 'source-token', nativeSends: false, hashType: 'gasfree-transfer' }
  }

  if (hasMethod(account, 'getPaymasterTokenBalance')) {
    const feeToken = paymasterToken(config)

    if (read(read(account, '_tonApiClient'), 'gasless') !== undefined || read(config, 'tonApiClient') !== undefined) {
      return { kind: 'ton-gasless', feeMode: 'token', feeToken, nativeSends: false, hashType: 'transaction' }
    }

    if (hasMethod(read(account, '_paymaster'), 'getPaymentInstruction')) {
      return { kind: 'solana-gasless', feeMode: 'token', feeToken, nativeSends: true, hashType: 'transaction' }
    }

    return { kind: 'gasless', feeMode: 'token', feeToken, nativeSends: true, hashType: 'transaction' }
  }

  return STANDARD
}

/**
 * Compares two token contract addresses: 0x addresses ignore letter case, others are compared
 * exactly.
 *
 * @internal
 * @param {string | undefined} a - The first contract address.
 * @param {string} [b] - The second contract address.
 * @returns {boolean} True if both are set and denote the same contract.
 */
export function sameToken (a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false
  if (a.startsWith('0x') && b.startsWith('0x')) return a.toLowerCase() === b.toLowerCase()
  return a === b
}
