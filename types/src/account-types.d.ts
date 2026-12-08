/**
 * Detects how an account pays network fees (D18).
 *
 * @param {unknown} account - The wallet account (possibly a policy Proxy).
 * @returns {AccountFeeProfile} The account's fee profile.
 */
export function getAccountFeeProfile(account: unknown): AccountFeeProfile;
/**
 * Compares two token contract addresses: 0x addresses without letter case, others exactly.
 *
 * @param {string | undefined} a - An address.
 * @param {string | undefined} b - Another address.
 * @returns {boolean} True if both are set and equal.
 */
export function sameToken(a: string | undefined, b: string | undefined): boolean;
export type NetworkFeeMode = "native" | "token" | "sponsored";
export type AccountFeeProfile = {
    /**
     * - The account kind.
     */
    kind: "standard" | "evm-erc-4337" | "solana-gasless" | "ton-gasless" | "tron-gasfree" | "gasless";
    /**
     * - How the account pays network fees.
     */
    feeMode: NetworkFeeMode;
    /**
     * - The fee token's contract address in 'token' mode ('source-token': the transferred token). Undefined if the account does not expose it.
     */
    feeToken?: string | "source-token";
    /**
     * - False if the account cannot send the chain's native token.
     */
    nativeSends: boolean;
    /**
     * - What the wallet's returned 'hash' identifies.
     */
    hashType: "transaction" | "user-operation" | "gasfree-transfer";
};
