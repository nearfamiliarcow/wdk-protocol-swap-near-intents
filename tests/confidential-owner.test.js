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

// The canonical owner of the NEAR Confidential Balance (DESIGN-OWNER.md): the owner rule of
// resolveConfidentialOwner over a fake WDK (its public getAccount only), and protocol instances
// configured with 'confidentialBalance.owner': the owner instance signs; every other instance
// shields into the owner's balance, reads it with the owner's session and refuses spends. The
// wallets are dummy accounts with the throwaway keys of confidential-balance.test.js. No network.

import { afterEach, beforeEach, describe, expect, jest, test } from '@jest/globals'

import { ed25519 } from '@noble/curves/ed25519.js'
import { secp256k1 } from '@noble/curves/secp256k1.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { keccak_256 as keccak256 } from '@noble/hashes/sha3.js'
import { base58, hex } from '@scure/base'

import NearIntentsSwidgeProtocol, {
  ConfidentialStatusUnavailableError,
  ConfidentialSwapError,
  DisposalError,
  ProviderError,
  UnsupportedOperationError,
  ValueError,
  resolveConfidentialOwner
} from '../index.js'

import {
  BTC_ADDRESS,
  DUMMY_PROXY_URL,
  EVM_ADDRESS,
  OTHER_PROXY_URL,
  TEST_SIGNING_PUBLIC_KEY,
  balanceReads,
  fetchInit,
  jsonResponse,
  loadFixture,
  postedBodies,
  quoteResponse,
  routeFetch,
  signAsEvmWallet,
  statusResponse,
  useFixedClock
} from './support.js'

const fetchMock = jest.fn()
const signMock = jest.fn()
const transferMock = jest.fn()
const sendTransactionMock = jest.fn()

/** The owners of the throwaway keys of confidential-balance.test.js. */
const EVM = { address: '0x724ADE1293E8D4EA213920C2983B59B78BAB8FAD', accountId: '0x724ade1293e8d4ea213920c2983b59b78bab8fad' }
const EVM_1 = { address: EVM_ADDRESS, accountId: EVM_ADDRESS.toLowerCase() }
const SMART_ADDRESS = '0x1111222233334444555566667777888899990000'
const TRON = { address: 'TYMwLWunNTpkJVrqmezAqo8y532H1ntbtT', accountId: '0xf59f421e6bc5edc82a4d5e12efaba3ab92c3b326' }
const SOLANA = { address: 'DRbjaXa5TakWeswRReorQsYRGqVCqYY4bdsG3jvwarnm', accountId: 'b89974dde84f7be5b7866e9194918464fea5465ed0cb47f76bf4d9dc5c58f76a' }

const DUMMY_ACCESS_TOKEN = loadFixture('confidential/auth-response.json').accessToken

const SOL_USDT = 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB'
const SOL_USDT_ASSET = 'nep141:sol-c800a4bd850783ccb82c2b2c7e84175443606352.omft.near'
const NEAR_USDT_ASSET = 'nep141:usdt.tether-token.near'

const QUOTE_URL = `${DUMMY_PROXY_URL}/v0/quote`
const BALANCES_URL = `${DUMMY_PROXY_URL}/v0/account/balances`

/** The EVM owner reference resolveConfidentialOwner returns for the default wallet. */
const EVM_OWNER = { accountId: EVM.accountId, family: 'evm', index: 0, blockchain: 'ethereum' }

// Dummy wallet accounts: the module detects the family from the class name and the account
// kind from its methods. Each account has its own address.

/** Every dummy account of the current test. */
const ACCOUNTS = []

class DummyAccount {
  constructor (address) {
    this.address = address
    this.disposed = false
    ACCOUNTS.push(this)
  }

  async getAddress () { return this.address }
  async getBalance () { return 10_000_000_000n }
  async getTokenBalance () { return 10_000_000_000n }
  async quoteTransfer () { return { fee: 5_000n } }
  async quoteSendTransaction () { return { fee: 5_000n } }
  sendTransaction (tx) { return sendTransactionMock(tx) }
  transfer (options) { return transferMock(options) }
  sign (message) { return signMock(message, this) }
}

const utf8 = (text) => new TextEncoder().encode(text)

/** Signs like wdk-wallet-tron: the 'TRON' EIP-191 style prefix, 0x r s v, v 27 or 28. */
function signAsTronWallet (text) {
  const message = utf8(text)
  const hash = keccak256(new Uint8Array([...utf8(`\x19TRON Signed Message:\n${message.length}`), ...message]))
  const recovered = secp256k1.sign(hash, sha256(utf8('dummy-tron-key')), { prehash: false, format: 'recovered' })
  return `0x${hex.encode(recovered.subarray(1))}${(recovered[0] + 27).toString(16)}`
}

/** Signs like wdk-wallet-solana (and wdk-wallet-solana-gasless, which shares its signer): ed25519 over the UTF-8 message, hex. */
function signAsSolanaWallet (text) {
  return hex.encode(ed25519.sign(utf8(text), sha256(utf8('dummy-solana-key'))))
}

/** Signs a message with the throwaway key of the account's family (by its class name). */
function signAsAccount (text, account) {
  const name = account.constructor.name
  if (name.startsWith('WalletAccountSolana')) return signAsSolanaWallet(text)
  if (name.startsWith('WalletAccountTron')) return signAsTronWallet(text)
  return signAsEvmWallet(text)
}

class WalletAccountEvm extends DummyAccount {}
class WalletAccountSolana extends DummyAccount {}
class WalletAccountTron extends DummyAccount {}
class WalletAccountBtc extends DummyAccount {}

/** An ERC-4337 smart account (`@tetherto/wdk-wallet-evm-erc-4337`). */
class WalletAccountEvmErc4337 extends DummyAccount {
  getUserOperationReceipt () {}
}

/** An EVM 7702 gasless account (`@tetherto/wdk-wallet-evm-7702-gasless`): UserOperations, but the EOA's address and signature. */
class WalletAccountEvm7702Gasless extends DummyAccount {
  constructor (address) {
    super(address)
    this._config = { delegationAddress: '0xe6Cae83BdE06E4c305530e199D7217f42808555B', isSponsored: true }
  }

