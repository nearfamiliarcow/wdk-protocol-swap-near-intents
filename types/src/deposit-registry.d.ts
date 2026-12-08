/**
 * Tells whether a deposit was already sent to a swidge id.
 *
 * @param {string} id - The swidge id (deposit address + memo).
 * @returns {boolean} True if the id is marked used and not expired.
 */
export function isDepositUsed(id: string): boolean;
/**
 * Marks a swidge id as used, synchronously (no await between check and mark).
 *
 * @param {string} id - The swidge id (deposit address + memo).
 * @param {number} deadlineMs - The quote deadline (ms since epoch).
 * @returns {boolean} False if the id was already used (nothing was changed), true otherwise.
 */
export function markDepositUsed(id: string, deadlineMs: number): boolean;
/**
 * @returns {number} The number of entries (for tests).
 */
export function usedDepositCount(): number;
/**
 * Clears the registry (for tests).
 */
export function clearUsedDeposits(): void;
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
export const USED_DEPOSIT_GRACE_MS: number;
/** Max. number of entries kept. */
export const MAX_USED_DEPOSITS: 10000;
