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

import type { OneClickQuoteResponse } from './near-intents-swidge-protocol.js'

/** The 1Click quote signing public key of the 1Click SDK ('ed25519:<base58>'). */
export const DEFAULT_QUOTE_SIGNING_PUBLIC_KEY: 'ed25519:reYaWhvwu8Jzo3WUM3zhn6VrhuMEF4eADL17qtRVifc'

/**
 * Verifies the 1Click signature of a quote response. The response is untrusted data, so its
 * shape is checked too; the function never throws.
 *
 * @param response - The quote response, with 'quote', 'quoteRequest', 'signature' and 'timestamp'.
 * @param publicKey - The 1Click quote signing public key, 'ed25519:<base58>' or bare base58 (default: DEFAULT_QUOTE_SIGNING_PUBLIC_KEY).
 * @returns True if the signature is valid for the response, false otherwise.
 * @see https://docs.near-intents.org/integration/distribution-channels/1click-api/verify-quote-signature
 */
export function verifyQuoteSignature (response: OneClickQuoteResponse, publicKey?: string): boolean
