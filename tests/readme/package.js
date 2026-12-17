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

// Stand-in for '@defuse-protocol/wdk-protocol-swidge-near-intents' in the README example tests
// (jest moduleNameMapper). It is the real package entry, with test defaults: the stubbed 1Click
// API signs quotes with the test key of support.js, GET retries wait 1 ms, the token list is
// fetched on every call, and each instance calls the global fetch through a function of its own
// (the examples use the global fetch, whose token and salt caches would otherwise outlive a test).

import NearIntentsSwidgeProtocolBase from '../../index.js'
import { TEST_SIGNING_PUBLIC_KEY } from '../support.js'

export * from '../../index.js'

export default class NearIntentsSwidgeProtocol extends NearIntentsSwidgeProtocolBase {
  constructor (account, config = {}) {
    const fetch = (url, init) => globalThis.fetch(url, init)
    super(account, { quoteSigningPublicKey: TEST_SIGNING_PUBLIC_KEY, retryDelayMs: 1, tokenCacheTtlMs: 0, fetch, ...config })
  }
}
