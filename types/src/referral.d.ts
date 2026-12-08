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
 * Validates the app fees (K6): integer basis points, non-empty recipients, and a total within
 * 1Click's 500 bps cap. In pure keyless mode 1Click adds 25 bps on top, so the app fees may total
 * at most 475 bps; on an authenticated path (API key, proxy or quote provider; a custom fetch
 * alone is keyless) the local limit is 500 bps.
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
/**
 * Max. total fee of a 1Click quote, in basis points: the app fees plus 1Click's share, after
 * 1Click adds it (docs, 1Click API > Fee config: "the combined total cannot exceed 500 bps").
 */
export const MAX_TOTAL_FEE_BPS: 500;
/** The fee 1Click adds on top of the app fees when no API key is used (docs: "your fee plus 25 bps"). */
export const KEYLESS_ONE_CLICK_FEE_BPS: 25;
/**
 * Max. total of all app fees in pure keyless mode: 500 - 25 = 475 bps (docs: 480 bps without
 * an API key is rejected, 480 + 25 = 505).
 */
export const MAX_KEYLESS_APP_FEE_BPS: number;
/**
 * Max. total of all app fees on an authenticated path. With an API key 1Click's share is a
 * split of the app fee (50/50 by default, at least 20 bps for 1Click), not an addition, so the
 * local check stays at 500 bps; 1Click enforces the exact limit and a rejection maps to a ValueError.
 */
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
