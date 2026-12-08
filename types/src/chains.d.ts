/**
 * Returns the static info of a 1Click chain, or a generic entry for unknown chains.
 *
 * @param {string} id - The 1Click chain identifier.
 * @returns {ChainInfo} The chain info.
 */
export function getChainInfo(id: string): ChainInfo;
/**
 * Maps a chain reference to a 1Click chain identifier without checking that the chain is
 * currently listed by 1Click. Accepts a 1Click id ('arb'), a WDK blockchain name
 * ('arbitrum') or an EVM chain id (42161 or '42161').
 *
 * @param {string | number} chain - The chain reference.
 * @param {Iterable<string>} [knownIds] - 1Click ids from the live token list, accepted as-is.
 * @returns {string | undefined} The 1Click chain identifier, or undefined if the reference is unknown.
 */
export function toOneClickChainId(chain: string | number, knownIds?: Iterable<string>): string | undefined;
/**
 * Tells whether a 1Click chain can be a source chain in v1 (A11): any EVM chain, plus the
 * non-EVM chain families Tether ships a wallet for (BTC, Solana, TON, Tron, Aptos).
 *
 * @param {string} id - The 1Click chain identifier.
 * @returns {boolean} True if the chain can be a source chain.
 */
export function isSourceChainFamily(id: string): boolean;
/**
 * Returns the default quote deadline for a source chain (D10).
 *
 * @param {string} id - The 1Click source chain identifier.
 * @returns {number} The deadline, in milliseconds from now.
 */
export function getDefaultDeadlineMs(id: string): number;
/**
 * Detects the source chain family from the class name of a WDK wallet account. Works for
 * policy-wrapped (proxied) accounts, as the proxy keeps the target's prototype.
 *
 * @param {object} account - The wallet account.
 * @returns {string | undefined} A 1Click chain id ('btc', 'sol', 'ton', 'tron', 'aptos'),
 *   'evm' for evm accounts (the exact chain is unknown), or undefined.
 */
export function detectAccountFamily(account: object): string | undefined;
/** Default deadline for most source chains: 30 minutes. */
export const DEFAULT_DEADLINE_MS: number;
/** Default deadline for BTC-family source chains: 2 hours. */
export const SLOW_CHAIN_DEADLINE_MS: number;
export type ChainInfo = {
    /**
     * - The 1Click chain identifier (e.g., 'eth', 'btc').
     */
    id: string;
    /**
     * - The human-readable chain name.
     */
    name: string;
    /**
     * - The chain or virtual machine type (e.g., 'evm', 'utxo', 'svm').
     */
    type: string;
    /**
     * - The symbol of the chain's native token (fallback when the token list has none).
     */
    nativeToken?: string;
    /**
     * - The EVM chain id, for evm chains.
     */
    evmChainId?: number;
    /**
     * - WDK blockchain names that map to this chain (e.g., 'ethereum').
     */
    aliases: string[];
    /**
     * - True if Tether ships a WDK wallet for this chain family (possible source chain).
     */
    walletFamily?: boolean;
};
