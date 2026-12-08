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

// Wallet accounts for the mainnet harness. Wallet packages are not dependencies of this module:
// the operator installs the ones a case needs (`npm install --no-save <pkg>`), and passes each
// wallet's configuration as JSON in an environment variable. Nothing is read from files.

'use strict'

import { MainnetRefusal } from './guard.js'

/**
 * @typedef {Object} WalletKind
 * @property {string} pkg - The Tether wallet package.
 * @property {string} configVar - The env variable with the wallet's JSON configuration.
 * @property {Object} [defaultConfig] - A public default configuration, if one is safe to assume.
 */

/** @type {Record<string, WalletKind>} */
export const WALLETS = {
  evm: { pkg: '@tetherto/wdk-wallet-evm', configVar: 'NEAR_INTENTS_MAINNET_EVM_WALLET', defaultConfig: { provider: 'https://mainnet.base.org' } },
  'evm-erc-4337': { pkg: '@tetherto/wdk-wallet-evm-erc-4337', configVar: 'NEAR_INTENTS_MAINNET_ERC4337_WALLET' },
  btc: { pkg: '@tetherto/wdk-wallet-btc', configVar: 'NEAR_INTENTS_MAINNET_BTC_WALLET' },
  solana: { pkg: '@tetherto/wdk-wallet-solana', configVar: 'NEAR_INTENTS_MAINNET_SOLANA_WALLET' },
  ton: { pkg: '@tetherto/wdk-wallet-ton', configVar: 'NEAR_INTENTS_MAINNET_TON_WALLET' },
  'ton-gasless': { pkg: '@tetherto/wdk-wallet-ton-gasless', configVar: 'NEAR_INTENTS_MAINNET_TON_GASLESS_WALLET' },
  tron: { pkg: '@tetherto/wdk-wallet-tron', configVar: 'NEAR_INTENTS_MAINNET_TRON_WALLET' },
  'tron-gasfree': { pkg: '@tetherto/wdk-wallet-tron-gasfree', configVar: 'NEAR_INTENTS_MAINNET_TRON_GASFREE_WALLET' },
  aptos: { pkg: '@tetherto/wdk-wallet-aptos', configVar: 'NEAR_INTENTS_MAINNET_APTOS_WALLET' }
}

/**
 * Parses a wallet configuration from the environment. Bigint values can be written as
 * strings ending in 'n' (e.g. "transferMaxFee": "100000n").
 *
 * @param {Record<string, string | undefined>} env - The environment.
 * @param {string} name - The variable.
 * @returns {Object | undefined} The configuration.
 * @throws {MainnetRefusal} If the value is not a JSON object.
 */
export function readWalletConfig (env, name) {
  const raw = env[name]
  if (raw === undefined || raw.trim() === '') return undefined

  let config
  try {
    config = JSON.parse(raw, (key, value) => typeof value === 'string' && /^\d+n$/.test(value) ? BigInt(value.slice(0, -1)) : value)
  } catch {
    throw new MainnetRefusal(`${name} is not valid JSON.`)
  }
  if (config === null || typeof config !== 'object' || Array.isArray(config)) {
    throw new MainnetRefusal(`${name} must be a JSON object (the wallet manager configuration).`)
  }
  return config
}

/**
 * Opens account 0 of a wallet kind for the seed.
 *
 * @param {string} kind - A key of WALLETS.
 * @param {string} seed - The seed phrase.
 * @param {Record<string, string | undefined>} env - The environment.
 * @returns {Promise<{ account: any, dispose: () => void }>} The account.
 * @throws {MainnetRefusal} If the package is missing or the configuration is not set.
 */
export async function openAccount (kind, seed, env) {
  const wallet = WALLETS[kind]
  if (!wallet) throw new MainnetRefusal(`Unknown wallet kind '${kind}'.`)

  const config = readWalletConfig(env, wallet.configVar) ?? wallet.defaultConfig
  if (config === undefined) {
    throw new MainnetRefusal(`Set ${wallet.configVar} to the JSON configuration of ${wallet.pkg} (see tests/mainnet/README.md).`)
  }

  let mod
  try {
    mod = await import(wallet.pkg)
  } catch {
    throw new MainnetRefusal(`Install ${wallet.pkg} first: npm install --no-save ${wallet.pkg} (a version built on @tetherto/wdk-wallet 1.0.0-beta.28; check with npm ls @tetherto/wdk-wallet).`)
  }

  const WalletManager = mod.default
  const manager = new WalletManager(seed, config)
  const account = await manager.getAccount(0)

  return {
    account,
    dispose: () => {
      try { account.dispose?.() } catch {}
      try { manager.dispose?.() } catch {}
    }
  }
}