  getUserOperationReceipt () {}
}

/** A Solana gasless account (`@tetherto/wdk-wallet-solana-gasless`). */
class WalletAccountSolanaGasless extends DummyAccount {
  constructor (address) {
    super(address)
    this._paymaster = { getPaymentInstruction () {} }
  }

  getPaymasterTokenBalance () {}
}

/** A Tron gas-free account (`@tetherto/wdk-wallet-tron-gasfree`). */
class WalletAccountTronGasfree extends DummyAccount {
  _getGasfreeAccount () {}
}

/** The address of each family's account 0 and 1, as one seed derives them. */
const ADDRESSES = {
  WalletAccountEvm: [EVM.address, EVM_1.address],
  WalletAccountEvmErc4337: [SMART_ADDRESS, EVM_1.address],
  WalletAccountEvmPaymaster: [EVM.address],
  WalletAccountEvm7702Gasless: [EVM.address],
  WalletAccountSolana: [SOLANA.address],
  WalletAccountSolanaGasless: [SOLANA.address],
  WalletAccountTron: [TRON.address],
  WalletAccountTronGasfree: [TRON.address],
  WalletAccountBtc: [BTC_ADDRESS, BTC_ADDRESS]
}

/**
 * A fake WDK: its public getAccount(blockchain, index), with one cached account per position,
 * like the wallet managers. Unknown blockchains throw like WDK core.
 *
 * @param {Record<string, Function>} wallets - The account class of each registered blockchain.
 */
function fakeWdk (wallets) {
  const cache = new Map()
  const getAccount = jest.fn(async (blockchain, index = 0) => {
    const Account = wallets[blockchain]
    if (Account === undefined) throw new Error(`No wallet registered for blockchain: ${blockchain}.`)
    const key = `${blockchain}/${index}`
    if (!cache.has(key)) cache.set(key, new Account(ADDRESSES[Account.name][index]))
    return cache.get(key)
  })
  return { getAccount, blockchains: Object.keys(wallets) }
}

function createProtocol (account, config = {}) {
  return new NearIntentsSwidgeProtocol(account, {
    fetch: fetchMock,
    baseUrl: DUMMY_PROXY_URL,
    quoteSigningPublicKey: TEST_SIGNING_PUBLIC_KEY,
    retryDelayMs: 0,
    tokenCacheTtlMs: 0,
    ...config
  })
}

function withOwner (account, owner = EVM_OWNER, settings = {}) {
  return createProtocol(account, { confidentialBalance: { owner, ...settings } })
}

/** Asserts a rejection made before any request: the error class and fields, zero requests, nothing signed or sent. */
async function expectRefused (promise, ErrorClass, fields) {
  await expect(promise).rejects.toBeInstanceOf(ErrorClass)
  await expect(promise).rejects.toMatchObject(fields)
  expect(fetchMock).not.toHaveBeenCalled()
  expect(signMock).not.toHaveBeenCalled()
  expect(transferMock).not.toHaveBeenCalled()
  expect(sendTransactionMock).not.toHaveBeenCalled()
}

// One owner rule on both paths (DESIGN-OWNER.md): the address an account reports must be the
// key its sign() signs with. ERC-4337 (a Safe address) and Tron gas-free (a GasFree contract
// account) are refused with the advice to register the plain wallet of the same seed.

const SMART_ACCOUNT_REFUSAL = 'an ERC-4337 smart account: its address is a smart contract (a Safe), not the key it signs with'
const GASFREE_REFUSAL = 'a Tron gas-free account: its address is a GasFree contract account, not the key it signs with'
const PLAIN_EVM_ADVICE = 'Register the plain EVM wallet (@tetherto/wdk-wallet-evm) of the same seed for the owner, and keep this account for funding: a shield from it is a normal send.'
const PLAIN_TRON_ADVICE = 'Register the plain Tron wallet (@tetherto/wdk-wallet-tron) of the same seed for the owner, and keep this account for funding: a shield from it is a normal send.'
const NOT_MOVED = 'so it cannot own a private balance, and the owner is not moved to another family on its own.'
const SMART_ACCOUNT_OWNER_MESSAGE = `EVM account 0 on 'ethereum' is ${SMART_ACCOUNT_REFUSAL}, ${NOT_MOVED} ${PLAIN_EVM_ADVICE} Set 'owner' to the account of that wallet.`
const GASFREE_OWNER_MESSAGE = `Tron account 0 on 'tron' is ${GASFREE_REFUSAL}, ${NOT_MOVED} ${PLAIN_TRON_ADVICE} Set 'owner' to the account of that wallet.`

const NOT_OWNER_MESSAGE ="This private balance is owned by EVM account 0 on 'ethereum' (0x724ade1293e8d4ea213920c2983b59b78bab8fad): use the protocol of that account to sign in, spend, swap, withdraw or send privately. Nothing was sent."

beforeEach(() => {
  useFixedClock()
  fetchMock.mockReset()
  signMock.mockReset()
  transferMock.mockReset()
  sendTransactionMock.mockReset()
  signMock.mockImplementation(async (text, account) => signAsAccount(text, account))
})

afterEach(() => {
  jest.useRealTimers()
  // Sessions are process-wide: drop those of this test's accounts.
  for (const account of ACCOUNTS.splice(0)) createProtocol(account).clearConfidentialSession()
})

