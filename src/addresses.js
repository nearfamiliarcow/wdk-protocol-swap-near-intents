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

import { getChainInfo, toOneClickChainId } from './chains.js'
import { findOptional } from './utils.js'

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

/** A 0x-prefixed hex address of any length, whose letter case is not significant. */
const HEX_ADDRESS_RE = /^0x[0-9a-f]+$/i

/** TON friendly address tags: bounceable / non-bounceable, optionally test-only. */
const TON_TAGS = new Set([0x11, 0x51, 0x91, 0xd1])

/** The length of a decoded TON friendly address: tag, workchain, 32-byte hash and 2-byte CRC. */
const TON_ADDRESS_BYTES = 36

/** The offset of the CRC in a decoded TON friendly address. */
const TON_CRC_OFFSET = 34

/** The CRC16-XMODEM polynomial of TON friendly addresses. */
const CRC16_POLYNOMIAL = 0x1021

/** The top bit of a 16-bit CRC register. */
const CRC16_TOP_BIT = 0x8000

/** The mask that keeps a CRC register at 16 bits. */
const CRC16_MASK = 0xffff

/** The low byte of a 16-bit value. */
const BYTE_MASK = 0xff

/** Bits per byte. */
const BITS_PER_BYTE = 8

/** The shortest base58 Solana address. */
const SOLANA_MIN_LENGTH = 32

/** The longest base58 Solana address. */
const SOLANA_MAX_LENGTH = 44

/** The length of a decoded Solana address (an ed25519 public key). */
const SOLANA_KEY_BYTES = 32

/** The max. length of a bech32 string, as BIP-173 allows for segwit addresses. */
const BECH32_MAX_LENGTH = 90

/** The program lengths of segwit v0 addresses: P2WPKH (20 bytes) and P2WSH (32 bytes). */
const SEGWIT_V0_PROGRAM_BYTES = [20, 32]

/** The first segwit version encoded with bech32m (taproot). */
const SEGWIT_MIN_BECH32M_VERSION = 1

/** The last segwit version. */
const SEGWIT_MAX_VERSION = 16

/** The shortest witness program of segwit v1+ addresses. */
const SEGWIT_MIN_PROGRAM_BYTES = 2

/** The longest witness program of segwit v1+ addresses. */
const SEGWIT_MAX_PROGRAM_BYTES = 40

/** The length of a decoded base58check address payload: a version byte and a 20-byte hash. */
const BASE58_PAYLOAD_BYTES = 21

/** The version byte of Bitcoin P2PKH addresses. */
const BTC_P2PKH_VERSION = 0x00

/** The version byte of Bitcoin P2SH addresses. */
const BTC_P2SH_VERSION = 0x05

/** The version byte of Tron addresses. */
const TRON_VERSION = 0x41

/** The shortest NEAR named account id. */
const NEAR_NAMED_MIN_LENGTH = 2

/** The longest NEAR named account id. */
const NEAR_NAMED_MAX_LENGTH = 64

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
    crc ^= byte << BITS_PER_BYTE
    for (let i = 0; i < BITS_PER_BYTE; i++) {
      crc = crc & CRC16_TOP_BIT ? ((crc << 1) ^ CRC16_POLYNOMIAL) & CRC16_MASK : (crc << 1) & CRC16_MASK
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
  if (address.length < SOLANA_MIN_LENGTH || address.length > SOLANA_MAX_LENGTH) return false
  return decodeBase58(address)?.length === SOLANA_KEY_BYTES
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
        const { prefix, words } = codec.decode(/** @type {`${string}1${string}`} */ (lower), BECH32_MAX_LENGTH)
        if (prefix !== 'bc' || words.length === 0) continue
        const version = words[0]
        const program = codec.fromWords(words.slice(1))
        if (version === 0 && codec === bech32 && SEGWIT_V0_PROGRAM_BYTES.includes(program.length)) return true
        if (version >= SEGWIT_MIN_BECH32M_VERSION && version <= SEGWIT_MAX_VERSION && codec === bech32m &&
          program.length >= SEGWIT_MIN_PROGRAM_BYTES && program.length <= SEGWIT_MAX_PROGRAM_BYTES) return true
      } catch { }
    }
    return false
  }

  if (!/^[13]/.test(address)) return false
  const payload = decodeBase58Check(address)
  return payload !== undefined && payload.length === BASE58_PAYLOAD_BYTES &&
    (payload[0] === BTC_P2PKH_VERSION || payload[0] === BTC_P2SH_VERSION)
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
  if (bytes === undefined || bytes.length !== TON_ADDRESS_BYTES || !TON_TAGS.has(bytes[0])) return false
  const crc = crc16(bytes.subarray(0, TON_CRC_OFFSET))
  return bytes[TON_CRC_OFFSET] === (crc >> BITS_PER_BYTE) && bytes[TON_CRC_OFFSET + 1] === (crc & BYTE_MASK)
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
  return payload !== undefined && payload.length === BASE58_PAYLOAD_BYTES && payload[0] === TRON_VERSION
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
 * Tells whether a string is a NEAR implicit account id.
 *
 * @internal
 * @param {string} address - The account id to check.
 * @returns {boolean} True for 64 lowercase hex characters.
 */
