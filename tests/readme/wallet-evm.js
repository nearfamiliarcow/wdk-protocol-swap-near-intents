// Stand-in for '@tetherto/wdk-wallet-evm' in the README example tests (jest moduleNameMapper):
// a wallet manager whose accounts are the mock accounts of tests/helpers.js (Ethereum, chain id 1).

import { createAccount } from '../helpers.js'

export const created = []

export default class WalletManagerEvm {
  constructor (seed, config) {
    this.config = config
  }

  async getAccount () {
    const account = createAccount({ chainId: 1n })
    created.push({ account, config: this.config })
    return account
  }

  dispose () {}
}
