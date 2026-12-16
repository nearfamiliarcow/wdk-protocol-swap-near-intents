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
// a wallet manager whose accounts are WalletAccountEvm stand-ins. The account methods are the
// jest mocks below, wired into every account; the README tests stub their return values.

import { jest } from '@jest/globals'

export const getNetworkMock = jest.fn()
export const getAddressMock = jest.fn()
export const getBalanceMock = jest.fn()
export const getTokenBalanceMock = jest.fn()
export const quoteSendTransactionMock = jest.fn()
export const quoteTransferMock = jest.fn()
export const sendTransactionMock = jest.fn()
export const transferMock = jest.fn()
export const signMock = jest.fn()

/** The wallet managers the examples created, with their configuration and account. */
export const created = []

/**
 * A wdk-wallet-evm account stand-in. The class name drives the account family detection; as in
 * wdk-wallet-evm, the chain id comes from the account's provider.
 */
const provider = { getNetwork () { return getNetworkMock() } }

export class WalletAccountEvm {
  get _provider () { return provider }

  getAddress () { return getAddressMock() }
  getBalance () { return getBalanceMock() }
  getTokenBalance (token) { return getTokenBalanceMock(token) }
  quoteSendTransaction (tx) { return quoteSendTransactionMock(tx) }
  quoteTransfer (options) { return quoteTransferMock(options) }
  sendTransaction (tx) { return sendTransactionMock(tx) }
  transfer (options) { return transferMock(options) }
  sign (message) { return signMock(message) }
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
