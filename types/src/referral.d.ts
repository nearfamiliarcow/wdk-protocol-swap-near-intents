/**
 * Normalises an app name for use in the referral tag: lowercase, every character other than
 * a-z, 0-9, '-', '_' and '.' becomes '-', runs of separators collapse to one, leading and
 * trailing separators are dropped, and the result is cut to 46 characters.
 *
 * @param {string} appName - The app name.
 * @returns {string} The normalised app name.
 * @throws {ValueError} If the app name is not a string, or nothing valid is left after normalising.
 */
export function normalizeAppName(appName: string): string;
/**
 * Builds the 1Click referral tag (D4): 'tether-wdk', or '<appName>-tether-wdk' when an app
 * name is configured. `undefined`, `null` and the placeholder 'your-app-name' mean unset.
 *
 * @param {string | null} [appName] - The app name.
 * @returns {string} The referral tag.
 * @throws {ValueError} If the app name has no valid characters.
 */
export function buildReferral(appName?: string | null): string;
/**
 * Validates the app fees: integer basis points, non-empty recipients, and a total of at most
 * 475 bps keyless or 500 bps on an authenticated path (API key, proxy or quote provider; a
 * custom fetch alone is keyless).
 *
 * @param {unknown} appFees - The app fees.
 * @param {{ authenticated?: boolean }} [options] - authenticated: true if an authenticated path is configured (default false, the stricter keyless limit).
 * @returns {AppFee[] | undefined} A normalised copy of the app fees, or undefined if none are set.
 * @throws {ValueError} If the app fees are invalid.
 */
export function validateAppFees(appFees: unknown, { authenticated }?: {
    authenticated?: boolean;
}): AppFee[] | undefined;
/**
 * @typedef {Object} AppFee
 * @property {string} recipient - The NEAR Intents account that receives the fee.
 * @property {number} fee - The fee, in basis points of the input amount.
 */
/** The referral tag sent when no app name is configured. */
export const BASE_REFERRAL: "tether-wdk";
/** Placeholder app name used in examples and `.env.example`; treated as unset. */
export const APP_NAME_PLACEHOLDER: "your-app-name";
/** Max. length of the normalised app name, so that `<appName>-tether-wdk` fits in 57 characters. */
export const MAX_APP_NAME_LENGTH: 46;
/** Max. total of all app fees on an authenticated path, in basis points. */
export const MAX_TOTAL_FEE_BPS: 500;
/** Max. total of all app fees in keyless mode, in basis points. */
export const MAX_KEYLESS_APP_FEE_BPS: 475;
/** Max. total of all app fees on an authenticated path, in basis points. */
export const MAX_AUTHENTICATED_APP_FEE_BPS: 500;
/** Format of a valid 1Click referral: lowercase letters and digits, joined by single '-', '_' or '.'. */
export const REFERRAL_PATTERN: RegExp;
export type AppFee = {
    /**
     * - The NEAR Intents account that receives the fee.
     */
    recipient: string;
    /**
     * - The fee, in basis points of the input amount.
     */
    fee: number;
};
