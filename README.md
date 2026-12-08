# NEAR Intents for WDK

A [WDK](https://docs.wallet.tether.io) swidge module for NEAR Intents. It swaps and bridges between the assets of the NEAR Intents 1Click API, across chains, from a WDK wallet account.

How a swap works: the module asks 1Click for a quote. 1Click returns a signed quote with a one-time deposit address. The module checks the quote on the device, sends the quoted amount from your account to the deposit address, and reports the deposit to 1Click. Solvers deliver the output to the recipient. You follow the swap with its status.

Package: `@defuse-protocol/wdk-protocol-swidge-near-intents`. Default export: `NearIntentsSwidgeProtocol`, a `SwidgeProtocol` from `@tetherto/wdk-wallet`.

## Install

```bash
npm install @defuse-protocol/wdk-protocol-swidge-near-intents
```

Node.js and Bare are supported. In a Bare app, Bare picks the package's `bare` entry, which loads `bare-wdk-runtime/global` first. Import this package before any module that needs `TextEncoder` when it loads, for example `@noble/*`. Otherwise that module fails under Bare.

## Quick start

Register the module with WDK and get it from an account. No API key is needed.

<!-- example: examples/setup.js -->
```js
import WDK from '@tetherto/wdk'
import WalletManagerEvm from '@tetherto/wdk-wallet-evm'
import NearIntentsSwidgeProtocol from '@defuse-protocol/wdk-protocol-swidge-near-intents'

export async function createNearIntents (seedPhrase) {
  const wdk = new WDK(seedPhrase)
    .registerWallet('base', WalletManagerEvm, { provider: 'https://mainnet.base.org' })
    .registerProtocol('base', 'near-intents', NearIntentsSwidgeProtocol, {
      appName: process.env.APP_NAME // optional, see "Attribution and app fees"
    })

  const account = await wdk.getAccount('base', 0)
  return account.getSwidgeProtocol('near-intents')
}
```

You can also build it directly: `new NearIntentsSwidgeProtocol(account, config)`.

Swap 5 USDC on Base to USDC on Arbitrum. The recipient and the refund address default to the account's address.

<!-- example: examples/first-swap.js -->
```js
const BASE_USDC = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913'
const ARB_USDC = '0xaf88d065e77c8cc2239327c5edb3a432268e5831'

export async function firstSwap (nearIntents) {
  const options = {
    fromToken: BASE_USDC,
    toToken: ARB_USDC,
    toChain: 'arbitrum',
    fromTokenAmount: 5_000_000n // 5 USDC, in base units (6 decimals)
  }

  const quote = await nearIntents.quoteSwidge(options)
  console.log('Minimum received:', quote.toTokenAmountMin, 'Fees:', quote.fees)

  const result = await nearIntents.swidge(options)
  console.log('Deposit tx:', result.hash, 'Swap id:', result.id)

  const status = await nearIntents.waitForCompletion(result.id)
  console.log('Status:', status.status)
  return status
}
```

`quoteSwidge` uses a dry quote: no deposit address is created and nothing is sent. `swidge` requests a new live quote and sends. It resolves when the deposit is broadcast, not when the swap is done.

All amounts are bigints in base units. Get a token's decimals from `getSupportedTokens()`.

## Configuration

Every option is optional.

| Option | Default | What it does |
|---|---|---|
| `apiKey` | none | Partner API key, sent as `X-API-Key`. See "Get a partner API key". |
| `baseUrl` | `https://1click.chaindefuser.com` | 1Click API url, for example your proxy. |
| `fetch` | global `fetch` | Custom fetch for every 1Click request. |
| `quoteProvider` | none | `async (request) => response`. Your backend fetches quotes. Status, tokens and deposit reports still go to `baseUrl`. |
| `appName` | none | Sets the referral to `<appname>-tether-wdk`. |
| `appFees` | none | `[{ recipient, fee }]`, fee in bps of the input, 500 bps total at most. |
| `confidential` | see "Confidentiality" | `true` for confidential (`basic`) swaps, `false` for public. |
| `swapType` | `'EXACT_INPUT'` | `'FLEX_INPUT'` makes every exact-in swap flexible. |
| `fromChain` | from the account | Source chain: WDK name (`'arbitrum'`), 1Click id (`'arb'`) or EVM chain id (`42161`). |
| `defaultSlippage` | `0.01` | Slippage as a decimal (0.01 = 1%). |
| `deadlineMs` | 30 min, 2 h for BTC | How long the deposit address accepts deposits. |
| `quoteWaitingTimeMs` | API default | How long 1Click waits for solver quotes. |
| `maxQuoteAgeMs` | `120000` | Max. age of a quote when its deposit is sent. |
| `maxAmountFeeMultiplier` | `1.5` | Gas reserve of max sends, as a multiple of the fee estimate (1 to 100). |
| `maxNetworkFeeBps`, `maxProtocolFeeBps` | no cap | Fee caps in bps of the input. Can also be passed per `swidge` call. |
| `quoteSigningPublicKey` | 1Click SDK key | Key that signs 1Click quotes. Set it if 1Click rotates the key. |
| `timeoutMs` | `15000` | Timeout of each request. Quotes add `quoteWaitingTimeMs`. |
| `retries`, `retryDelayMs` | `2`, `300` | Retries with backoff for GET requests. Quotes and deposit reports are never retried. |
| `tokenCacheTtlMs` | 10 min | How long the 1Click token list is cached. |

Options of `quoteSwidge` and `swidge`: `fromToken`, `toToken`, `toChain` (default: the source chain), `fromTokenAmount` (exact-in) or `toTokenAmount` (exact-out), `recipient`, `refundAddress`, `slippage`, `minAmountOut`. NEAR Intents adds `fromChain`, `swapType`, `confidential` and `useMaxAmount`. A token is `'native'`, a contract address, or a 1Click asset id. The second argument of `swidge` takes only the fee caps.

Without an account, `quoteSwidge` needs `fromChain`, `recipient` and `refundAddress`. A read-only account can quote and compute max amounts. `swidge` needs an account that can send.

### Get a partner API key

1. Open [partners.near-intents.org](https://partners.near-intents.org) and go to API Keys.
2. Enter a Key Label. Choose Key Type "Distribution Channel" (1Click API). Click Request API Key.
3. The request shows under "Your API Key Requests". Wait until it is Approved.
4. Copy the issued key with its copy button. The list shows its status and expiry (about 1 year). You can delete it there.

App fees are not set in the portal. Pass them per request with `appFees`. Keep the key out of your code and screenshots. The examples read it from `NEAR_INTENTS_API_KEY`.

### Choose an auth mode

| Your app | Mode | Where the key lives |
|---|---|---|
| Prototype, or no key yet | keyless | nowhere. 1Click adds 0.25%. Swaps are public. |
| You accept that the key can be extracted | `apiKey` | in the app |
| Mobile or web app with a server | `baseUrl` proxy | on your proxy |
| Server that should control quotes | `quoteProvider` | on your backend. The device still verifies and sends. |
| Server-side wallet | `apiKey` | on the server |

<!-- example: examples/auth-modes.js -->
```js
import NearIntentsSwidgeProtocol from '@defuse-protocol/wdk-protocol-swidge-near-intents'

// No key. 1Click adds 0.25% to its fee. Swaps are public.
export function keyless (account) {
  return new NearIntentsSwidgeProtocol(account)
}

// Partner key in the app. Anyone who has the app can extract it.
export function localKey (account) {
  return new NearIntentsSwidgeProtocol(account, {
    apiKey: process.env.NEAR_INTENTS_API_KEY
  })
}

// Your proxy forwards requests to https://1click.chaindefuser.com and adds the X-API-Key header.
export function proxy (account) {
  return new NearIntentsSwidgeProtocol(account, {
    baseUrl: 'https://near-intents-proxy.example.com'
  })
}

// Your backend requests quotes with the key. Status, tokens and deposit reports go to 1Click directly.
export function backendQuotes (account) {
  return new NearIntentsSwidgeProtocol(account, {
    quoteProvider: async (request) => {
      const response = await fetch('https://api.example.com/near-intents/quote', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(request)
      })
      const body = await response.json()
      if (!response.ok) {
        throw Object.assign(new Error(body.message ?? `HTTP ${response.status}`), { status: response.status })
      }
      return body // the 1Click response, unchanged
    }
  })
}

// On your backend: forward the request to 1Click with your key. Return the response unchanged.
export async function quoteHandler (request) {
  const response = await fetch('https://1click.chaindefuser.com/v0/quote', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-API-Key': process.env.NEAR_INTENTS_API_KEY },
    body: JSON.stringify(request)
  })
  return { status: response.status, body: await response.json() }
}
```

Rules for a `quoteProvider`:

- Send the request body to 1Click as it is. The module has set the referral and the other fields.
- Return the 1Click response unchanged, including `signature` and `timestamp`. Any change breaks the signature check.
- On an error, throw an error with the HTTP `status` and the 1Click `message`. The module maps a confidentiality 401 to `ConfidentialSwapError`. Other thrown errors become `ProviderError` with reason `QUOTE_PROVIDER_ERROR`.
- A backend can check quotes too: `verifyQuoteSignature(response)` is exported.

The key is kept in a private field. It is not in the protocol's config, in errors, in logs or in `JSON.stringify` output. If a response echoes it, the module replaces it with `[redacted]`.

### Confidentiality

1Click can handle a swap as `basic` (confidential) or `public`.

- Default: `basic` when any authenticated path is configured: `apiKey`, `baseUrl`, `quoteProvider` or `fetch`. `public` in pure keyless mode, because 1Click answers keyless confidential quotes with HTTP 401.
- A custom `fetch` or `baseUrl` counts as authenticated even if it adds no key. Such a setup gets the 401. Add a key, or set `confidential: false`.
- Override with `confidential` in the config or per call. The per-call value wins.
- If 1Click refuses a confidential quote, the module throws `ConfidentialSwapError`. It never retries as public on its own. Nothing is sent.
- Quotes and results have `confidential` (boolean) and `confidentiality` (`'basic'` or `'public'`).
- Confidential swaps use the chain-to-chain path only. Confidential Intents balances are not supported.

What it does not hide: confidentiality covers the settlement inside NEAR Intents. The deposit from your account to the deposit address and the payout to the recipient are normal public transactions on their chains. They can often be linked by amount and timing. Do not present a confidential swap as anonymous or unlinkable.

<!-- example: examples/confidential.js -->
```js
import { ConfidentialSwapError } from '@defuse-protocol/wdk-protocol-swidge-near-intents'

export async function quoteWithPrivacyLabel (nearIntents, options) {
  try {
    const quote = await nearIntents.quoteSwidge(options)
    console.log(quote.confidential ? 'Confidential swap' : 'Public swap')
    return quote
  } catch (error) {
    if (error instanceof ConfidentialSwapError) {
      // 1Click refused the confidential quote (no partner key reached it). Nothing was sent.
      // Ask the user before you retry publicly.
      console.log('Confidential swaps are not available:', error.message)
    }
    throw error
  }
}

export async function quotePublicly (nearIntents, options) {
  return nearIntents.quoteSwidge({ ...options, confidential: false })
}
```

### Attribution and app fees

Every quote carries the 1Click referral `tether-wdk`. With `appName` it is `<appname>-tether-wdk`. The name is lowercased, other characters become `-`, and it is cut to 46 characters. A name with no letters or digits throws `ValueError`. `'your-app-name'` counts as unset. The module checks the referral on every returned quote, in every auth mode.

<!-- example: examples/app-fees.js -->
```js
import NearIntentsSwidgeProtocol from '@defuse-protocol/wdk-protocol-swidge-near-intents'

export function withAppFee (account) {
  return new NearIntentsSwidgeProtocol(account, {
    apiKey: process.env.NEAR_INTENTS_API_KEY,
    appName: process.env.APP_NAME, // referral '<appname>-tether-wdk'
    appFees: [{ recipient: 'your-fee-account.near', fee: 30 }] // 30 bps (0.30%) of the input
  })
}
```

App fees must be whole bps with a non-empty recipient. The total must be 500 bps or less.

## Supported chains and operations

### Chains

- Destinations: every chain in the live 1Click token list.
- Sources: the chains Tether ships a WDK wallet for and 1Click lists: EVM chains (Ethereum, Base, Arbitrum, Optimism, Polygon, BNB Chain, Avalanche and others the module knows), Bitcoin, Solana, TON, Tron and Aptos.
- `getSupportedChains()` reads the live list. Each chain has `sourceSupported`. An EVM chain the module does not know yet is a destination only.
- Not supported as source: Spark (not in the 1Click list), XRP and Stellar (no WDK wallet). XRP and Stellar work as destinations with plain addresses.
- The source chain comes from the account: the wallet class for Bitcoin, Solana, TON, Tron and Aptos, the provider's chain id for EVM. Set `fromChain` if it cannot be detected.

### Methods

| Method | What it does |
|---|---|
| `quoteSwidge(options)` | Dry quote: amounts, fees, expiry, duration. Verified like a live quote. |
| `swidge(options, caps?)` | Live quote, checks, deposit, deposit report. |
| `getSwidgeStatus(id)` | Current status of a swap. |
| `waitForCompletion(id, options?)` | Polls until the swap is final or needs action. |
| `getMaxSwidgeAmount({ fromToken })` | Largest amount the account can swap. |
| `reportDepositTransaction(id, txHash)` | Reports a deposit hash to 1Click later. |
| `getSupportedChains()`, `getSupportedTokens(options?)` | Live chains and tokens. |
| `swap`, `bridge`, `quoteSwap`, `quoteBridge` | From the WDK base class. |

The swap id (`result.id`) is the deposit address. If 1Click ever returns a deposit memo, the id is `<address>#<memo>`.

Also exported: the error classes below, `verifyQuoteSignature(response, publicKey?)`, `DEFAULT_QUOTE_SIGNING_PUBLIC_KEY` and `isValidAddress(chain, address)`.

### Swap types

- Exact-in: set `fromTokenAmount`. 1Click quotes the output.
- Exact-out: set `toTokenAmount`. 1Click quotes the input. The module sends exactly the quoted input.
- FLEX_INPUT: set `swapType: 'FLEX_INPUT'` with `fromTokenAmount`. Slippage applies to both sides. 1Click swaps any total deposit from `minAmountIn` up and refunds a smaller one after the deadline. The module still sends the full amount.
- `ANY_INPUT` is not supported.

<!-- example: examples/flex-input.js -->
```js
const BASE_USDC = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913'
const ARB_USDC = '0xaf88d065e77c8cc2239327c5edb3a432268e5831'

export async function flexSwap (nearIntents) {
  const options = {
    fromToken: BASE_USDC,
    toToken: ARB_USDC,
    toChain: 'arbitrum',
    fromTokenAmount: 100_000_000n, // 100 USDC
    swapType: 'FLEX_INPUT',
    slippage: 0.01
  }

  const quote = await nearIntents.quoteSwidge(options)
  console.log('Any total deposit from', quote.minAmountIn, 'is swapped')

  return nearIntents.swidge(options) // sends exactly quote.fromTokenAmount
}
```

### Max send

`getMaxSwidgeAmount` returns the full token balance for a token. For the native token it returns the balance minus 1.5 times the fee estimate. `useMaxAmount: true` uses that amount. If the balance or gas changed before sending, `swidge` computes the max again and requotes once. The result then has `requoted: true` and `initialFromTokenAmount`. A second shortfall throws.

<!-- example: examples/max-send.js -->
```js
const ARB_USDC = '0xaf88d065e77c8cc2239327c5edb3a432268e5831'

export async function swapAllEth (nearIntents) {
  const max = await nearIntents.getMaxSwidgeAmount({ fromToken: 'native' })
  console.log('Spendable ETH after the gas reserve:', max)

  const result = await nearIntents.swidge({
    fromToken: 'native',
    toToken: ARB_USDC,
    toChain: 'arbitrum',
    useMaxAmount: true
  })

  if (result.requoted) {
    console.log('Balance or gas changed. Requoted from', result.initialFromTokenAmount, 'to', result.fromTokenAmount)
  }
  return result
}
```

### Pay in USDT

To pay an exact USDT amount, use an exact-out swap with the merchant as recipient.

<!-- example: examples/pay-in-usdt.js -->
```js
const BASE_USDC = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913'
const ARB_USDT0 = '0xfd086bc7cd5c481dcc9c85ebe478a1c0b69fcbb9'

export async function payInUsdt (nearIntents, { merchant, price }) {
  const options = {
    fromToken: BASE_USDC,
    toToken: ARB_USDT0,
    toChain: 'arbitrum',
    recipient: merchant,
    toTokenAmount: price // the merchant receives at least this much USDT0
  }

  const quote = await nearIntents.quoteSwidge(options)
  console.log('The user pays', quote.fromTokenAmount, 'USDC (base units)')

  return nearIntents.swidge(options)
}
```

### Status

| 1Click status | `status` |
|---|---|
| `PENDING_DEPOSIT` | `pending`, or `expired` after the deadline |
| `KNOWN_DEPOSIT_TX`, `PROCESSING` | `pending` |
| `INCOMPLETE_DEPOSIT` | `action-required` |
| `SUCCESS` | `completed` |
| `REFUNDED` | `refunded` |
| `FAILED` | `failed` |
| anything else | `pending` |

The status also has `rawStatus`, `transactions` (source and destination hashes), `depositedAmount`, `refundedAmount`, `refundReason`, `swapType`, `minAmountIn` and `correlationId` when 1Click reports them.

`action-required` means the deposit address got less than needed. `actionRequired` has `requiredAmount`, `depositedAmount`, `shortfall`, `deadline` (unix seconds) and `depositAddress`. Send the shortfall to the same address before the deadline, or 1Click refunds the deposit. The module does not top up on its own.

Right after a deposit, 1Click may not know the address yet. `getSwidgeStatus` then throws `NoSuchElementError`. `waitForCompletion` treats that as pending for `notFoundGraceMs` (2 min). It also polls through timeouts, 429 and 5xx. Options: `intervalMs` (5 s), `timeoutMs` (1 h), `signal`, `notFoundGraceMs`, `returnOnActionRequired` (true), `onStatus`.

<!-- example: examples/status.js -->
```js
export async function track (nearIntents, id) {
  const status = await nearIntents.waitForCompletion(id, {
    onStatus: (update) => console.log('Status:', update.status)
  })

  if (status.status === 'action-required') {
    const { shortfall, depositAddress, deadline } = status.actionRequired
    const until = new Date(deadline * 1000).toISOString()
    console.log(`Send ${shortfall} more to ${depositAddress} before ${until}, or the deposit is refunded.`)
  }

  return status
}
```

### Gasless and smart accounts

The module detects these accounts by their methods, also through policy wrappers:

| Account | Network fee | Limits |
|---|---|---|
| `@tetherto/wdk-wallet-evm-erc-4337` | paymaster token, sponsor, or ETH (`useNativeCoins`) | `hash` is a UserOperation hash |
| `@tetherto/wdk-wallet-solana-gasless` | paymaster token | none |
| `@tetherto/wdk-wallet-ton-gasless` | paymaster jetton | jettons only, no native TON |
| `@tetherto/wdk-wallet-tron-gasfree` | the sent token | TRC-20 only, no native TRX; `hash` is a relay transfer id |

- Quotes and results have `networkFeeMode`: `'native'`, `'token'` or `'sponsored'`. The network fee item names the token that pays it.
- Balance checks and max amounts count a fee paid in a token. No native gas is needed in token or sponsored mode.
- A native TON send from a TON gasless account, or a native TRX send from a Tron gas-free account, throws `ValueError` before any quote.
- ERC-4337 and Tron gas-free wallets return an operation id, not the on-chain hash. The module does not report it to 1Click. The result has `hashType` (`'user-operation'` or `'gasfree-transfer'`), `depositSubmitted: false`, `depositSubmitError.reason: 'NOT_A_CHAIN_TX_HASH'`, and empty `transactions`. 1Click still finds the deposit at the address. Report the on-chain hash later if you have it:

<!-- example: examples/gasless.js -->
```js
// ERC-4337 and Tron gas-free wallets return an operation id, not the on-chain hash.
// When your app has the on-chain hash, report it. This is optional: 1Click also
// detects the deposit at the deposit address.
export async function reportOnChainHash (nearIntents, result, onChainHash) {
  if (result.hashType === 'transaction') return // swidge already reported it
  await nearIntents.reportDepositTransaction(result.id, onChainHash)
}
```

Paymasters and relays are set up in the wallet, not in this module.

### Checks before every deposit

Nothing is sent if a check fails.

- Signature: every quote, dry or live, from 1Click or a `quoteProvider`, must carry a valid 1Click ed25519 signature. This check cannot be turned off.
- Echo: the quote must repeat what was asked: assets, recipient, refund address, swap type, referral, confidentiality, deposit and recipient types, amount, slippage and app fees.
- Amounts: exact-in and FLEX_INPUT need `amountIn` equal to the requested amount. Exact-out needs `amountOut` at least the requested amount. `minAmountOut` must not exceed `amountOut`.
- Addresses: recipient, refund address and deposit address must be valid on their chains. Raw asset ids must be well formed.
- Amount sent: always the quote's `amountIn`, asserted just before signing.
- Balance: the account must hold the amount plus the network fee.
- Age: a quote past its deadline, or older than `maxQuoteAgeMs`, throws `QuoteExpiredError`.
- One send per quote: a second deposit to the same deposit address in the same process throws `QuoteAlreadyUsedError`.
- Memo: TON quotes come without a memo today. If a quote has one, a native TON send carries it as the text comment. Anywhere else the module throws `ValueError`.

## Fees and caps

| | Fee |
|---|---|
| Keyless | 1Click fee plus 0.25% |
| Partner key | about 20 bps. 1 bp on stablecoin and same-asset routes. |
| App fees | your `appFees`, on top. 500 bps total at most. |

The 1Click service fee is part of the quoted rate. It is not a separate item. `fees` on a quote or result lists:

- `network`: gas of the deposit, estimated by the wallet to the real deposit address. After sending it is replaced by the fee the wallet reports. Not included in the amounts. On Tron and TON the first transfer to a new deposit address can cost more than the estimate (account activation, jetton wallet deployment).
- `protocol`: the 1Click withdrawal fee, already deducted from the output.
- `affiliate`: each app fee, taken from the input.

If a deposit is refunded, 1Click may charge a refund fee. See `quoteResponse.quote.refundFee` on the result.

There is no fee cap by default. `maxNetworkFeeBps` and `maxProtocolFeeBps` (config or per `swidge` call) throw `MaximumFeeExceededError` above the cap. Fees in another token are priced with 1Click USD prices. If a price is missing, the cap fails closed. `maxProtocolFeeBps` covers the withdrawal fee only. Use `minAmountOut` to bound the output.

## Errors

| Error | When | What to do |
|---|---|---|
| `ValueError` | Invalid options, address, token id or config | Fix the input |
| `OneClickRequestError` (a `ValueError`) | 1Click rejected the request: pair, amount too low, recipient | Show the message. It has `status`, `apiMessage`, `correlationId`. |
| `InvalidTokenError` | Token not listed by 1Click on that chain | Use `getSupportedTokens()` |
| `AccountRequiredError` | `swidge` without an account that can send | Use a full account |
| `ReadOnlyAccountRequiredError` | Quote without account and without `refundAddress` | Pass `refundAddress` |
| `SwidgeError` | `INSUFFICIENT_BALANCE`, `INSUFFICIENT_TOKEN_BALANCE`, `COULD_NOT_MET_THRESHOLD` | Lower the amount or `minAmountOut` |
| `MaximumFeeExceededError` | Fee above a cap | Retry later or raise the cap |
| `QuoteVerificationError` | Bad signature, mismatch, bad deposit address | Do not retry blindly. Report the `correlationId`. |
| `QuoteExpiredError` | `QUOTE_EXPIRED` or `QUOTE_STALE` | Get a new quote |
| `QuoteAlreadyUsedError` | Second send to one deposit address | Get a new quote |
| `ConfidentialSwapError` | 1Click refused a confidential quote | Add a key, or ask the user and use `confidential: false` |
| `OneClickApiError` (a `ProviderError`) | Network error, timeout, 401, 403, 429, 5xx, bad response | Retry later. It has `reason`, `status`, `correlationId`, and a body cut to 500 characters. |
| `ProviderError` `QUOTE_PROVIDER_ERROR` | Your `quoteProvider` threw | Check your backend |
| `NoSuchElementError` | `getSwidgeStatus`: 1Click does not know the id | Wait, or use `waitForCompletion` |
| `TimeoutError` | `waitForCompletion` timed out | Check the status later |
| `PolicyViolationError`, `DisposalError` | From the wallet | Passed through unchanged |

`swap()` and `bridge()` from the base class turn `SwidgeError` into `SwapError` or `BridgeError`.

A failed deposit report does not throw. The result has `depositSubmitted: false` and `depositSubmitError`. The hash and the deposit address are still on the result, and 1Click also detects deposits on its own.

<!-- example: examples/errors.js -->
```js
import {
  MaximumFeeExceededError,
  ProviderError,
  SwidgeError,
  SwidgeErrorReason,
  ValueError
} from '@tetherto/wdk-wallet/protocols'
import {
  ConfidentialSwapError,
  QuoteExpiredError,
  QuoteVerificationError
} from '@defuse-protocol/wdk-protocol-swidge-near-intents'

export function explain (error) {
  if (error instanceof QuoteExpiredError) return 'The quote expired. Get a new quote.'
  if (error instanceof QuoteVerificationError) return 'The quote failed the safety checks. Nothing was sent.'
  if (error instanceof ConfidentialSwapError) return 'Confidential swaps need a partner key. Nothing was sent.'
  if (error instanceof MaximumFeeExceededError) return 'Fees are above your limit. Nothing was sent.'
  if (error instanceof SwidgeError && error.reason === SwidgeErrorReason.INSUFFICIENT_TOKEN_BALANCE) return 'Not enough tokens.'
  if (error instanceof SwidgeError && error.reason === SwidgeErrorReason.INSUFFICIENT_BALANCE) return 'Not enough funds for the amount and the network fee.'
  if (error instanceof SwidgeError && error.reason === SwidgeErrorReason.COULD_NOT_MET_THRESHOLD) return 'The quote is below your minimum output.'
  if (error instanceof ValueError) return `Check the swap details: ${error.message}`
  if (error instanceof ProviderError) return `NEAR Intents did not answer. Try again later (id: ${error.correlationId ?? 'none'}).`
  throw error // for example PolicyViolationError or DisposalError from the wallet
}
```

## Known limits

- Not yet checked against the live API. These run in the mainnet test before release:
  - That a keyed `basic` quote echoes `confidentiality: 'basic'`. If 1Click echoes something else, every confidential quote fails with `QuoteVerificationError`.
  - Whether 1Click accepts FLEX_INPUT with confidentiality `basic`. If it refuses, the module throws `ConfidentialSwapError` with reason `CONFIDENTIAL_FLEX_INPUT_UNSUPPORTED`. It detects this from the error text, which is not confirmed yet. Use `confidential: false` for FLEX_INPUT if you see an unexpected error.
  - That FLEX_INPUT quotes return `amountIn` equal to the requested amount. The module refuses them otherwise.
  - That 1Click accepts `reportDepositTransaction` for ERC-4337 and Tron gas-free deposits.
  - How 1Click lists the refund transaction in the status. The module labels transactions by chain side only: `source` or `destination`.
- Fee-on-transfer tokens: the 1Click token list does not mark them, so the module cannot detect them. Such a token delivers less than `amountIn`. For exact-in and exact-out that is an incomplete deposit, then a refund. Do not use them as the source token.
- Tron and TON: the network fee estimate may miss the extra cost of the first transfer to a new deposit address.
- The one-send-per-quote check is in memory. It does not survive an app restart and is not shared between processes.
- Quote age counts from receipt and from the signed `timestamp`. A device clock more than about 2 minutes ahead causes `QUOTE_STALE`. Raise `maxQuoteAgeMs` if needed.
- A token max send keeps no gas: the native balance must cover the gas.
- The TON gasless wallet throws a plain `Error` when its own `transferMaxFee` is exceeded. It passes through unchanged.
- Address checks: EVM addresses are not checked for the EIP-55 checksum. Bitcoin is mainnet only. Aptos needs the long form (`0x` and 64 hex characters). Other destination chains get a basic format check, and 1Click checks the rest.
- Not supported: limit orders, reusable deposit addresses, Confidential Intents balances, `ANY_INPUT`, NEAR Intents accounts as recipient or refund address.

## Supported WDK versions

- `@tetherto/wdk-wallet` `1.0.0-beta.28`, pinned exactly. Keep one installed copy (`npm ls @tetherto/wdk-wallet`), or WDK will not recognise the protocol.
- Tested with `@tetherto/wdk` `1.0.0-beta.24`, Node.js 22 and Bare 1.40.0.
- Gasless detection was written against `@tetherto/wdk-wallet-evm-erc-4337` `1.0.0-beta.28`, `@tetherto/wdk-wallet-solana-gasless` `1.0.0-beta.10`, `@tetherto/wdk-wallet-ton-gasless` `1.0.0-beta.19` and `@tetherto/wdk-wallet-tron-gasfree` `1.0.0-beta.16`. The TON memo comment was checked against `@tetherto/wdk-wallet-ton` `1.0.0-beta.21`.

## Support

Support contact: **TBD (placeholder, to be set before the first release)**.

Security reports: see `SECURITY.md`.

## License

Apache-2.0. Copyright 2026 Defuse. See `LICENSE` and `NOTICE`.
