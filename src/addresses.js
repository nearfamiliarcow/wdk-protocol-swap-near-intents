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

import { sha256 } from '@noble/hashes/sha2.js'
import { base58, base58check, base64url, bech32, bech32m } from '@scure/base'

import { getChainInfo } from './chains.js'

// Address format checks per chain family. These are format checks only (length, alphabet,
// checksum where the format has one): they catch typos and addresses for the wrong chain before
// a quote is requested; 1Click validates addresses again on its side.

const BASE58CHECK = base58check(sha256)

const EVM_RE = /^0x[0-9a-fA-F]{40}$/
const APTOS_RE = /^0x[0-9a-fA-F]{64}$/
const TON_RAW_RE = /^-?\d{1,3}:[0-9a-fA-F]{64}$/
const TON_FRIENDLY_RE = /^[A-Za-z0-9+/_-]{48}$/
const NEAR_NAMED_RE = /^(([a-z\d]+[-_])*[a-z\d]+\.)*([a-z\d]+[-_])*[a-z\d]+$/
const NEAR_IMPLICIT_RE = /^[0-9a-f]{64}$/
const GENERIC_RE = /^[\x21-\x7e]{1,128}$/
const ASSET_ID_RE = /^nep(141|171|245):[A-Za-z0-9._\-:]{1,240}$/

/** TON friendly address tags: bounceable / non-bounceable, optionally test-only. */
const TON_TAGS = new Set([0x11, 0x51, 0x91, 0xd1])

/**
 * Decodes a base58 string.
 *
 * @param {string} value - A base58 string.
 * @returns {Uint8Array | undefined} The decoded bytes, or undefined if the string is not valid base58.
 */
function decodeBase58 (value) {
  try {
    return base58.decode(value)
  } catch {
    return undefined
  }
}

/**
 * Decodes a base58check string (base58 with a double-SHA-256 checksum).
 *
 * @param {string} value - A base58check string.
 * @returns {Uint8Array | undefined} The payload without the checksum, or undefined if the string or checksum is not valid.
 */
function decodeBase58Check (value) {
  try {
    return BASE58CHECK.decode(value)
  } catch {
    return undefined
  }
}

/**
 * CRC16-XMODEM (polynomial 0x1021), as used by TON friendly addresses.
 *
 * @param {Uint8Array} data - The bytes to checksum.
 * @returns {number} The 16-bit checksum.
 */
function crc16 (data) {
  let crc = 0
  for (const byte of data) {
    crc ^= byte << 8
    for (let i = 0; i < 8; i++) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff
    }
  }
  return crc
}

/**
 * Decodes a base64 or base64url string.
 *
 * @param {string} value - A base64 or base64url string.
 * @returns {Uint8Array | undefined} The decoded bytes, or undefined if the string is not valid base64.
 */
