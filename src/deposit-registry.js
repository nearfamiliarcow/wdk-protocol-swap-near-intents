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
 * Process-wide registry of the swidge ids (deposit address and memo) a deposit was already
 * sent to, so that a quote is used for one deposit only. The registry is shared by every
 * protocol instance.
 *
 * Entries are kept until the quote deadline plus one hour, and the registry holds at most
 * {@link MAX_USED_DEPOSITS} entries; past that, the entries closest to expiry are dropped first.
 *
 * @file
 */

/**
 * How long an entry outlives its quote deadline, in milliseconds (1 hour).
 *
 * @internal
 */
export const USED_DEPOSIT_GRACE_MS = 60 * 60 * 1000

/**
 * The max. number of entries the registry keeps.
 *
 * @internal
 */
export const MAX_USED_DEPOSITS = 10_000

/**
 * The expiry (ms since epoch) of each used swidge id.
 *
 * @type {Map<string, number>}
 */
const used = new Map()

/**
 * Drops expired entries, then the entries closest to expiry while the registry is too large.
 *
 * @param {number} now - The current time (ms since epoch).
 * @returns {void} Returns once the registry is pruned.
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
 * Tells whether a deposit was already sent to a swidge id. Drops the entry if it has expired.
 *
 * @internal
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
 * Marks a swidge id as used, synchronously (no await between check and mark), until the quote
 * deadline plus {@link USED_DEPOSIT_GRACE_MS}, then prunes the registry.
 *
 * @internal
 * @param {string} id - The swidge id (deposit address + memo).
 * @param {number} deadlineMs - The quote deadline (ms since epoch); the current time is used if it is not finite or already past.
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
 * Returns the number of entries in the registry, expired entries not yet pruned included.
 *
 * @internal
 * @returns {number} The number of entries.
 */
export function usedDepositCount () {
  return used.size
}

/**
 * Removes every entry from the registry.
 *
 * @internal
 * @returns {void} Returns once the registry is empty.
 */
export function clearUsedDeposits () {
  used.clear()
}