export function isNearImplicitAccount (address) {
  return NEAR_IMPLICIT_RE.test(address)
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
  return address.length >= NEAR_NAMED_MIN_LENGTH && address.length <= NEAR_NAMED_MAX_LENGTH && NEAR_NAMED_RE.test(address)
}

/**
 * Tells whether an address is in a valid format for a 1Click chain. This is a format check only
 * (length, alphabet, and checksum where the format has one); it does not check that the address
 * exists on chain. EVM, Solana, Tron, TON, Aptos, NEAR and Bitcoin addresses get a dedicated
 * check; any other chain gets a generic one (1-128 printable ASCII characters, no whitespace).
 * An empty address or one with leading or trailing whitespace is never valid.
 *
 * The chain is a 1Click chain id, a WDK blockchain name or an EVM chain id; a chain the module
 * does not know gets the generic check.
 *
 * @example
 * isValidAddress('eth', '0x742d35Cc6634C0532925a3b844Bc454e4438f44e') // true
 * isValidAddress(42161, '0x742d35Cc6634C0532925a3b844Bc454e4438f44e') // true
 * isValidAddress('sol', '0x742d35Cc6634C0532925a3b844Bc454e4438f44e') // false
 * @param {string | number} chain - The chain the address belongs to: a 1Click chain id ('arb'), a WDK blockchain name ('arbitrum') or an EVM chain id (42161).
 * @param {string} address - The address to check.
 * @returns {boolean} True if the address has a valid format for the chain, false otherwise.
 */
export function isValidAddress (chain, address) {
  if (address === '' || address !== address.trim()) return false

  const id = findOptional(() => toOneClickChainId(chain))
  if (id === undefined) return GENERIC_RE.test(address)

  const { type } = getChainInfo(id)

  if (type === 'evm') return isEvmAddress(address)
  if (type === 'svm') return isSolanaAddress(address)
  if (type === 'tvm') return isTronAddress(address)
  if (type === 'ton') return isTonAddress(address)
  if (type === 'aptos') return isAptosAddress(address)
  if (type === 'near') return isNearAccountId(address)
  if (id === 'btc') return isBitcoinAddress(address)

  return GENERIC_RE.test(address)
}

/**
 * Normalises an address for comparisons and lookups: 0x hex addresses are lowercased (EIP-55
 * checksums are only a casing), every other format (base58, TON, NEAR account ids) is
 * case-sensitive and kept as-is.
 *
 * @internal
 * @param {string} address - The address to normalise.
 * @returns {string} The address, lowercased if it is a 0x hex address.
 */
export function normalizeAddress (address) {
  return HEX_ADDRESS_RE.test(address) ? address.toLowerCase() : address
}

/**
 * Compares two addresses of the same chain with {@link normalizeAddress}: 0x hex addresses ignore
 * letter case, every other format is compared exactly.
 *
 * @internal
 * @param {unknown} a - The first address; a non-string never matches.
 * @param {unknown} b - The second address; a non-string never matches.
 * @returns {boolean} True if both are strings that denote the same address.
 */
export function sameAddress (a, b) {
  return typeof a === 'string' && typeof b === 'string' && normalizeAddress(a) === normalizeAddress(b)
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
 * @param {string} value - The string to check.
 * @returns {boolean} True if the string is of the form 'nep141:', 'nep171:' or 'nep245:' followed by 1-240 id characters.
 */
export function isValidAssetId (value) {
  return ASSET_ID_RE.test(value)
}
