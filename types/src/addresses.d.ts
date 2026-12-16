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
 * Tells whether an address has a valid format for a 1Click chain: EVM, Solana, Tron, TON,
 * Aptos, NEAR and Bitcoin addresses get a dedicated check (alphabet, length, checksum), other
 * chains a generic one (1 to 128 printable characters). An empty address, or one with leading or
 * trailing whitespace, is not valid. A format check only: 1Click validates addresses again.
 *
 * @param chain - The 1Click chain id, e.g. 'eth', 'sol' or 'btc'.
 * @param address - The address to check.
 * @returns True if the address has a valid format for the chain.
 */
export function isValidAddress (chain: string, address: string): boolean
