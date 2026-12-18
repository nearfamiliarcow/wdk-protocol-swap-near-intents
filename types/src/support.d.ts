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
 * The NEAR Intents support page: the "Contact support" link of near.com (read 2026-12-18). The
 * NEAR Intents docs name no support page of their own. The default of the 'supportUrl' option.
 */
export const NEAR_INTENTS_SUPPORT_URL: 'https://near.com/support'

/**
 * The identifiers NEAR Intents support needs to find an operation. Public data only: never an API
 * key, an access token, a signature or a balance.
 */
export type SupportIds = {
  /** The swidge id: the deposit address, or '<address>#<memo>'. */
  swidgeId?: string
  /** The 1Click deposit address of the quote. */
  depositAddress?: string
  /** The deposit memo, if the quote had one. */
  depositMemo?: string
  /** The 1Click correlation ids seen for the operation (quote, intent, submission, status), oldest first, without repeats. */
  correlationIds: string[]
  /** The 1Click correlation id of the quote, which identifies it. */
  quoteCorrelationId?: string
  /** The owner id of the NEAR Confidential Balance, for a shield or a spend. */
  ownerId?: string
  /** The hashes of the signed intents of the operation, if known. */
  intentHashes: string[]
  /** The chain transaction hashes of the operation, if known (the deposit, and the ones 1Click reports). */
  txHashes: string[]
  /** The last 1Click status, if one was read. */
  rawStatus?: string
  /** When 1Click issued the quote (ISO 8601). */
  quoteTimestamp?: string
  /** The deadline of the quote (ISO 8601). */
  quoteDeadline?: string
  /** The deadline of the signed intent, for a spend (RFC 3339 UTC). */
  intentDeadline?: string
  /** When 1Click last updated the status (ISO 8601), if one was read. */
  statusUpdatedAt?: string
  /** When the module reported the uncertain outcome (ISO 8601). */
  reportedAt: string
}

/** What to give NEAR Intents support about an uncertain outcome. */
export type SupportInfo = {
  /** The support page to open a ticket at: the 'supportUrl' option (default: 'https://near.com/support'). */
  url: string
  /** What happened, in one sentence. */
  summary: string
  /** What support needs to find the operation. */
  ids: SupportIds
}

/**
 * An object that carries a support path: an error with an uncertain outcome, a 'failed' status or
 * a settlement wait that timed out.
 */
export type SupportDetails = {
  /** The support page and the identifiers of the operation. */
  support: SupportInfo
  /** Renders a plain ticket body from 'support'. */
  supportText: () => string
}
