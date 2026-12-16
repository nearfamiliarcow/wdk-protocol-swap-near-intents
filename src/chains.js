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

import { NoSuchElementError } from '@tetherto/wdk-wallet'

/**
 * The chain or virtual machine type of a 1Click chain; 'other' for chains without a dedicated
 * type.
 *
 * @internal
 * @typedef {'evm' | 'utxo' | 'svm' | 'ton' | 'tvm' | 'aptos' | 'near' | 'xrpl' | 'stellar' | 'sui' | 'cardano' | 'starknet' | 'aleo' | 'hypercore' | 'miden' | 'other'} ChainType
 */

/**
 * The static info of a 1Click chain.
 *
 * @internal
 * @typedef {Object} ChainInfo
 * @property {string} id - The 1Click chain identifier (e.g., 'eth', 'btc').
 * @property {string} name - The human-readable chain name.
 * @property {ChainType} type - The chain or virtual machine type (e.g., 'evm', 'utxo', 'svm').
 * @property {string} [nativeToken] - The symbol of the chain's native token, used when the token list has none.
 * @property {number} [evmChainId] - The EVM chain id, for evm chains.
 * @property {string[]} aliases - The WDK blockchain names that map to this chain (e.g., 'ethereum').
 * @property {boolean} [walletFamily] - True if a non-EVM WDK wallet exists for this chain family, which makes it a possible source chain.
 */

/**
 * Known 1Click chains. Chains in the live token list that are missing here are still
 * supported as destinations, with a generic name and type.
 *
 * @type {ChainInfo[]}
 */
