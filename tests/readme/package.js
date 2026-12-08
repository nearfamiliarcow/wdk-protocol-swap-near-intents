// Stand-in for '@defuse-protocol/wdk-protocol-swidge-near-intents' in the README example tests
// (jest moduleNameMapper). It is the real package entry, with one change: the fake 1Click API
// signs quotes with a test key, so the default 'quoteSigningPublicKey' is that key.

import NearIntentsSwidgeProtocolBase from '../../index.js'
import { TEST_SIGNING_PUBLIC_KEY } from '../helpers.js'

export * from '../../index.js'

export default class NearIntentsSwidgeProtocol extends NearIntentsSwidgeProtocolBase {
  constructor (account, config = {}) {
    super(account, { quoteSigningPublicKey: TEST_SIGNING_PUBLIC_KEY, retryDelayMs: 1, ...config })
  }
}
