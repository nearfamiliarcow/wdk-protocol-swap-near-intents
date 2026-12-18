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

// Stand-in for @tetherto/wdk-wallet-solana in the README example tests (jest moduleNameMapper).
// Account 0 has the Solana address of the throwaway key 'dummy-solana-key'. It signs with
// signMock (a test makes it sign with that key). Like the real manager, it caches the account.

import { jest } from '@jest/globals'

/** The Solana address of account 0. */
export const SOLANA_ADDRESS = 'DRbjaXa5TakWeswRReorQsYRGqVCqYY4bdsG3jvwarnm'

export const quoteTransferMock = jest.fn()
export const signMock = jest.fn()

/** The wallet managers the examples created, with their configuration. */
export const created = []

/** A wdk-wallet-solana account stand-in. The class name drives the account family detection. */
export class WalletAccountSolana {
  getAddress () { return SOLANA_ADDRESS }
  getBalance () { return 10n ** 12n }
  getTokenBalance () { return 10n ** 12n }
  quoteTransfer (options) { return quoteTransferMock(options) }
  sign (message) { return signMock(message) }
}

export default class WalletManagerSolana {
  constructor (seed, config) {
    this.config = config
    created.push({ config })
  }

  async getAccount () {
    this.account ??= new WalletAccountSolana()
    return this.account
  }

  dispose () {}
}