const CHAINS = [
  { id: 'eth', name: 'Ethereum', type: 'evm', nativeToken: 'ETH', evmChainId: 1, aliases: ['ethereum', 'mainnet'] },
  { id: 'base', name: 'Base', type: 'evm', nativeToken: 'ETH', evmChainId: 8453, aliases: ['base'] },
  { id: 'arb', name: 'Arbitrum One', type: 'evm', nativeToken: 'ETH', evmChainId: 42161, aliases: ['arbitrum', 'arbitrum-one'] },
  { id: 'op', name: 'OP Mainnet', type: 'evm', nativeToken: 'ETH', evmChainId: 10, aliases: ['optimism', 'op-mainnet'] },
  { id: 'pol', name: 'Polygon', type: 'evm', nativeToken: 'POL', evmChainId: 137, aliases: ['polygon', 'matic'] },
  { id: 'bsc', name: 'BNB Smart Chain', type: 'evm', nativeToken: 'BNB', evmChainId: 56, aliases: ['bnb', 'binance', 'binance-smart-chain'] },
  { id: 'avax', name: 'Avalanche C-Chain', type: 'evm', nativeToken: 'AVAX', evmChainId: 43114, aliases: ['avalanche', 'avalanche-c'] },
  { id: 'gnosis', name: 'Gnosis', type: 'evm', nativeToken: 'xDAI', evmChainId: 100, aliases: ['gnosis', 'xdai'] },
  { id: 'bera', name: 'Berachain', type: 'evm', nativeToken: 'BERA', evmChainId: 80094, aliases: ['berachain'] },
  { id: 'monad', name: 'Monad', type: 'evm', nativeToken: 'MON', evmChainId: 143, aliases: ['monad'] },
  { id: 'xlayer', name: 'X Layer', type: 'evm', nativeToken: 'OKB', evmChainId: 196, aliases: ['x-layer'] },
  { id: 'plasma', name: 'Plasma', type: 'evm', nativeToken: 'XPL', evmChainId: 9745, aliases: ['plasma'] },
  { id: 'scroll', name: 'Scroll', type: 'evm', nativeToken: 'ETH', evmChainId: 534352, aliases: ['scroll'] },
  { id: 'abs', name: 'Abstract', type: 'evm', nativeToken: 'ETH', evmChainId: 2741, aliases: ['abstract'] },
  { id: 'adi', name: 'ADI Chain', type: 'evm', nativeToken: 'ADI', evmChainId: 36900, aliases: [] },
  { id: 'hood', name: 'Robinhood Chain', type: 'evm', nativeToken: 'ETH', aliases: ['robinhood'] },
  { id: 'hlevm', name: 'HyperEVM', type: 'evm', nativeToken: 'HYPE', evmChainId: 999, aliases: ['hyperevm'] },
  { id: 'btc', name: 'Bitcoin', type: 'utxo', nativeToken: 'BTC', aliases: ['bitcoin'], walletFamily: true },
  { id: 'sol', name: 'Solana', type: 'svm', nativeToken: 'SOL', aliases: ['solana'], walletFamily: true },
  { id: 'ton', name: 'TON', type: 'ton', nativeToken: 'TON', aliases: ['ton', 'toncoin'], walletFamily: true },
  { id: 'tron', name: 'Tron', type: 'tvm', nativeToken: 'TRX', aliases: ['tron'], walletFamily: true },
  { id: 'aptos', name: 'Aptos', type: 'aptos', nativeToken: 'APT', aliases: ['aptos'], walletFamily: true },
  { id: 'near', name: 'NEAR', type: 'near', nativeToken: 'NEAR', aliases: ['near'] },
  { id: 'ltc', name: 'Litecoin', type: 'utxo', nativeToken: 'LTC', aliases: ['litecoin'] },
  { id: 'doge', name: 'Dogecoin', type: 'utxo', nativeToken: 'DOGE', aliases: ['dogecoin'] },
  { id: 'zec', name: 'Zcash', type: 'utxo', nativeToken: 'ZEC', aliases: ['zcash'] },
  { id: 'bch', name: 'Bitcoin Cash', type: 'utxo', nativeToken: 'BCH', aliases: ['bitcoin-cash'] },
  { id: 'dash', name: 'Dash', type: 'utxo', nativeToken: 'DASH', aliases: [] },
  { id: 'xrp', name: 'XRP Ledger', type: 'xrpl', nativeToken: 'XRP', aliases: ['ripple', 'xrpl'] },
  { id: 'stellar', name: 'Stellar', type: 'stellar', nativeToken: 'XLM', aliases: [] },
  { id: 'sui', name: 'Sui', type: 'sui', nativeToken: 'SUI', aliases: [] },
  { id: 'movement', name: 'Movement', type: 'aptos', nativeToken: 'MOVE', aliases: [] },
  { id: 'cardano', name: 'Cardano', type: 'cardano', nativeToken: 'ADA', aliases: [] },
  { id: 'starknet', name: 'Starknet', type: 'starknet', nativeToken: 'STRK', aliases: [] },
  { id: 'aleo', name: 'Aleo', type: 'aleo', nativeToken: 'ALEO', aliases: [] },
  { id: 'hypercore', name: 'HyperCore', type: 'hypercore', aliases: ['hyperliquid'] },
  { id: 'fogo', name: 'Fogo', type: 'svm', nativeToken: 'FOGO', aliases: [] },
  { id: 'miden', name: 'Miden', type: 'miden', aliases: [] },
  { id: 'qtc', name: 'QTC', type: 'other', nativeToken: 'QTC', aliases: [] },
  { id: 'prl', name: 'PRL', type: 'other', nativeToken: 'PRL', aliases: [] }
]

/**
 * The known chains by 1Click chain identifier.
 *
 * @type {Map<string, ChainInfo>}
 */
const BY_ID = new Map(CHAINS.map(chain => [chain.id, chain]))

/**
 * The known chains by WDK blockchain name.
 *
 * @type {Map<string, ChainInfo>}
 */
const BY_ALIAS = new Map(CHAINS.flatMap(chain => chain.aliases.map(alias => [alias, chain])))

/**
 * The known EVM chains by EVM chain id.
 *
 * @type {Map<number, ChainInfo>}
 */
const BY_EVM_CHAIN_ID = new Map(CHAINS.filter(chain => chain.evmChainId !== undefined).map(chain => [chain.evmChainId, chain]))

/**
 * Source chains on which the deposit must be given more time to confirm.
 *
 * @type {Set<string>}
 */
const SLOW_CONFIRMATION_CHAINS = new Set(['btc', 'ltc', 'doge', 'zec', 'bch', 'dash'])

/**
 * The default quote deadline for most source chains, in milliseconds (30 minutes).
 *
 * @internal
 */
