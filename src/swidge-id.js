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

'use strict'

import { ValueError } from '@tetherto/wdk-wallet/protocols'

/**
 * The parts of a swidge id.
 *
 * @internal
 * @typedef {Object} SwidgeIdParts
 * @property {string} depositAddress - The 1Click deposit address.
 * @property {string} [depositMemo] - The deposit memo, if the id has one.
 */

/** The separator between the deposit address and the memo in a swidge id. */
const ID_MEMO_SEPARATOR = '#'

/**
 * Encodes a deposit address and optional memo into a swidge id.
 *
 * @internal
 * @param {string} depositAddress - The 1Click deposit address.
 * @param {string} [depositMemo] - The deposit memo, if the quote has one.
 * @returns {string} The swidge id: the deposit address, or '<address>#<memo>' with a memo.
 */
export function encodeSwidgeId (depositAddress, depositMemo) {
  return depositMemo ? `${depositAddress}${ID_MEMO_SEPARATOR}${depositMemo}` : depositAddress
}

/**
 * Decodes a swidge id into deposit address and memo.
 *
 * @internal
 * @param {string} id - The swidge id: the deposit address, or '<address>#<memo>'.
 * @returns {SwidgeIdParts} The deposit address and, if the id has one, the memo.
 * @throws {ValueError} If the id is empty or blank.
 * @throws {ValueError} If the id has a memo separator with an empty address or memo.
 */
export function decodeSwidgeId (id) {
  const trimmed = id.trim()
  if (trimmed === '') {
    throw new ValueError('The swidge id must be a non-empty string (the deposit address returned by swidge).')
  }

  const index = trimmed.indexOf(ID_MEMO_SEPARATOR)
  if (index === -1) return { depositAddress: trimmed }

  const depositAddress = trimmed.slice(0, index)
  const depositMemo = trimmed.slice(index + 1)
  if (depositAddress === '' || depositMemo === '') {
    throw new ValueError(`The swidge id '${trimmed}' is not valid.`)
  }
  return { depositAddress, depositMemo }
}