describe('resolveConfidentialOwner', () => {
  describe('default rule', () => {
    test.each([
      ['EVM, Solana, Tron and Bitcoin', { bitcoin: WalletAccountBtc, solana: WalletAccountSolana, ethereum: WalletAccountEvm, tron: WalletAccountTron }, EVM_OWNER],
      ['EVM on two chains (same account 0)', { ethereum: WalletAccountEvm, arbitrum: WalletAccountEvm }, EVM_OWNER],
      ['Solana, Tron and Bitcoin', { bitcoin: WalletAccountBtc, tron: WalletAccountTron, solana: WalletAccountSolana }, { accountId: SOLANA.accountId, family: 'solana', index: 0, blockchain: 'solana' }],
      ['Solana only', { solana: WalletAccountSolana }, { accountId: SOLANA.accountId, family: 'solana', index: 0, blockchain: 'solana' }],
      ['Tron and Bitcoin', { bitcoin: WalletAccountBtc, tron: WalletAccountTron }, { accountId: TRON.accountId, family: 'tron', index: 0, blockchain: 'tron' }]
    ])('should pick the owner of a wallet with %s', async (_, wallets, expected) => {
      const wdk = fakeWdk(wallets)

      const owner = await resolveConfidentialOwner(wdk, { blockchains: wdk.blockchains })

      expect(owner).toEqual(expected)
    })

    test('should give the same owner id for two wallets from the same seed, and for every instance of it', async () => {
      const wallets = { ethereum: WalletAccountEvm, solana: WalletAccountSolana, bitcoin: WalletAccountBtc }
      const first = fakeWdk(wallets)
      const second = fakeWdk(wallets)

      const owner = await resolveConfidentialOwner(first, { blockchains: first.blockchains })
      const restored = await resolveConfidentialOwner(second, { blockchains: second.blockchains })

      expect(restored).toEqual(owner)
      const ids = await Promise.all(['ethereum', 'solana', 'bitcoin'].map(async (blockchain) =>
        withOwner(await second.getAccount(blockchain), restored).getConfidentialAccountId()))
      expect(ids).toEqual([EVM.accountId, EVM.accountId, EVM.accountId])
      expect(fetchMock).not.toHaveBeenCalled()
      expect(signMock).not.toHaveBeenCalled()
    })

    test('should read only addresses: nothing is signed or requested', async () => {
      const wdk = fakeWdk({ ethereum: WalletAccountEvm, solana: WalletAccountSolana })

      await resolveConfidentialOwner(wdk, { blockchains: wdk.blockchains })

      expect(wdk.getAccount.mock.calls).toEqual([['ethereum', 0], ['solana', 0]])
      expect(signMock).not.toHaveBeenCalled()
      expect(fetchMock).not.toHaveBeenCalled()
    })

    test.each([
      ['an ERC-4337 smart account', { ethereum: WalletAccountEvmErc4337, solana: WalletAccountSolana }, SMART_ACCOUNT_OWNER_MESSAGE],
      ['a Tron gas-free account', { tron: WalletAccountTronGasfree, bitcoin: WalletAccountBtc }, GASFREE_OWNER_MESSAGE]
    ])('should refuse %s as the owner, without falling back to another family', async (_, wallets, message) => {
      const wdk = fakeWdk(wallets)

      const promise = resolveConfidentialOwner(wdk, { blockchains: wdk.blockchains })

      await expect(promise).rejects.toBeInstanceOf(ConfidentialSwapError)
      await expect(promise).rejects.toMatchObject({ reason: 'CONFIDENTIAL_OWNER_UNSUPPORTED', message })
    })

    test('should refuse a Bitcoin-only wallet', async () => {
      const wdk = fakeWdk({ bitcoin: WalletAccountBtc })

      const promise = resolveConfidentialOwner(wdk, { blockchains: wdk.blockchains })

      await expect(promise).rejects.toBeInstanceOf(ConfidentialSwapError)
      await expect(promise).rejects.toMatchObject({
        reason: 'CONFIDENTIAL_OWNER_UNSUPPORTED',
        message: "None of the wallets 'bitcoin' is an EVM, Solana or Tron wallet: a private balance needs one of them as its owner. Shield from the other chains into a balance owned by an EVM, Solana or Tron account."
      })
    })

    test('should refuse two plain accounts of the owner family with different ids', async () => {
      const plain = fakeWdk({ ethereum: WalletAccountEvm, polygon: WalletAccountEvm })
      plain.getAccount.mockImplementation(async (blockchain) => new WalletAccountEvm(blockchain === 'ethereum' ? EVM.address : EVM_1.address))

      const promise = resolveConfidentialOwner(plain, { blockchains: plain.blockchains })

      await expect(promise).rejects.toBeInstanceOf(ValueError)
      await expect(promise).rejects.toMatchObject({
        message: `The EVM accounts 0 of 'ethereum' and 'polygon' have different owner ids (${EVM.accountId}, ${EVM_1.accountId}): set 'owner.blockchain' to the one that owns the private balance.`
      })
    })
  })

  describe('override', () => {
    test('should pick the family of the override over the default', async () => {
      const wdk = fakeWdk({ ethereum: WalletAccountEvm, solana: WalletAccountSolana })

      const owner = await resolveConfidentialOwner(wdk, { blockchains: wdk.blockchains, owner: { family: 'solana' } })

      expect(owner).toEqual({ accountId: SOLANA.accountId, family: 'solana', index: 0, blockchain: 'solana' })
    })

    test('should pick the account index of the override', async () => {
      const wdk = fakeWdk({ ethereum: WalletAccountEvm, solana: WalletAccountSolana })

      const owner = await resolveConfidentialOwner(wdk, { blockchains: wdk.blockchains, owner: { family: 'evm', index: 1 } })

      expect(owner).toEqual({ accountId: EVM_1.accountId, family: 'evm', index: 1, blockchain: 'ethereum' })
      expect(wdk.getAccount.mock.calls).toEqual([['ethereum', 1], ['solana', 1]])
    })

    test('should pick the blockchain of the override, next to a smart account of the same family', async () => {
      const wdk = fakeWdk({ base: WalletAccountEvmErc4337, arbitrum: WalletAccountEvm })

      const owner = await resolveConfidentialOwner(wdk, { blockchains: wdk.blockchains, owner: { family: 'evm', blockchain: 'arbitrum' } })

      expect(owner).toEqual({ accountId: EVM.accountId, family: 'evm', index: 0, blockchain: 'arbitrum' })
      expect(wdk.getAccount.mock.calls).toEqual([['arbitrum', 0]])
    })

    test('should throw a ValueError if the wallet has no account of the override family', async () => {
      const wdk = fakeWdk({ ethereum: WalletAccountEvm })

      const promise = resolveConfidentialOwner(wdk, { blockchains: wdk.blockchains, owner: { family: 'tron' } })

      await expect(promise).rejects.toBeInstanceOf(ValueError)
      await expect(promise).rejects.toMatchObject({ message: "None of the wallets 'ethereum' is a Tron wallet: register one, or choose another 'owner.family'." })
    })

    test('should throw a ValueError if the override blockchain is not of the override family', async () => {
      const wdk = fakeWdk({ ethereum: WalletAccountEvm, solana: WalletAccountSolana })

      const promise = resolveConfidentialOwner(wdk, { blockchains: wdk.blockchains, owner: { family: 'evm', blockchain: 'solana' } })

      await expect(promise).rejects.toBeInstanceOf(ValueError)
      await expect(promise).rejects.toMatchObject({ message: "None of the wallets 'solana' is an EVM wallet: register one, or choose another 'owner.family'." })
    })
  })

  describe('options and wallet failures', () => {
    test.each([
      ['blockchains is empty', { blockchains: [] }, "The 'blockchains' option must list the wallets of the WDK, e.g. ['ethereum', 'solana']."],
      ['blockchains has a blank name', { blockchains: ['ethereum', ' '] }, "The 'blockchains' option must list the wallets of the WDK, e.g. ['ethereum', 'solana']."],
      ['blockchains has a duplicate', { blockchains: ['ethereum', 'ethereum'] }, "The 'blockchains' option lists 'ethereum' twice."],
      ['owner.family is unknown', { blockchains: ['ethereum'], owner: { family: 'bitcoin' } }, "The 'owner.family' option must be 'evm', 'solana' or 'tron', not 'bitcoin'."],
      ['owner.index is negative', { blockchains: ['ethereum'], owner: { family: 'evm', index: -1 } }, "The 'owner.index' option must be an integer from 0 to 2147483647."],
      ['owner.index is not an integer', { blockchains: ['ethereum'], owner: { family: 'evm', index: 0.5 } }, "The 'owner.index' option must be an integer from 0 to 2147483647."],
      ['owner.blockchain is not listed', { blockchains: ['ethereum'], owner: { family: 'evm', blockchain: 'base' } }, "The 'owner.blockchain' option 'base' is not one of the 'blockchains'."]
    ])('should throw a ValueError if %s', async (_, options, message) => {
      const wdk = fakeWdk({ ethereum: WalletAccountEvm })

      const promise = resolveConfidentialOwner(wdk, options)

      await expect(promise).rejects.toBeInstanceOf(ValueError)
      await expect(promise).rejects.toMatchObject({ message })
      expect(wdk.getAccount).not.toHaveBeenCalled()
    })

    test('should throw a ValueError if the WDK has no wallet for a listed blockchain', async () => {
      const wdk = fakeWdk({ ethereum: WalletAccountEvm })

      const promise = resolveConfidentialOwner(wdk, { blockchains: ['ethereum', 'base'] })

      await expect(promise).rejects.toBeInstanceOf(ValueError)
      await expect(promise).rejects.toMatchObject({
        message: "The WDK did not return account 0 of 'base' (No wallet registered for blockchain: base.).",
        cause: expect.any(Error)
      })
    })

    test('should pass a WDK error of the wallet through unchanged (a disposed account)', async () => {
      const wdk = fakeWdk({ ethereum: WalletAccountEvm })
      const failure = new DisposalError('dummy-disposed')
      wdk.getAccount.mockResolvedValue(Object.assign(new WalletAccountEvm(EVM.address), { getAddress: async () => { throw failure } }))

      await expect(resolveConfidentialOwner(wdk, { blockchains: wdk.blockchains })).rejects.toBe(failure)
    })

    test('should throw a ProviderError if the wallet fails to return the address of the owner', async () => {
      const wdk = fakeWdk({ ethereum: WalletAccountEvm })
      const failure = new Error('dummy-address-failure')
      wdk.getAccount.mockResolvedValue(Object.assign(new WalletAccountEvm(EVM.address), { getAddress: async () => { throw failure } }))

      const promise = resolveConfidentialOwner(wdk, { blockchains: wdk.blockchains })

      await expect(promise).rejects.toBeInstanceOf(ProviderError)
      await expect(promise).rejects.toMatchObject({
        reason: 'OWNER_READ_FAILED',
        message: "The wallet failed to return the address of EVM account 0 on 'ethereum': dummy-address-failure",
        cause: failure
      })
    })
  })
})

