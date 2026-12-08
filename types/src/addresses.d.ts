/**
 * @param {string} address - An address.
 * @returns {boolean} True for a 0x-prefixed 20-byte hex address (any letter case).
 */
export function isEvmAddress(address: string): boolean;
/**
 * @param {string} address - An address.
 * @returns {boolean} True for a base58 Solana address (32 bytes).
 */
export function isSolanaAddress(address: string): boolean;
/**
 * @param {string} address - An address.
 * @returns {boolean} True for a mainnet Bitcoin address: bech32 (segwit v0), bech32m (v1+) or base58check P2PKH/P2SH.
 */
export function isBitcoinAddress(address: string): boolean;
/**
 * @param {string} address - An address.
 * @returns {boolean} True for a raw ('0:<hex>') or user-friendly (48 base64/base64url chars, valid CRC) TON address.
 */
export function isTonAddress(address: string): boolean;
/**
 * @param {string} address - An address.
 * @returns {boolean} True for a base58check Tron address ('T...', version byte 0x41).
 */
export function isTronAddress(address: string): boolean;
/**
 * @param {string} address - An address.
 * @returns {boolean} True for a long-form Aptos address (0x + 64 hex characters).
 */
export function isAptosAddress(address: string): boolean;
/**
 * @param {string} address - An account id.
 * @returns {boolean} True for a NEAR named account (2-64 chars), implicit account (64 hex) or eth-implicit account (0x + 40 hex).
 */
export function isNearAccountId(address: string): boolean;
/**
 * Tells whether an address is in a valid format for a 1Click chain. Chains without a
 * dedicated check get a generic one (1-128 printable characters, no whitespace).
 *
 * @param {string} chain - The 1Click chain id.
 * @param {unknown} address - The address.
 * @returns {boolean} True if the address has a valid format for the chain.
 */
export function isValidAddress(chain: string, address: unknown): boolean;
/**
 * Compares two addresses of the same chain: 0x hex addresses ignore letter case (EIP-55
 * checksums are only a casing), every other format is compared exactly.
 *
 * @param {unknown} a - An address.
 * @param {unknown} b - Another address.
 * @returns {boolean} True if both denote the same address.
 */
export function sameAddress(a: unknown, b: unknown): boolean;
/**
 * Tells whether a string looks like a 1Click asset id ('nep141:...', 'nep245:...', 'nep171:...').
 *
 * @param {string} value - The string.
 * @returns {boolean} True if it starts like an asset id.
 */
export function looksLikeAssetId(value: string): boolean;
/**
 * Tells whether a string is a well-formed 1Click asset id.
 *
 * @param {unknown} value - The value.
 * @returns {boolean} True if the asset id is well-formed.
 */
export function isValidAssetId(value: unknown): boolean;
