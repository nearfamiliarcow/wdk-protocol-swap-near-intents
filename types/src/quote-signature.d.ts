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

/**
 * The public key 1Click signs quotes with, as built into the 1Click TypeScript SDK
 * ('ed25519:' followed by the base58 key). The default key of verifyQuoteSignature.
 */
export const DEFAULT_QUOTE_SIGNING_PUBLIC_KEY: 'ed25519:reYaWhvwu8Jzo3WUM3zhn6VrhuMEF4eADL17qtRVifc'

/**
 * Verifies the 1Click signature of a quote response: the ed25519 signature over the hash of the
 * signed request and quote fields and the timestamp, as the 1Click TypeScript SDK computes it.
 * The response is untrusted data from 1Click or a proxy, so its shape is checked at runtime: a
 * response without a string 'signature' or without 'quote' and 'quoteRequest' objects fails
 * verification. Never throws: a malformed response, signature or key yields false.
 *
 * @example
 * // 'response' is the parsed JSON body of a 1Click POST /v0/quote response.
 * if (!verifyQuoteSignature(response)) throw new Error('The quote is not signed by 1Click.')
 * @param response - The 1Click quote response (a OneClickQuoteResponse) to verify, as received: raw parsed JSON is accepted.
 * @param publicKey - The 1Click quote signing public key, 'ed25519:<base58>' or bare base58 (default: DEFAULT_QUOTE_SIGNING_PUBLIC_KEY).
 * @returns True if the signature is valid for the response and key, false otherwise.
 * @see https://docs.near-intents.org/integration/distribution-channels/1click-api/verify-quote-signature
 */
export function verifyQuoteSignature (response: unknown, publicKey?: string): boolean