describe('confidentialBalance.owner', () => {
  describe('constructor', () => {
    test.each([
      ['family is unknown', { ...EVM_OWNER, family: 'btc' }, "The 'confidentialBalance.owner.family' option must be 'evm', 'solana' or 'tron', not 'btc'."],
      ['index is negative', { ...EVM_OWNER, index: -1 }, "The 'confidentialBalance.owner.index' option must be an integer from 0 to 2147483647."],
      ['accountId is not an EVM owner id', { ...EVM_OWNER, accountId: SOLANA.accountId }, `The 'confidentialBalance.owner.accountId' option '${SOLANA.accountId}' is not an EVM owner id: pass the owner resolveConfidentialOwner returned.`],
      ['accountId is in upper case', { ...EVM_OWNER, accountId: EVM.address }, `The 'confidentialBalance.owner.accountId' option '${EVM.address}' is not an EVM owner id: pass the owner resolveConfidentialOwner returned.`],
      ['accountId is not a Solana owner id', { ...EVM_OWNER, family: 'solana' }, `The 'confidentialBalance.owner.accountId' option '${EVM.accountId}' is not a Solana owner id: pass the owner resolveConfidentialOwner returned.`],
      ['accountId is a burn id', { ...EVM_OWNER, accountId: `0x${'0'.repeat(40)}` }, `The 'confidentialBalance.owner.accountId' option '0x${'0'.repeat(40)}' is an id nobody can sign for.`],
      ['blockchain is blank', { ...EVM_OWNER, blockchain: '' }, "The 'confidentialBalance.owner.blockchain' option must not be blank."]
    ])('should throw a ValueError if the owner %s', (_, owner, message) => {
      expect(() => withOwner(new WalletAccountEvm(EVM.address), owner)).toThrow(new ValueError(message))
    })
  })

  describe('getConfidentialAccountId', () => {
    test.each([
      ['the owner account', () => new WalletAccountEvm(EVM.address)],
      ['a Solana account', () => new WalletAccountSolana(SOLANA.address)],
      ['a Bitcoin account', () => new WalletAccountBtc(BTC_ADDRESS)],
      ['an ERC-4337 smart account', () => new WalletAccountEvmErc4337(EVM_1.address)],
      ['no account', () => undefined]
    ])('should return the owner id on %s', async (_, account) => {
      const id = await withOwner(account()).getConfidentialAccountId()

      expect(id).toBe(EVM.accountId)
    })
  })

  describe('shields from another account', () => {
    test('should shield from a Solana account into the EVM owner balance (quoteSwidge)', async () => {
      routeFetch(fetchMock)
      const protocol = withOwner(new WalletAccountSolana(SOLANA.address))

      await protocol.quoteSwidge({ fromToken: SOL_USDT, toToken: NEAR_USDT_ASSET, toChain: 'near', fromTokenAmount: 5_000_000n, toConfidentialBalance: true })

      const [request] = postedBodies(fetchMock, '/v0/quote')
      expect(request).toMatchObject({
        originAsset: SOL_USDT_ASSET,
        recipient: EVM.accountId,
        recipientType: 'CONFIDENTIAL_INTENTS',
        refundTo: SOLANA.address
      })
    })

    test('should shield from a Solana account into the EVM owner balance (createShieldDeposit)', async () => {
      routeFetch(fetchMock, { quote: (request) => quoteResponseFor(request) })
      const protocol = withOwner(new WalletAccountSolana(SOLANA.address))

      const deposit = await protocol.createShieldDeposit({ fromChain: 'solana', fromToken: SOL_USDT_ASSET, toToken: NEAR_USDT_ASSET, toChain: 'near', fromTokenAmount: 5_000_000n, refundAddress: SOLANA.address })

      expect(deposit.recipient).toBe(EVM.accountId)
      expect(postedBodies(fetchMock, '/v0/quote')[0]).toMatchObject({ recipient: EVM.accountId, recipientType: 'CONFIDENTIAL_INTENTS' })
    })

    test('should create a shield deposit into the owner balance with no account bound', async () => {
      routeFetch(fetchMock, { quote: (request) => quoteResponseFor(request) })
      const protocol = withOwner(undefined)

      const deposit = await protocol.createShieldDeposit({ fromChain: 'solana', fromToken: SOL_USDT_ASSET, toToken: NEAR_USDT_ASSET, toChain: 'near', fromTokenAmount: 5_000_000n, refundAddress: SOLANA.address })

      expect(deposit.recipient).toBe(EVM.accountId)
    })

    test('should shield from a smart account into the owner balance', async () => {
      routeFetch(fetchMock, { quote: (request) => quoteResponseFor(request) })
      const protocol = withOwner(new WalletAccountEvmErc4337(EVM_1.address))

      const deposit = await protocol.createShieldDeposit({ fromChain: 'solana', fromToken: SOL_USDT_ASSET, toToken: NEAR_USDT_ASSET, toChain: 'near', fromTokenAmount: 5_000_000n, refundAddress: SOLANA.address })

      expect(deposit.recipient).toBe(EVM.accountId)
    })

    test("should throw a ValueError if a shield's 'recipient' is not the owner id", async () => {
      const protocol = withOwner(new WalletAccountSolana(SOLANA.address))

      const promise = protocol.quoteSwidge({ fromToken: SOL_USDT, toToken: NEAR_USDT_ASSET, toChain: 'near', fromTokenAmount: 5_000_000n, toConfidentialBalance: true, recipient: SOLANA.accountId })

      await expectRefused(promise, ValueError, {
        message: `A shield delivers into the account's own NEAR Confidential Balance ('${EVM.accountId}'): remove the 'recipient' option '${SOLANA.accountId}'.`
      })
    })

    test("should send the owner's session token with the shield quote of another account", async () => {
      routeFetch(fetchMock, { quote: (request) => quoteResponseFor(request) })
      const owner = new WalletAccountEvm(EVM.address)
      await withOwner(owner).authenticateConfidentialBalance()
      fetchMock.mockClear()
      signMock.mockClear()

      await withOwner(new WalletAccountSolana(SOLANA.address)).createShieldDeposit({ fromChain: 'solana', fromToken: SOL_USDT_ASSET, toToken: NEAR_USDT_ASSET, toChain: 'near', fromTokenAmount: 5_000_000n, refundAddress: SOLANA.address })

      const call = fetchMock.mock.calls.find(([url]) => url === QUOTE_URL)
      expect(call[1].headers.Authorization).toBe(`Bearer ${DUMMY_ACCESS_TOKEN}`)
    })
  })

  describe('spends from another account', () => {
    const SPEND = { fromToken: NEAR_USDT_ASSET, toToken: SOL_USDT_ASSET, fromTokenAmount: 1_000_000n, fromConfidentialBalance: true, toChain: 'solana', recipient: SOLANA.address }

    test.each([
      ['a Solana account', () => new WalletAccountSolana(SOLANA.address)],
      ['a Bitcoin account', () => new WalletAccountBtc(BTC_ADDRESS)],
      ['another EVM account', () => new WalletAccountEvm(EVM_1.address)],
      ['an ERC-4337 smart account at the owner address', () => new WalletAccountEvmErc4337(EVM.address)]
    ])('should refuse a spend from %s before any request', async (_, account) => {
      const protocol = withOwner(account())

      await expectRefused(protocol.swidge(SPEND), ConfidentialSwapError, { reason: 'CONFIDENTIAL_NOT_OWNER', message: NOT_OWNER_MESSAGE })
      await expectRefused(protocol.quoteSwidge(SPEND), ConfidentialSwapError, { reason: 'CONFIDENTIAL_NOT_OWNER', message: NOT_OWNER_MESSAGE })
    })

    test('should refuse a private send from another account before any request', async () => {
      const protocol = withOwner(new WalletAccountSolana(SOLANA.address))

      const promise = protocol.swidge({ fromToken: NEAR_USDT_ASSET, toToken: NEAR_USDT_ASSET, fromTokenAmount: 1_000_000n, fromConfidentialBalance: true, toConfidentialBalance: true, recipient: TRON.accountId })

      await expectRefused(promise, ConfidentialSwapError, { reason: 'CONFIDENTIAL_NOT_OWNER', message: NOT_OWNER_MESSAGE })
    })

    test('should name the owner without a blockchain if the reference has none', async () => {
      const { blockchain, ...owner } = EVM_OWNER
      const protocol = withOwner(new WalletAccountSolana(SOLANA.address), owner)

      await expectRefused(protocol.swidge(SPEND), ConfidentialSwapError, {
        reason: 'CONFIDENTIAL_NOT_OWNER',
        message: `This private balance is owned by EVM account 0 (${EVM.accountId}): use the protocol of that account to sign in, spend, swap, withdraw or send privately. Nothing was sent.`
      })
      expect(blockchain).toBe('ethereum')
    })

    test('should refuse a sign-in from another account before signing', async () => {
      const protocol = withOwner(new WalletAccountSolana(SOLANA.address))

      await expectRefused(protocol.authenticateConfidentialBalance(), ConfidentialSwapError, { reason: 'CONFIDENTIAL_NOT_OWNER', message: NOT_OWNER_MESSAGE })
    })

    test("should refuse a balance read of another account with 'cacheSession' false: it cannot sign", async () => {
      const protocol = withOwner(new WalletAccountSolana(SOLANA.address), EVM_OWNER, { cacheSession: false })

      await expectRefused(protocol.getConfidentialBalances(), ConfidentialSwapError, { reason: 'CONFIDENTIAL_NOT_OWNER', message: NOT_OWNER_MESSAGE })
    })

    test('should let the owner account spend with the owner setting', async () => {
      routeFetch(fetchMock)
      const owner = new WalletAccountEvm(EVM.address)
      const protocol = withOwner(owner)

      const session = await protocol.authenticateConfidentialBalance()

      expect(session.accountId).toBe(EVM.accountId)
      const quote = await protocol.quoteSwidge({ ...SPEND, recipient: SOLANA.address })
      expect(postedBodies(fetchMock, '/v0/quote')[0]).toMatchObject({ depositType: 'CONFIDENTIAL_INTENTS', refundTo: EVM.accountId })
      expect(quote).toBeDefined()
    })
  })

  describe('balance reads from another account', () => {
    test("should read the owner's balance with the owner's session, signing nothing", async () => {
      routeFetch(fetchMock, { balances: balanceReads({ [NEAR_USDT_ASSET]: '5000000' }) })
      const owner = new WalletAccountEvm(EVM.address)
      await withOwner(owner).authenticateConfidentialBalance()
      fetchMock.mockClear()
      signMock.mockClear()

      const balances = await withOwner(new WalletAccountBtc(BTC_ADDRESS)).getConfidentialBalances()

      expect(balances).toEqual([{ token: NEAR_USDT_ASSET, amount: 5_000_000n }])
      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(fetchMock).toHaveBeenCalledWith(BALANCES_URL, fetchInit('GET', { bearer: DUMMY_ACCESS_TOKEN }))
      expect(signMock).not.toHaveBeenCalled()
    })

    test('should throw CONFIDENTIAL_SESSION_REQUIRED naming the owner account if the owner has no session', async () => {
      const protocol = withOwner(new WalletAccountSolana(SOLANA.address))

      await expectRefused(protocol.getConfidentialBalances(), ConfidentialSwapError, {
        reason: 'CONFIDENTIAL_SESSION_REQUIRED',
        message: "The owner of this private balance, EVM account 0 on 'ethereum' (0x724ade1293e8d4ea213920c2983b59b78bab8fad), has no NEAR Confidential Balance session for this base url and API key: call authenticateConfidentialBalance() on the protocol of that account first. Nothing was sent."
      })
    })

    test("should not use the owner's session from another base url", async () => {
      routeFetch(fetchMock)
      await withOwner(new WalletAccountEvm(EVM.address)).authenticateConfidentialBalance()
      fetchMock.mockClear()
      signMock.mockClear()

      const protocol = createProtocol(new WalletAccountSolana(SOLANA.address), { baseUrl: OTHER_PROXY_URL, confidentialBalance: { owner: EVM_OWNER } })

      await expectRefused(protocol.getConfidentialBalances(), ConfidentialSwapError, { reason: 'CONFIDENTIAL_SESSION_REQUIRED' })
    })

    test("should drop the owner's session once the owner account is disposed", async () => {
      routeFetch(fetchMock)
      const owner = new WalletAccountEvm(EVM.address)
      await withOwner(owner).authenticateConfidentialBalance()
      fetchMock.mockClear()
      signMock.mockClear()
      owner.disposed = true

      await expectRefused(withOwner(new WalletAccountSolana(SOLANA.address)).getConfidentialBalances(), ConfidentialSwapError, { reason: 'CONFIDENTIAL_SESSION_REQUIRED' })
    })

    test("should drop the owner's session when the owner clears it", async () => {
      routeFetch(fetchMock)
      const owner = new WalletAccountEvm(EVM.address)
      await withOwner(owner).authenticateConfidentialBalance()
      fetchMock.mockClear()
      signMock.mockClear()
      withOwner(owner).clearConfidentialSession()

      await expectRefused(withOwner(new WalletAccountSolana(SOLANA.address)).getConfidentialBalances(), ConfidentialSwapError, { reason: 'CONFIDENTIAL_SESSION_REQUIRED' })
    })

    test('should confirm a shield of another account in the owner balance (status unused)', async () => {
      const before = { [NEAR_USDT_ASSET]: '5000000' }
      const after = { [NEAR_USDT_ASSET]: '10000000' }
      routeFetch(fetchMock, { quote: (request) => quoteResponseFor(request), balances: balanceReads(after) })
      await withOwner(new WalletAccountEvm(EVM.address)).authenticateConfidentialBalance()
      const protocol = withOwner(new WalletAccountSolana(SOLANA.address))
      const deposit = await protocol.createShieldDeposit({ fromChain: 'solana', fromToken: SOL_USDT_ASSET, toToken: NEAR_USDT_ASSET, toChain: 'near', fromTokenAmount: 5_000_000n, refundAddress: SOLANA.address })

      const outcome = await protocol.waitForConfidentialSettlement(deposit, { before: [{ token: NEAR_USDT_ASSET, amount: BigInt(before[NEAR_USDT_ASSET]) }], intervalMs: 0, timeoutMs: 0 })

      expect(outcome.status).toBe('SETTLED')
    })
  })

  // 1Click shows the status of a shield or spend only with the owner's session (API-SPEC 11.16).
  // An instance bound to another account uses the owner's cached session under the rules of a
  // balance read (owner-id index, same scope, not with 'cacheSession' false), and never signs.
  describe('status from another account', () => {
    const STATUS_URL = (id) => `${DUMMY_PROXY_URL}/v0/status?depositAddress=${id}`
    const STATUS_404 = () => jsonResponse({ message: 'Deposit address not found' }, 404)

    /** A shield deposit of the Solana instance into the EVM owner's balance, with a status handler. */
    async function foreignShield (status, { signIn = true, settings = {}, config = {} } = {}) {
      routeFetch(fetchMock, { quote: (request) => quoteResponseFor(request), status })
      const owner = new WalletAccountEvm(EVM.address)
      if (signIn) await withOwner(owner).authenticateConfidentialBalance()
      const protocol = createProtocol(new WalletAccountSolana(SOLANA.address), { ...config, confidentialBalance: { owner: EVM_OWNER, ...settings } })
      const deposit = await protocol.createShieldDeposit({ fromChain: 'solana', fromToken: SOL_USDT_ASSET, toToken: NEAR_USDT_ASSET, toChain: 'near', fromTokenAmount: 5_000_000n, refundAddress: SOLANA.address })
      fetchMock.mockClear()
      signMock.mockClear()
      return { owner, protocol, deposit }
    }

    test("should send the owner's session with the status of a shield, signing nothing", async () => {
      const { protocol, deposit } = await foreignShield(() => statusResponse('SUCCESS'))

      await expect(protocol.getSwidgeStatus(deposit.id)).resolves.toMatchObject({ status: 'completed', rawStatus: 'SUCCESS' })

      expect(fetchMock).toHaveBeenCalledWith(STATUS_URL(deposit.id), fetchInit('GET', { bearer: DUMMY_ACCESS_TOKEN }))
      expect(signMock).not.toHaveBeenCalled()
    })

    test("should send the owner's session from an instance with no account, with confidential: true", async () => {
      const { deposit } = await foreignShield(() => statusResponse('SUCCESS'))

      await expect(withOwner(undefined).getSwidgeStatus(deposit.id, { confidential: true })).resolves.toMatchObject({ status: 'completed' })

      expect(fetchMock).toHaveBeenCalledWith(STATUS_URL(deposit.id), fetchInit('GET', { bearer: DUMMY_ACCESS_TOKEN }))
    })

    test('should send no session and name the owner account when the owner has none', async () => {
      const { protocol, deposit } = await foreignShield(STATUS_404, { signIn: false })

      const promise = protocol.getSwidgeStatus(deposit.id)

      await expect(promise).rejects.toBeInstanceOf(ConfidentialStatusUnavailableError)
      await expect(promise).rejects.toMatchObject({
        sessionSent: false,
        status: 404,
        message: `1Click shows the status of the NEAR Confidential Balance operation '${deposit.id}' only with its owner's session, and the owner of this private balance, EVM account 0 on 'ethereum' (${EVM.accountId}), has none for this 'baseUrl' and 'apiKey': call authenticateConfidentialBalance() on the protocol of that account and ask again, or confirm it with waitForConfidentialSettlement(), which reads the balance.`
      })
      expect(fetchMock).toHaveBeenCalledWith(STATUS_URL(deposit.id), fetchInit('GET'))
      expect(signMock).not.toHaveBeenCalled()
    })

    test("should not send the owner's session with 'cacheSession' false, like a balance read", async () => {
      const { protocol, deposit } = await foreignShield(STATUS_404, { settings: { cacheSession: false } })

      await expect(protocol.getSwidgeStatus(deposit.id)).rejects.toMatchObject({ sessionSent: false })

      expect(fetchMock).toHaveBeenCalledWith(STATUS_URL(deposit.id), fetchInit('GET'))
      expect(signMock).not.toHaveBeenCalled()
    })

    test("should not send the owner's session to another base url", async () => {
      const { deposit } = await foreignShield(STATUS_404)
      routeFetch(fetchMock, { status: STATUS_404 })
      const other = createProtocol(new WalletAccountSolana(SOLANA.address), { baseUrl: OTHER_PROXY_URL, confidentialBalance: { owner: EVM_OWNER } })

      await expect(other.getSwidgeStatus(deposit.id)).rejects.toMatchObject({ sessionSent: false })

      expect(fetchMock).toHaveBeenCalledWith(`${OTHER_PROXY_URL}/v0/status?depositAddress=${deposit.id}`, fetchInit('GET'))
    })

    test("should drop the owner's session on a 401", async () => {
      const { protocol, deposit } = await foreignShield(() => jsonResponse({ message: 'Invalid token' }, 401))

      await expect(protocol.getSwidgeStatus(deposit.id)).rejects.toMatchObject({ name: 'ConfidentialStatusUnavailableError', sessionSent: true, status: 401 })

      fetchMock.mockClear()
      await expectRefused(protocol.getConfidentialBalances(), ConfidentialSwapError, { reason: 'CONFIDENTIAL_SESSION_REQUIRED' })
    })
  })
})

