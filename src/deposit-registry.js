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
 * A second registry remembers which swidge ids are NEAR Confidential Balance operations, so a
 * 1Click 404 on their status can point the caller to the balance check.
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
 * Drops expired entries, then the entries closest to expiry while a registry is too large.
 *
 * @param {Map<string, number>} registry - The registry to prune: ids and their expiry.
 * @param {number} now - The current time (ms since epoch).
 * @returns {void} Returns once the registry is pruned.
 */
function prune (registry, now) {
  for (const [id, expiresAt] of registry) {
    if (expiresAt <= now) registry.delete(id)
  }

  if (registry.size <= MAX_USED_DEPOSITS) return

  const byExpiry = [...registry].sort((a, b) => a[1] - b[1])
  for (const [id] of byExpiry.slice(0, registry.size - MAX_USED_DEPOSITS)) registry.delete(id)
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
  prune(used, now)
  return true
}

/**
 * How long a confidential swidge id is remembered after its quote deadline, in milliseconds
 * (7 days): a spend intent stays valid up to 96 hours, and its status is asked later.
 *
 * @internal
 */
export const CONFIDENTIAL_ID_RETENTION_MS = 7 * 24 * 60 * 60 * 1000

/**
 * The expiry (ms since epoch) of each swidge id of a NEAR Confidential Balance operation (a
 * shield or a spend) quoted in this process.
 *
 * @type {Map<string, number>}
 */
const confidentialIds = new Map()

/**
 * Remembers that a swidge id belongs to a NEAR Confidential Balance operation, until the quote
 * deadline plus {@link CONFIDENTIAL_ID_RETENTION_MS}. Holds at most {@link MAX_USED_DEPOSITS}
 * ids; past that, the ids closest to expiry are dropped first.
 *
 * @internal
 * @param {string} id - The swidge id (deposit address + memo) of a shield or spend.
 * @param {number} deadlineMs - The quote deadline (ms since epoch); the current time is used if it is not finite or already past.
 * @returns {void} Nothing; the id is remembered.
 */
export function markConfidentialId (id, deadlineMs) {
  const now = Date.now()
  const base = Number.isFinite(deadlineMs) && deadlineMs > now ? deadlineMs : now
  confidentialIds.set(id, base + CONFIDENTIAL_ID_RETENTION_MS)
  prune(confidentialIds, now)
}

/**
 * Tells whether a swidge id belongs to a NEAR Confidential Balance operation quoted in this
 * process, and not expired.
 *
 * @internal
 * @param {string} id - The swidge id (deposit address + memo).
 * @returns {boolean} True if the id is a remembered shield or spend.
 */
export function isConfidentialId (id) {
  const expiresAt = confidentialIds.get(id)
  return expiresAt !== undefined && expiresAt > Date.now()
}
