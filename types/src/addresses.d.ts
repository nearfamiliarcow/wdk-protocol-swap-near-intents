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
 * Tells whether an address is in a valid format for a 1Click chain. This is a format check only
 * (length, alphabet, and checksum where the format has one); it does not check that the address
 * exists on chain. EVM, Solana, Tron, TON, Aptos, NEAR and Bitcoin addresses get a dedicated
 * check; any other chain gets a generic one (1-128 printable ASCII characters, no whitespace).
 * An empty address or one with leading or trailing whitespace is never valid.
 * The chain is a 1Click chain id, a WDK blockchain name or an EVM chain id; a chain the module
 * does not know gets the generic check.
 *
 * @example
 * isValidAddress('eth', '0x742d35Cc6634C0532925a3b844Bc454e4438f44e') // true
 * isValidAddress(42161, '0x742d35Cc6634C0532925a3b844Bc454e4438f44e') // true
 * isValidAddress('sol', '0x742d35Cc6634C0532925a3b844Bc454e4438f44e') // false
 * @param chain - The chain the address belongs to: a 1Click chain id ('arb'), a WDK blockchain name ('arbitrum') or an EVM chain id (42161).
 * @param address - The address to check.
 * @returns True if the address has a valid format for the chain, false otherwise.
 */
export function isValidAddress (chain: string | number, address: string): boolean
