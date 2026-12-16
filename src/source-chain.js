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

import { ProviderError, ValueError } from '@tetherto/wdk-wallet/protocols'

import { NearIntentsErrorReason } from './errors.js'
import { detectAccountFamily, getChainInfo, isSourceChainFamily, toOneClickChainId } from './chains.js'
import { errorMessage, findOptional } from './utils.js'

/** @typedef {import('@tetherto/wdk-wallet').IWalletAccountReadOnly} IWalletAccountReadOnly */

/** @typedef {import('./token-registry.js').TokenSnapshot} TokenSnapshot */

/**
 * The network of an ethers provider, as far as source chain detection reads it.
 *
 * @internal
 * @typedef {Object} EvmNetwork
 * @property {bigint | number} chainId - The EVM chain id of the network.
 */

/**
 * The part of an ethers provider that source chain detection uses.
 *
 * @internal
 * @typedef {Object} EvmNetworkProvider
 * @property {() => Promise<EvmNetwork>} getNetwork - Returns the network of the provider, with its EVM chain id.
 */

/**
 * An EVM wallet account, as far as source chain detection reads it: its ethers provider.
 *
 * @internal
 * @typedef {Object} EvmProviderAccount
 * @property {EvmNetworkProvider} [_provider] - The account's provider, if it has one.
 */

/**
 * The source chain detected from an EVM account's provider, kept per protocol instance.
 *
 * @internal
 * @typedef {Object} SourceChainCache
 * @property {string} [evmChain] - The 1Click chain id detected from the provider, once read.
 */

/**
 * What the source chain of a request is resolved from.
 *
 * @internal
 * @typedef {Object} SourceChainRequest
 * @property {TokenSnapshot} snapshot - The token list snapshot to look the chain up in.
 * @property {string | number | undefined} fromChain - The 'fromChain' option, else the 'fromChain' configuration, if either is set.
 * @property {IWalletAccountReadOnly | undefined} account - The bound wallet account, if any.
 * @property {SourceChainCache} cache - The cache of the chain detected from an EVM account's provider.
 */

/**
 * Maps a chain reference to a 1Click chain id listed in the token list.
 *
 * @internal
 * @param {TokenSnapshot} snapshot - The token list snapshot to look the chain up in.
 * @param {string | number} chain - The chain reference: a WDK blockchain name, 1Click chain id or EVM chain id.
 * @param {string} name - The option name, for errors.
 * @returns {string} The 1Click chain id the reference maps to.
 * @throws {ValueError} If the chain is unknown.
 * @throws {ValueError} If the chain is not listed by 1Click.
 */
export function resolveListedChain (snapshot, chain, name) {
  const id = findOptional(() => toOneClickChainId(chain, snapshot.chains))
  if (id === undefined || !snapshot.hasChain(id)) {
    throw new ValueError(`The '${name}' option '${String(chain)}' is not a chain supported by 1Click.`)
  }
  return id
}

/**
 * Reads the source chain from the chain id of an EVM account's provider.
 *
 * @param {IWalletAccountReadOnly} [account] - The bound wallet account, if any (default: none).
 * @returns {Promise<string>} The 1Click chain id of the provider's network.
 * @throws {ValueError} If the account has no provider to read the chain id from.
 * @throws {ValueError} If the chain id is not supported by 1Click.
 * @throws {ProviderError} If the provider fails to return its chain id (reason CHAIN_ID_READ_FAILED).
 */
async function readEvmChain (account) {
  const provider = /** @type {EvmProviderAccount | undefined} */ (account)?._provider
  if (typeof provider?.getNetwork !== 'function') {
    throw new ValueError("Cannot determine the source chain: set the 'fromChain' option (e.g. 'arbitrum', 'bitcoin', 'solana').")
  }

  let chainId
  try {
    ({ chainId } = await provider.getNetwork())
  } catch (error) {
    throw new ProviderError(`The account's provider failed to return its chain id (${errorMessage(error)}); set the 'fromChain' option or retry.`, {
      reason: NearIntentsErrorReason.CHAIN_ID_READ_FAILED,
      cause: error
    })
  }

  const id = findOptional(() => toOneClickChainId(Number(chainId)))
  if (id === undefined) {
    throw new ValueError(`The account's EVM chain id ${chainId} is not supported by 1Click; set the 'fromChain' option.`)
  }
  return id
}

/**
 * Determines the source chain: the given 'fromChain', else the account's chain family (Bitcoin,
 * Solana, TON, Tron, Aptos accounts), else the chain id of an EVM account's provider (read once
 * and cached). The chain must match the account's chain family.
 *
 * @internal
 * @param {SourceChainRequest} request - The token list, chain reference, account and cache to resolve the chain with.
 * @returns {Promise<string>} The 1Click source chain id.
 * @throws {ValueError} If the source chain cannot be determined.
 * @throws {ValueError} If the source chain is not listed by 1Click.
 * @throws {ValueError} If the source chain is not a supported source chain.
 * @throws {ValueError} If the source chain does not match the account's chain family.
 * @throws {ProviderError} If an EVM account's provider fails to return its chain id (reason CHAIN_ID_READ_FAILED).
 */
export async function resolveSourceChain ({ snapshot, fromChain, account, cache }) {
  const family = account ? detectAccountFamily(account) : undefined

  let id
  if (fromChain !== undefined) {
    id = resolveListedChain(snapshot, fromChain, 'fromChain')
  } else if (family !== undefined && family !== 'evm') {
    id = family
  } else {
    cache.evmChain ??= await readEvmChain(account)
    id = cache.evmChain
  }

  if (!snapshot.hasChain(id)) {
    throw new ValueError(`The source chain '${id}' is not currently listed by 1Click.`)
  }

  if (!isSourceChainFamily(id)) {
    throw new ValueError(`The chain '${id}' is not supported as a source chain (supported: EVM chains, Bitcoin, Solana, TON, Tron, Aptos).`)
  }

  if (family !== undefined) {
    const matches = family === 'evm' ? getChainInfo(id).type === 'evm' : family === id
    if (!matches) {
      throw new ValueError(`The source chain '${id}' does not match the account's chain family '${family}'.`)
    }
  }

  return id
}
