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

// Stand-in for '@tetherto/wdk-wallet-evm' in the README example tests (jest moduleNameMapper):
// a wallet manager whose accounts are WalletAccountEvm stubs on Ethereum (chain id 1).

import { jest } from '@jest/globals'

import { EVM_ADDRESS } from '../support.js'

export const DUMMY_TX_HASH = '0x6d2f0a3c9e1b4f7a8d5c2e0b9f4a1d3c7e6b5a4f3d2c1b0a9e8d7c6b5a4f3e2d'

/** The wallet managers the examples created, with their configuration and account. */
export const created = []

/**
 * A wdk-wallet-evm account stub on Ethereum. The class name drives the account family
 * detection; the methods are jest mocks, so the tests can check how the examples call them.
 */
export class WalletAccountEvm {
  constructor ({ balance = 10n ** 21n, tokenBalance = 10n ** 15n, fee = 2_000_000_000_000n } = {}) {
    // As in wdk-wallet-evm, the chain id comes from the account's provider.
    this._provider = { getNetwork: async () => ({ chainId: 1n }) }

    this.getAddress = jest.fn(async () => EVM_ADDRESS)
    this.getBalance = jest.fn(async () => balance)
    this.getTokenBalance = jest.fn(async () => tokenBalance)
    this.quoteSendTransaction = jest.fn(async () => ({ fee }))
    this.quoteTransfer = jest.fn(async () => ({ fee }))
    this.sendTransaction = jest.fn(async () => ({ hash: DUMMY_TX_HASH, fee }))
    this.transfer = jest.fn(async () => ({ hash: DUMMY_TX_HASH, fee }))
  }
}

export default class WalletManagerEvm {
  constructor (seed, config) {
    this.config = config
  }

  async getAccount () {
    const account = new WalletAccountEvm()
    created.push({ account, config: this.config })
    return account
  }

  dispose () {}
}
