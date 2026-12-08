/**
 * Deterministic JSON with sorted object keys, matching json-stable-stringify: object entries
 * whose value is undefined (or a function) are skipped, array holes become null.
 *
 * @param {unknown} value - The value.
 * @returns {string | undefined} The canonical JSON, or undefined for undefined values.
 */
export function canonicalJson(value: unknown): string | undefined;
/**
 * Computes the message 1Click signs for a quote response: base58(sha256(canonical json of the
 * signed request fields, the signed quote fields and the timestamp)).
 *
 * @param {any} response - The quote response.
 * @returns {string} The quote hash.
 */
export function quoteHash(response: any): string;
/**
 * Tells whether a string is a valid ed25519 public key ('ed25519:<base58>' or bare base58).
 *
 * @param {unknown} key - The key.
 * @returns {boolean} True if the key decodes to 32 bytes.
 */
export function isValidPublicKey(key: unknown): boolean;
/**
 * Verifies the 1Click signature of a quote response (S2). Never throws.
 *
 * @param {any} response - The quote response (with 'quote', 'quoteRequest', 'signature' and 'timestamp').
 * @param {string} [publicKey] - The 1Click quote signing public key (default: the key built into the 1Click SDK).
 * @returns {boolean} True if the signature is valid for the response.
 */
export function verifyQuoteSignature(response: any, publicKey?: string): boolean;
/** The 1Click quote signing public key built into the 1Click TS SDK (K7). */
export const DEFAULT_QUOTE_SIGNING_PUBLIC_KEY: "ed25519:reYaWhvwu8Jzo3WUM3zhn6VrhuMEF4eADL17qtRVifc";