function decodeBase64 (value) {
  try {
    return base64url.decode(value.replace(/\+/g, '-').replace(/\//g, '_'))
  } catch {
    return undefined
  }
}

/**
 * Tells whether an address is in the EVM format.
 *
 * @internal
 * @param {string} address - The address to check.
 * @returns {boolean} True for a 0x-prefixed 20-byte hex address (any letter case).
 */
export function isEvmAddress (address) {
  return EVM_RE.test(address)
}

/**
 * Tells whether an address is in the Solana format.
 *
 * @internal
 * @param {string} address - The address to check.
 * @returns {boolean} True for a base58 Solana address (32 bytes).
 */
export function isSolanaAddress (address) {
  if (address.length < 32 || address.length > 44) return false
  return decodeBase58(address)?.length === 32
}

/**
 * Tells whether an address is in a mainnet Bitcoin format.
 *
 * @internal
 * @param {string} address - The address to check.
 * @returns {boolean} True for a mainnet Bitcoin address: bech32 (segwit v0), bech32m (v1+) or base58check P2PKH/P2SH.
 */
export function isBitcoinAddress (address) {
  if (/^bc1/i.test(address)) {
    if (address !== address.toLowerCase() && address !== address.toUpperCase()) return false
    const lower = address.toLowerCase()
    for (const codec of [bech32, bech32m]) {
      try {
        const { prefix, words } = codec.decode(/** @type {`${string}1${string}`} */ (lower), 90)
        if (prefix !== 'bc' || words.length === 0) continue
        const version = words[0]
        const program = codec.fromWords(words.slice(1))
        if (version === 0 && codec === bech32 && (program.length === 20 || program.length === 32)) return true
        if (version >= 1 && version <= 16 && codec === bech32m && program.length >= 2 && program.length <= 40) return true
      } catch { }
    }
    return false
  }

  if (!/^[13]/.test(address)) return false
  const payload = decodeBase58Check(address)
  return payload !== undefined && payload.length === 21 && (payload[0] === 0x00 || payload[0] === 0x05)
}

/**
 * Tells whether an address is in a TON format.
 *
 * @internal
 * @param {string} address - The address to check.
 * @returns {boolean} True for a raw ('0:<hex>') or user-friendly (48 base64/base64url chars, valid CRC) TON address.
 */
export function isTonAddress (address) {
  if (TON_RAW_RE.test(address)) return true
  if (!TON_FRIENDLY_RE.test(address)) return false

  const bytes = decodeBase64(address)
  if (bytes === undefined || bytes.length !== 36 || !TON_TAGS.has(bytes[0])) return false
  const crc = crc16(bytes.subarray(0, 34))
  return bytes[34] === (crc >> 8) && bytes[35] === (crc & 0xff)
}

/**
 * Tells whether an address is in the Tron format.
 *
 * @internal
 * @param {string} address - The address to check.
 * @returns {boolean} True for a base58check Tron address ('T...', version byte 0x41).
 */
export function isTronAddress (address) {
  if (!/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(address)) return false
  const payload = decodeBase58Check(address)
  return payload !== undefined && payload.length === 21 && payload[0] === 0x41
}

/**
 * Tells whether an address is in the Aptos format.
 *
 * @internal
 * @param {string} address - The address to check.
 * @returns {boolean} True for a long-form Aptos address (0x + 64 hex characters).
 */
export function isAptosAddress (address) {
  return APTOS_RE.test(address)
}

/**
 * Tells whether a string is a NEAR account id.
 *
 * @internal
 * @param {string} address - The account id to check.
 * @returns {boolean} True for a NEAR named account (2-64 chars), implicit account (64 hex) or eth-implicit account (0x + 40 hex).
 */
export function isNearAccountId (address) {
  if (NEAR_IMPLICIT_RE.test(address)) return true
  if (/^0x[0-9a-f]{40}$/.test(address)) return true
  return address.length >= 2 && address.length <= 64 && NEAR_NAMED_RE.test(address)
}

/**
 * Tells whether an address is in a valid format for a 1Click chain. This is a format check only
 * (length, alphabet, and checksum where the format has one); it does not check that the address
 * exists on chain. EVM, Solana, Tron, TON, Aptos, NEAR and Bitcoin addresses get a dedicated
 * check; any other chain gets a generic one (1-128 printable ASCII characters, no whitespace).
 * An empty address or one with leading or trailing whitespace is never valid.
 *
 * @example
 * isValidAddress('eth', '0x742d35Cc6634C0532925a3b844Bc454e4438f44e') // true
 * isValidAddress('sol', '0x742d35Cc6634C0532925a3b844Bc454e4438f44e') // false
 * @param {string} chain - The 1Click chain id the address belongs to (e.g. 'eth', 'arb', 'sol', 'btc', 'near').
 * @param {string} address - The address to check.
 * @returns {boolean} True if the address has a valid format for the chain, false otherwise.
 */
export function isValidAddress (chain, address) {
  if (address === '' || address !== address.trim()) return false

  const { type } = getChainInfo(chain)

  if (type === 'evm') return isEvmAddress(address)
  if (type === 'svm') return isSolanaAddress(address)
  if (type === 'tvm') return isTronAddress(address)
  if (type === 'ton') return isTonAddress(address)
  if (type === 'aptos') return isAptosAddress(address)
  if (type === 'near') return isNearAccountId(address)
  if (chain === 'btc') return isBitcoinAddress(address)

  return GENERIC_RE.test(address)
}

/**
 * Compares two addresses of the same chain: 0x hex addresses ignore letter case (EIP-55
 * checksums are only a casing), every other format is compared exactly.
 *
 * @internal
 * @param {unknown} a - The first address; a non-string never matches.
 * @param {unknown} b - The second address; a non-string never matches.
 * @returns {boolean} True if both are strings that denote the same address.
 */
export function sameAddress (a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false
  if (/^0x[0-9a-fA-F]+$/.test(a) && /^0x[0-9a-fA-F]+$/.test(b)) return a.toLowerCase() === b.toLowerCase()
  return a === b
}

/**
 * Tells whether a string looks like a 1Click asset id ('nep141:...', 'nep245:...', 'nep171:...').
 *
 * @internal
 * @param {string} value - The string to check.
 * @returns {boolean} True if the string starts with 'nep<digits>:' (any letter case).
 */
export function looksLikeAssetId (value) {
  return /^nep\d+:/i.test(value)
}

/**
 * Tells whether a string is a well-formed 1Click asset id.
 *
 * @internal
 * @param {unknown} value - The value to check.
 * @returns {boolean} True if the value is a string of the form 'nep141:', 'nep171:' or 'nep245:' followed by 1-240 id characters.
 */
export function isValidAssetId (value) {
  return typeof value === 'string' && ASSET_ID_RE.test(value)
}
