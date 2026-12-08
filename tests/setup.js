import { beforeEach } from '@jest/globals'

import { clearUsedDeposits } from '../src/deposit-registry.js'

// The one-quote-one-send registry (M6) is process-wide; the fake API reuses fixture deposit
// addresses, so every test starts with an empty registry.
beforeEach(() => {
  clearUsedDeposits()
})
