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

/**
 * Process-wide registry of the deposit addresses (+ memo) a deposit was sent to (M6: one
 * quote, one send). Module-level because WDK's `account.getSwidgeProtocol(label)` builds a new
 * protocol instance on every call, so a per-instance set would not catch a reused quote.
 *
 * Entries are kept until the quote deadline plus one hour (after that 1Click refunds any
 * deposit, and a fresh quote never returns an old address), and the registry holds at most
 * {@link MAX_USED_DEPOSITS} entries; past that, the entries closest to expiry are dropped first.
 */

/** How long an entry outlives its quote deadline, in ms. */
export const USED_DEPOSIT_GRACE_MS = 60 * 60 * 1000

/** Max. number of entries kept. */
export const MAX_USED_DEPOSITS = 10_000

/** @type {Map<string, number>} Swidge id -> expiry (ms since epoch). */
const used = new Map()

/**
 * Drops expired entries, then the entries closest to expiry while the registry is too large.
 *
 * @param {number} now - The current time (ms since epoch).
 */
function prune (now) {
  for (const [id, expiresAt] of used) {
    if (expiresAt <= now) used.delete(id)
  }

  if (used.size <= MAX_USED_DEPOSITS) return

  const byExpiry = [...used].sort((a, b) => a[1] - b[1])
  for (const [id] of byExpiry.slice(0, used.size - MAX_USED_DEPOSITS)) used.delete(id)
}

/**
 * Tells whether a deposit was already sent to a swidge id.
 *
 * @param {string} id - The swidge id (deposit address + memo).
 * @returns {boolean} True if the id is marked used and not expired.
 */
export function isDepositUsed (id) {
  const expiresAt = used.get(id)
  if (expiresAt === undefined) return false
  if (expiresAt <= Date.now()) {
    used.delete(id)
    return false
  }
  return true
}

/**
 * Marks a swidge id as used, synchronously (no await between check and mark).
 *
 * @param {string} id - The swidge id (deposit address + memo).
 * @param {number} deadlineMs - The quote deadline (ms since epoch).
 * @returns {boolean} False if the id was already used (nothing was changed), true otherwise.
 */
export function markDepositUsed (id, deadlineMs) {
  if (isDepositUsed(id)) return false

  const now = Date.now()
  const base = Number.isFinite(deadlineMs) && deadlineMs > now ? deadlineMs : now
  used.set(id, base + USED_DEPOSIT_GRACE_MS)
  prune(now)
  return true
}

/**
 * @returns {number} The number of entries (for tests).
 */
export function usedDepositCount () {
  return used.size
}

/**
 * Clears the registry (for tests).
 */
export function clearUsedDeposits () {
  used.clear()
}