/** An EVM paymaster account of no known package: refused, the module cannot tell what it signs with. */
class WalletAccountEvmPaymaster extends DummyAccount {
  getPaymasterTokenBalance () {}
}

describe('gasless and smart accounts: one owner rule on both paths', () => {
  describe('Solana gasless (its address is the key it signs with; the paymaster only pays the fee)', () => {
    test('should be chosen as the owner by resolveConfidentialOwner', async () => {
      const wdk = fakeWdk({ solana: WalletAccountSolanaGasless, bitcoin: WalletAccountBtc })

      const owner = await resolveConfidentialOwner(wdk, { blockchains: wdk.blockchains })

      expect(owner).toEqual({ accountId: SOLANA.accountId, family: 'solana', index: 0, blockchain: 'solana' })
    })

    test('should sign in as its own owner (per instance), checked like intents.near', async () => {
      routeFetch(fetchMock)

      const session = await createProtocol(new WalletAccountSolanaGasless(SOLANA.address)).authenticateConfidentialBalance()

      expect(session.accountId).toBe(SOLANA.accountId)
      expect(postedBodies(fetchMock, '/v0/auth/authenticate')[0].signedData.standard).toBe('raw_ed25519')
    })

    test("should sign in as the configured owner of 'confidentialBalance.owner'", async () => {
      routeFetch(fetchMock)
      const owner = { accountId: SOLANA.accountId, family: 'solana', index: 0, blockchain: 'solana' }

      const session = await withOwner(new WalletAccountSolanaGasless(SOLANA.address), owner).authenticateConfidentialBalance()

      expect(session.accountId).toBe(SOLANA.accountId)
    })
  })

  describe('EVM 7702 gasless (its address is the EOA and it signs with the EOA)', () => {
    test('should be chosen as the owner by resolveConfidentialOwner', async () => {
      const wdk = fakeWdk({ ethereum: WalletAccountEvm7702Gasless, solana: WalletAccountSolana })

      await expect(resolveConfidentialOwner(wdk, { blockchains: wdk.blockchains })).resolves.toEqual(EVM_OWNER)
    })

    test('should sign in per instance and as the configured owner, checked like intents.near', async () => {
      routeFetch(fetchMock)

      await expect(createProtocol(new WalletAccountEvm7702Gasless(EVM.address)).authenticateConfidentialBalance()).resolves.toMatchObject({ accountId: EVM.accountId })
      await expect(withOwner(new WalletAccountEvm7702Gasless(EVM.address)).authenticateConfidentialBalance()).resolves.toMatchObject({ accountId: EVM.accountId })
    })
  })

  describe.each([
    ['an ERC-4337 smart account', () => new WalletAccountEvmErc4337(SMART_ADDRESS), SMART_ACCOUNT_REFUSAL, PLAIN_EVM_ADVICE],
    ['a Tron gas-free account', () => new WalletAccountTronGasfree(TRON.address), GASFREE_REFUSAL, PLAIN_TRON_ADVICE],
    ['an unknown gasless account', () => new WalletAccountEvmPaymaster(EVM.address), 'a gasless account of an unknown wallet package: the module cannot tell whether its address is the key it signs with', PLAIN_EVM_ADVICE]
  ])('%s (refused as owner on both paths)', (_, account, refusal, advice) => {
    const [name, why] = refusal.split(': ')

    test.each(['getConfidentialAccountId', 'authenticateConfidentialBalance'])('should refuse %s per instance, naming the plain wallet', async (method) => {
      await expectRefused(createProtocol(account())[method](), UnsupportedOperationError, {
        message: `Method '${method} (${name} cannot own a NEAR Confidential Balance: ${why}. ${advice})' is not supported.`
      })
    })

    test('should refuse a balance read per instance, naming the plain wallet', async () => {
      await expectRefused(createProtocol(account()).getConfidentialBalances(), ConfidentialSwapError, {
        reason: 'CONFIDENTIAL_OWNER_UNSUPPORTED',
        message: `This account is ${refusal}, so it cannot own a NEAR Confidential Balance. ${advice} Nothing was sent.`
      })
    })

    test('should never count as the configured owner, even at the owner id', async () => {
      const ownerAccount = account()
      const owner = { accountId: (await createProtocol(new WalletAccountEvm(EVM.address)).getConfidentialAccountId()), family: 'evm', index: 0 }
      signMock.mockClear()

      await expectRefused(withOwner(ownerAccount, owner).authenticateConfidentialBalance(), ConfidentialSwapError, { reason: 'CONFIDENTIAL_NOT_OWNER' })
    })
  })

  test('should refuse an unknown gasless account as owner in resolveConfidentialOwner', async () => {
    const wdk = fakeWdk({ ethereum: WalletAccountEvmPaymaster })

    const promise = resolveConfidentialOwner(wdk, { blockchains: wdk.blockchains })

    await expect(promise).rejects.toMatchObject({
      reason: 'CONFIDENTIAL_OWNER_UNSUPPORTED',
      message: `EVM account 0 on 'ethereum' is a gasless account of an unknown wallet package: the module cannot tell whether its address is the key it signs with, ${NOT_MOVED} ${PLAIN_EVM_ADVICE} Set 'owner' to the account of that wallet.`
    })
  })
})

let solanaDepositCounter = 0

/** A live quote answer for a shield request: the router's default with a fresh Solana deposit address. */
function quoteResponseFor (request) {
  solanaDepositCounter += 1
  const depositAddress = base58.encode(new Uint8Array(32).fill(solanaDepositCounter))
  return quoteResponse(request, { depositAddress: request.dry ? undefined : depositAddress })
}