export const DEFAULT_DEADLINE_MS = 30 * 60 * 1000

/**
 * The default quote deadline for BTC-family source chains, in milliseconds (2 hours).
 *
 * @internal
 */
export const SLOW_CHAIN_DEADLINE_MS = 2 * 60 * 60 * 1000

/**
 * Returns the static info of a 1Click chain, or a generic entry for unknown chains.
 *
 * @internal
 * @param {string} id - The 1Click chain identifier.
 * @returns {ChainInfo} The chain's static info; for an unknown chain, its id as name and type 'other'.
 */
export function getChainInfo (id) {
  return BY_ID.get(id) ?? { id, name: id, type: 'other', aliases: [] }
}

/**
 * Maps a chain reference to a 1Click chain identifier without checking that the chain is
 * currently listed by 1Click. Accepts a 1Click id ('arb'), a WDK blockchain name
 * ('arbitrum') or an EVM chain id (42161 or '42161').
 *
 * @internal
 * @param {string | number} chain - The chain reference: a 1Click id, a WDK blockchain name or an EVM chain id.
 * @param {Iterable<string>} [knownIds] - The 1Click ids from the live token list, accepted as-is (default: none).
 * @returns {string} The 1Click chain identifier the reference maps to.
 * @throws {NoSuchElementError} If the reference is blank or matches no known chain.
 */
export function toOneClickChainId (chain, knownIds = []) {
  const key = typeof chain === 'number' ? String(chain) : chain.trim().toLowerCase()

  const id = /^\d+$/.test(key)
    ? BY_EVM_CHAIN_ID.get(Number(key))?.id
    : BY_ID.has(key) ? key : [...knownIds].find(known => known === key) ?? BY_ALIAS.get(key)?.id

  if (id === undefined) {
    throw new NoSuchElementError(`The chain '${String(chain)}' is not a chain known to the module.`)
  }
  return id
}

/**
 * Tells whether a 1Click chain can be a source chain: any known EVM chain, plus the non-EVM
 * chain families a WDK wallet exists for (BTC, Solana, TON, Tron, Aptos).
 *
 * @internal
 * @param {string} id - The 1Click chain identifier.
 * @returns {boolean} True if the chain can be a source chain.
 */
export function isSourceChainFamily (id) {
  const info = BY_ID.get(id)
  return info !== undefined && (info.type === 'evm' || info.walletFamily === true)
}

/**
 * Returns the default quote deadline for a source chain: 2 hours for BTC-family chains,
 * 30 minutes otherwise.
 *
 * @internal
 * @param {string} id - The 1Click source chain identifier.
 * @returns {number} The deadline, in milliseconds from now.
 */
export function getDefaultDeadlineMs (id) {
  return SLOW_CONFIRMATION_CHAINS.has(id) ? SLOW_CHAIN_DEADLINE_MS : DEFAULT_DEADLINE_MS
}

/**
 * Detects the source chain family from the class name of a WDK wallet account. Works for
 * policy-wrapped (proxied) accounts, as the proxy keeps the target's prototype.
 *
 * @internal
 * @param {unknown} account - The wallet account to inspect.
 * @returns {string | undefined} A 1Click chain id ('btc', 'sol', 'ton', 'tron', 'aptos'),
 *   'evm' for evm accounts (the exact chain is unknown), or undefined if the family is not recognised.
 */
export function detectAccountFamily (account) {
  let name
  try {
    name = Object.getPrototypeOf(account)?.constructor?.name
  } catch {
    return undefined
  }

  if (typeof name !== 'string') return undefined

  const patterns = [
    [/^WalletAccount(ReadOnly)?Btc/, 'btc'],
    [/^WalletAccount(ReadOnly)?Solana/, 'sol'],
    [/^WalletAccount(ReadOnly)?Ton/, 'ton'],
    [/^WalletAccount(ReadOnly)?Tron/, 'tron'],
    [/^WalletAccount(ReadOnly)?Aptos/, 'aptos'],
    [/^WalletAccount(ReadOnly)?Evm/, 'evm']
  ]

  for (const [pattern, family] of patterns) {
    if (pattern.test(name)) return family
  }

  return undefined
}
