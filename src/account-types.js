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

/**
 * Detection of gasless and smart accounts (D18) by duck-typing on their documented methods
 * and configuration, never by class identity: accounts may be policy Proxies
 * (`@tetherto/wdk-policies`) or come from another copy of a wallet package. Checked against:
 *
 * - `@tetherto/wdk-wallet-evm-erc-4337` 1.0.0-beta.28: `getUserOperationReceipt()`. Mode from
 *   `_config`: `useNativeCoins` (gas in ETH), `isSponsored` (paymaster pays), else the
 *   `paymasterToken`. `hash` is the UserOperation hash, not the bundle transaction hash.
 * - `@tetherto/wdk-wallet-solana-gasless` 1.0.0-beta.10: `getPaymasterTokenBalance()` and a Kora
 *   `_paymaster.getPaymentInstruction()`. Fees always in `_config.paymasterToken`.
 * - `@tetherto/wdk-wallet-ton-gasless` 1.0.0-beta.19: `getPaymasterTokenBalance()` and
 *   `_tonApiClient.gasless`. Fees in `_config.paymasterToken`; jetton transfers only.
 * - `@tetherto/wdk-wallet-tron-gasfree` 1.0.0-beta.16: `_getGasfreeAccount()` or
 *   `_config.gasFreeProvider`. Fees in the transferred token; TRC-20 transfers only; `hash` is
 *   the gas-free provider's transfer id.
 */

/**
 * @typedef {'native' | 'token' | 'sponsored'} NetworkFeeMode
 */

/**
 * @typedef {Object} AccountFeeProfile
 * @property {'standard' | 'evm-erc-4337' | 'solana-gasless' | 'ton-gasless' | 'tron-gasfree' | 'gasless'} kind - The account kind.
 * @property {NetworkFeeMode} feeMode - How the account pays network fees.
 * @property {string | 'source-token'} [feeToken] - The fee token's contract address in 'token' mode ('source-token': the transferred token). Undefined if the account does not expose it.
 * @property {boolean} nativeSends - False if the account cannot send the chain's native token.
 * @property {'transaction' | 'user-operation' | 'gasfree-transfer'} hashType - What the wallet's returned 'hash' identifies.
 */

/** @type {AccountFeeProfile} */
const STANDARD = Object.freeze({ kind: 'standard', feeMode: 'native', nativeSends: true, hashType: 'transaction' })

/**
 * Reads a property without letting a throwing getter or Proxy trap escape.
 *
 * @param {any} target - The object.
 * @param {string} key - The property.
 * @returns {any} The value, or undefined.
 */
function read (target, key) {
  try {
    return target == null ? undefined : target[key]
  } catch {
    return undefined
  }
}

/**
 * @param {any} target - The object.
 * @param {string} key - The method name.
 * @returns {boolean} True if the object has a method of that name.
 */
function hasMethod (target, key) {
  return typeof read(target, key) === 'function'
}

/**
 * @param {any} config - An account configuration.
 * @returns {string | undefined} The configured paymaster token address.
 */
function paymasterToken (config) {
  const token = read(config, 'paymasterToken')
  const address = typeof token === 'string' ? token : read(token, 'address')
  return typeof address === 'string' && address !== '' ? address : undefined
}

/**
 * Detects how an account pays network fees (D18).
 *
 * @param {unknown} account - The wallet account (possibly a policy Proxy).
 * @returns {AccountFeeProfile} The account's fee profile.
 */
export function getAccountFeeProfile (account) {
  if (account === null || account === undefined || (typeof account !== 'object' && typeof account !== 'function')) return STANDARD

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
 * Compares two token contract addresses: 0x addresses without letter case, others exactly.
 *
 * @param {string | undefined} a - An address.
 * @param {string | undefined} b - Another address.
 * @returns {boolean} True if both are set and equal.
 */
export function sameToken (a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false
  if (a.startsWith('0x') && b.startsWith('0x')) return a.toLowerCase() === b.toLowerCase()
  return a === b
}
