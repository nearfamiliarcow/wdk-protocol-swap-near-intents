# NEAR Intents for WDK

A [WDK](https://docs.wallet.tether.io) swidge module for NEAR Intents. It swaps and bridges tokens across chains through the NEAR Intents [1Click API](https://docs.near-intents.org/integration/distribution-channels/1click-api/about-1click-api), from a WDK wallet account.

How a swap works: the module asks 1Click for a quote. 1Click returns a signed quote with a one-time deposit address. The module checks the quote on the device, sends the quoted amount from your account to the deposit address, and reports the deposit to 1Click. Solvers deliver the output to the recipient. You follow the swap with its status.

Package: `@defuse-protocol/wdk-protocol-swidge-near-intents`. Default export: `NearIntentsSwidgeProtocol`, a `SwidgeProtocol` from `@tetherto/wdk-wallet`.

Contents:

- [Install](#install), [Quick start](#quick-start), [Configuration](#configuration), [Supported chains and operations](#supported-chains-and-operations)
- [NEAR Confidential Balance](#near-confidential-balance)
  - [Keeping the user signed in](#keeping-the-user-signed-in)
  - [Choosing the owner](#choosing-the-owner): the integrator guide (which account owns the private balance, and what to pass when a wallet is created, launched or restored)
  - [Shield](#shield), [Spend](#spend-withdraw-private-swap-and-private-send), [Private send](#private-send), [Confirming a shield or spend](#confirming-a-shield-or-spend)
- [Fees and caps](#fees-and-caps), [Errors](#errors), [When something is uncertain](#when-something-is-uncertain), [Known limitations](#known-limitations)
- [Disposal and state](#disposal-and-state), [Migration](#migration), [Supported WDK versions](#supported-wdk-versions), [Development and tests](#development-and-tests), [Support](#support), [License](#license)

## Install

```bash
npm install @defuse-protocol/wdk-protocol-swidge-near-intents
```

Node.js and Bare are supported. In a Bare app, Bare picks the package's `bare` entry, which loads `bare-wdk-runtime/global` first. Import this package before any module that needs `TextEncoder` when it loads, for example `@noble/*`. Otherwise that module fails under Bare.

## Quick start

NEAR Intents expects every partner to use its own 1Click partner key, a JWT. See "Get a 1Click partner key". Read the key from your host's config. Never hardcode it.

In a client app (mobile, web, desktop) a key can be extracted. There, keep the key on your backend and use a proxy (`baseUrl`) or a `quoteProvider`. See "Choose a setup".

Without a key the module runs keyless. That is for prototyping only. See "Keyless mode (prototyping only)".

Register the module with WDK and get it from an account:

<!-- example: examples/setup.js -->
```js
import WDK from '@tetherto/wdk'
import WalletManagerEvm from '@tetherto/wdk-wallet-evm'
import NearIntentsSwidgeProtocol from '@defuse-protocol/wdk-protocol-swidge-near-intents'

export async function createNearIntents (seedPhrase) {
  const wdk = new WDK(seedPhrase)
    .registerWallet('ethereum', WalletManagerEvm, { provider: 'https://ethereum-rpc.publicnode.com' })
    .registerProtocol('ethereum', 'near-intents', NearIntentsSwidgeProtocol, {
      apiKey: process.env.NEAR_INTENTS_API_KEY, // 1Click partner key (JWT), from your config
      appName: process.env.APP_NAME // optional, see "Attribution and app fees"
    })

  const account = await wdk.getAccount('ethereum', 0)
  return account.getSwidgeProtocol('near-intents')
}
```

You can also build it directly: `new NearIntentsSwidgeProtocol(account, config)`.

Swap 5 USDT on Ethereum to USDT0 on Arbitrum. The recipient and the refund address default to the account's address.

<!-- example: examples/first-swap.js -->
```js
const ETH_USDT = '0xdac17f958d2ee523a2206206994597c13d831ec7'
const ARB_USDT0 = '0xfd086bc7cd5c481dcc9c85ebe478a1c0b69fcbb9'

export async function firstSwap (nearIntents) {
  const options = {
    fromToken: ETH_USDT,
    toToken: ARB_USDT0,
    toChain: 'arbitrum',
    fromTokenAmount: 5_000_000n // 5 USDT, in base units (6 decimals)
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

A quote has `fromTokenAmount`, `toTokenAmount`, `toTokenAmountMin`, `fees`, `estimatedDuration`, `expiry`, and from this module `minAmountIn`, `swapType`, `confidential`, `confidentiality`, `networkFeeMode`, `appFeesEchoed`, `networkFeeEstimate` and `correlationId`.

### Quotes before funding

A quote never needs a balance, so you can show one before the wallet is funded. The wallet estimates the network fee by simulating the deposit, and some wallets cannot simulate a transfer they cannot pay (an EVM token transfer reverts, Tron reports an insufficient balance). Then the quote comes back without the `network` fee item and with `networkFeeEstimate`:

| `networkFeeEstimate` | Meaning |
|---|---|
| `{ available: true }` | `fees` has the `network` item. |
| `{ available: false, reason: 'INSUFFICIENT_BALANCE', cause }` | The wallet said the balance cannot pay the deposit. |
| `{ available: false, reason: 'ESTIMATE_FAILED', cause }` | The simulated deposit failed another way: an EVM revert (`CALL_EXCEPTION`, "execution reverted", or "missing revert data", which is what an unfunded ERC-20 transfer gives), or a wallet `TransactionError` or `TransferError`. `cause` is the wallet's error. |
| `{ available: false, reason: 'UNSUPPORTED' }` | No account is bound, or the wallet returned no fee. |

Any other estimate failure throws, because it is not about the balance: a wallet `ProviderError` (for example an RPC outage) passes through unchanged, and any other error becomes `ProviderError` `NETWORK_FEE_ESTIMATE_FAILED` with the wallet's error as `cause`. A policy denial or a disposed account throws too: `SwidgeError` with reason `POLICY_VIOLATION` or `ACCOUNT_DISPOSED`, the wallet's error as `cause`. `swidge` still needs the balance: it checks the balance before it asks for the live quote, so a wallet that cannot pay gets `SwidgeError` (`INSUFFICIENT_TOKEN_BALANCE`, or `INSUFFICIENT_BALANCE` for the native token) and no deposit address is created. An exact-out swap is checked for a non-zero balance first; the exact input and the gas are checked after the quote.

## Configuration

Every option is optional.

| Option | Default | What it does |
|---|---|---|
| `apiKey` | none (keyless) | 1Click partner key (JWT), sent as `X-API-Key`. Expected for production. See "Get a 1Click partner key". |
| `baseUrl` | `https://1click.chaindefuser.com` | 1Click API url, for example your proxy. Setting it means your proxy adds the key: it counts as authenticated (see "Confidentiality"). |
| `fetch` | global `fetch` | Custom fetch for every 1Click request and the NEAR RPC salt read of a sign-in. On its own it does not count as authenticated (see "Confidentiality"). |
| `quoteProvider` | none | `async (request) => response`. Your backend fetches quotes. Status, tokens and deposit reports still go to `baseUrl`. |
| `appName` | none | Sets the referral to `<appname>-tether-wdk`. |
| `appFees` | none | `[{ recipient, fee }]`, fee in bps of the input. See "Fees and caps" for the limits. |
| `confidential` | see "Confidentiality" | `true` for confidential (`basic`) swaps, `false` for public. |
| `swapType` | `'EXACT_INPUT'` | `'FLEX_INPUT'` makes every exact-in swap flexible. |
| `fromChain` | from the account | Source chain: WDK name (`'arbitrum'`), 1Click id (`'arb'`) or EVM chain id (`42161`). |
| `defaultSlippage` | `0.01` | Slippage as a decimal (0.01 = 1%). |
| `deadlineMs` | 30 min, 2 h for Bitcoin (Bitcoin is blocked, see "Chains") | How long the deposit address accepts deposits. For a spend from the NEAR Confidential Balance, 1Click adds 72 h to it. |
| `quoteWaitingTimeMs` | API default | How long 1Click waits for solver quotes. |
| `maxQuoteAgeMs` | `120000` | Maximum age of a quote when its deposit is sent, or when the intent of a spend from the NEAR Confidential Balance is signed. For a spend this keeps the price fresh (see "Spend"). |
| `maxAmountFeeMultiplier` | `1.5` | Gas reserve of max sends, as a multiple of the fee estimate (1 to 100). |
| `maxNetworkFeeBps`, `maxProtocolFeeBps` | no cap | Fee caps in bps of the input. Can also be passed per `swidge` call. |
| `quoteSigningPublicKey` | 1Click SDK key | Key that signs 1Click quotes. Set it if 1Click rotates the key. |
| `timeoutMs` | `15000` | Timeout of each request. Quotes add `quoteWaitingTimeMs`. |
| `retries`, `retryDelayMs` | `2`, `300` | Retries with backoff for GET requests. Quotes and deposit reports are never retried. |
| `tokenCacheTtlMs` | 10 min | How long the 1Click token list is cached. |
| `supportUrl` | `https://near.com/support` | The support page every uncertain outcome points to: `support.url`, `supportText()` and the error messages (see "When something is uncertain"). An https url without credentials, for example your app's help page that forwards tickets to NEAR Intents support; anything else throws `ValueError`. |
| `confidentialBalance` | see "NEAR Confidential Balance" | NEAR Confidential Balance settings: `sessionDeadlineMs` (1 to 3600000 ms, default 300000), `nonceSalt` (8 hex characters, default: the current salt read from `intents.near`), `nearRpcUrl` (an https url or a list of 1 to 5, default `['https://rpc.fastnear.com', 'https://rpc.mainnet.near.org']`), `cacheSession` (default `true`), `maxIntentLifetimeMs` (1 to 345600000 ms, default 345600000, 96 h), `verifyingContracts` (default `['intents.near', 'intents.far']`, not empty). A value out of range throws `ValueError`. |

Options of `quoteSwidge` and `swidge`: `fromToken`, `toToken`, `toChain` (default: the source chain), `fromTokenAmount` (exact-in) or `toTokenAmount` (exact-out), `recipient`, `refundAddress`, `slippage`, `minAmountOut`. NEAR Intents adds `fromChain`, `swapType`, `confidential` and `useMaxAmount`, plus `toConfidentialBalance`, `fromConfidentialBalance`, `allowUnchecksummedRecipient` (NEAR Confidential Balance) and `toIntentsBalance` (not supported, throws). A token is `'native'`, a contract address, or a 1Click asset id. The second argument of `swidge` takes only the fee caps.

Without an account, `quoteSwidge` needs `fromChain`, `recipient` and `refundAddress`. A read-only account can quote and compute max amounts. `swidge` needs an account that can send.

### Get a 1Click partner key

The 1Click partner key is a JWT. It is expected for production. You get it from the NEAR Intents Partner Portal, [partners.near-intents.org](https://partners.near-intents.org). Sign in, go to the API Keys section and request a key of type "Distribution Channel" for the 1Click API. Once the request is approved, copy the key into your host's config. Fee settings and custom partner terms are also arranged through the portal. Background: [Going live](https://docs.near-intents.org/integration/distribution-channels/1click-api/quickstart/going-live) and [Authentication](https://docs.near-intents.org/integration/distribution-channels/1click-api/authentication).

The module sends the key as the `X-API-Key` header, which the 1Click API lists as the recommended partner auth (`Authorization: Bearer` is its legacy form). That header stays free for the owner's NEAR Confidential Balance session, which 1Click reads from `Authorization: Bearer`. Without a key, 1Click adds 25 bps to every quote except `ANY_INPUT`. Set app fees per request with `appFees` (see "Attribution and app fees"). Keep the key out of your code and screenshots. The examples read it from `NEAR_INTENTS_API_KEY` (see `.env.example`).

### Choose a setup

| Your app | Setup | Where the key lives |
|---|---|---|
| Mobile, web or desktop app with a server (recommended for client apps) | `baseUrl` proxy | on your proxy |
| Server that should control quotes | `quoteProvider` | on your backend. The device still verifies and sends. |
| Server-side wallet | `apiKey` | on the server |
| Client app, and you accept that the key can be extracted | `apiKey` | in the app |
| Prototype only | keyless | nowhere. See "Keyless mode (prototyping only)". |

<!-- example: examples/auth-modes.js -->
```js
import NearIntentsSwidgeProtocol from '@defuse-protocol/wdk-protocol-swidge-near-intents'

// Recommended for client apps. Your proxy forwards requests to https://1click.chaindefuser.com
// and adds your 1Click partner key as the X-API-Key header.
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

// 1Click partner key on the device or server, read from your config. In a client app
// anyone who has the app can extract it.
export function localKey (account) {
  return new NearIntentsSwidgeProtocol(account, {
    apiKey: process.env.NEAR_INTENTS_API_KEY
  })
}
```

Rules for a `quoteProvider`:

- Send the request body to 1Click as it is. The module has set the referral and the other fields.
- Return the 1Click response unchanged, including `signature` and `timestamp`. Any change breaks the signature check.
- On an error, throw an error with the HTTP `status` and the 1Click `message`. The module maps a confidentiality 401 to `ConfidentialSwapError`. Other thrown errors become `ProviderError` with reason `QUOTE_PROVIDER_ERROR`.
- A backend can check quotes too: `verifyQuoteSignature(response)` is exported.

The key is kept in a private field. It is not in the protocol's config, in errors, in logs or in `JSON.stringify` output. If a response echoes it, the module replaces it with `[redacted]`.

### Network requests and telemetry

The module talks to the 1Click API: `https://1click.chaindefuser.com`, or your `baseUrl`. With a `quoteProvider`, quotes go to your function instead. A NEAR Confidential Balance sign-in also reads the current salt of `intents.near` from a NEAR RPC (`confidentialBalance.nearRpcUrl`, default `https://rpc.fastnear.com`, then `https://rpc.mainnet.near.org`), unless `nonceSalt` is set. Every request goes through the configured `fetch` (default: the global `fetch`). These are all the requests it makes:

| Request | Sent by |
|---|---|
| `GET /v0/tokens` | Discovery, quotes, max amounts and status labels. Cached for `tokenCacheTtlMs` (10 min). |
| `POST /v0/quote` | `quoteSwidge` (dry quote), `swidge` and `createShieldDeposit` (live quote). Not sent when a `quoteProvider` is set (shields are then refused). A shield quote carries the session token as `Authorization: Bearer` when the account has a valid session. |
| `POST /v0/deposit/submit` | `swidge` after the deposit, and `reportDepositTransaction`. |
| `GET /v0/status` | `getSwidgeStatus` and `waitForCompletion`. For shields and spends of a NEAR Confidential Balance, the owner's session goes as `Authorization: Bearer` next to `X-API-Key`: 1Click answers them only with it (observed live, not in the 1Click OpenAPI), and 404 without it. |
| NEAR RPC `query` `call_function` `intents.near` `current_salt` (POST to each `nearRpcUrl` in turn) | Before each sign-in that has no salt cached for the last 5 minutes, unless `nonceSalt` is set. Read-only; carries no account data. A url that answers HTTP 429 or 5xx, times out or cannot be reached is retried once after `retryDelayMs` (at most 1 s), then the next url is tried, all within `timeoutMs`. A malformed answer is never retried. |
| `POST /v0/auth/authenticate` | `authenticateConfidentialBalance`, `ensureConfidentialSession` when no session can be renewed, and `getConfidentialBalances` with `cacheSession: false`. Never retried. |
| `POST /v0/auth/refresh` | Renews the access token with the refresh token (no signature): within 5 minutes of its expiry, and once after 1Click refuses it, on any call that uses the session. One renewal at a time per session. Retried once on a 5xx, a timeout or a network error, never on a 4xx (a 4xx ends the session). |
| `GET /v0/account/balances` | `getConfidentialBalances`, the read before a spend, and every poll of `waitForConfidentialSettlement`, with the session token as `Authorization: Bearer`. |

What 1Click receives: the assets, amounts, recipient, refund address, deposit address, deposit transaction hash, the referral (`tether-wdk` or `<appname>-tether-wdk`), your app fees, and the partner key as `X-API-Key` when `apiKey` is set. For a NEAR Confidential Balance: the owner id (the account's own address, also the recipient of a shield) and its signed sign-in message.

The NEAR RPC receives only the fixed `current_salt` view call (and, like any host, your IP address). There is no telemetry: no analytics, no other host, no console output. The wallet account makes its own RPC calls (balances, fee estimates, the deposit) through the provider you configured in the wallet.

### Keyless mode (prototyping only)

With no `apiKey`, `baseUrl` or `quoteProvider`, the module calls 1Click without a key. Use this to try the module, not in production. Keyless mode is restricted:

- No confidential swaps. 1Click answered keyless confidential quotes with HTTP 401 (observed 2026-12-08). The module defaults to `public` keyless, and `confidential: true` throws `ConfidentialSwapError`.
- App fees may total at most 475 bps (module check). See "Fees and caps".
- [Reusable deposit addresses](https://docs.near-intents.org/integration/distribution-channels/1click-api/reusable-deposit-addresses) are for authorized partners only. The module does not support them in any mode.
- A custom `fetch` alone counts as keyless for these defaults and checks, even if it adds the key (see "Confidentiality").

<!-- example: examples/keyless.js -->
```js
import NearIntentsSwidgeProtocol from '@defuse-protocol/wdk-protocol-swidge-near-intents'

// Prototyping only. No 1Click partner key: public swaps only, app fees up to 475 bps. Use a key in production (see "Get a 1Click partner key").
export function keyless (account) {
  return new NearIntentsSwidgeProtocol(account)
}
```

### Confidentiality

1Click can handle a swap as `basic` (confidential) or `public`. See [Confidential swaps](https://docs.near-intents.org/integration/distribution-channels/1click-api/quickstart/confidential-swaps).

- Default: `basic` when an authenticated path is configured: `apiKey`, `baseUrl` or `quoteProvider`. `public` in keyless mode, because 1Click answers keyless confidential quotes with HTTP 401 (observed 2026-12-08).
- A custom `fetch` alone is keyless: it may only log or wrap requests. The default stays `public` and the keyless app fee cap applies (475 bps). If your `fetch` adds the key, set `confidential: true` for confidential swaps; the 475 bps cap still applies. Pass the key as `apiKey` to get the 500 bps limit.
- A `baseUrl` counts as authenticated even if your proxy adds no key (or points at 1Click itself). This fails closed: such a setup gets the 401 for confidential quotes, and app fees above 475 bps that 1Click then rejects. A plain forwarding proxy without a key should not set `baseUrl`, or should set `confidential: false` and keep app fees within the keyless rules.
- Override with `confidential` in the config or per call. The per-call value wins.
- If 1Click refuses a confidential quote, the module throws `ConfidentialSwapError`. It never retries as public on its own. Nothing is sent.
- Quotes and results have `confidential` (boolean) and `confidentiality` (`'basic'` or `'public'`).
- Confidential swaps use the chain-to-chain path only. A balance held inside NEAR Intents is a separate feature: see [NEAR Confidential Balance](#near-confidential-balance).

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

Every quote carries the 1Click referral `tether-wdk`. With `appName` it is `<appname>-tether-wdk`. The name is lowercased, other characters become `-`, and it is cut to 46 characters. A name with no letters or digits throws `ValueError`. `'your-app-name'` counts as unset. The module checks the referral on every returned quote, in every setup.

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

App fees must be whole bps with a non-empty recipient. The limits are in [Fees and caps](#fees-and-caps). A 1Click rejection of the fees throws `OneClickRequestError` (a `ValueError`) that names the total and the module's limits.

`appFeesEchoed` on quotes and results: the app fees as 1Click returned them in the quote.

## Supported chains and operations

### Chains

- Destinations: every chain in the live 1Click token list.
- Sources: the chains Tether ships a WDK wallet for and 1Click lists: EVM chains (Ethereum, Base, Arbitrum, Optimism, Polygon, BNB Chain, Avalanche and others the module knows), Bitcoin, Solana, TON, Tron and Aptos.
- Bitcoin is listed but blocked as a source and as a destination until 1Click fixes its Bitcoin quote signatures. Every 1Click quote with BTC on either side that we tried fails signature verification (2026-12-08: BTC to Arbitrum USDC keyless and keyed, BTC to Solana, Solana to BTC, and Base USDC to BTC; keyed was tested with BTC as the source only). The module refuses those quotes with `QuoteVerificationError` (`INVALID_SIGNATURE`) before sending anything, so no funds move. The error message says the cause is likely the known Bitcoin issue.
- Verified on the same day: EVM natives (Base, Ethereum, Arbitrum, Optimism, Scroll, Robinhood, Gnosis, Berachain, Monad, X Layer, ADI), Solana, TON, Aptos and EVM USDC routes.
- `'native'` always resolves to the current 1Click asset. The legacy `(DEPRECATED)` HOT-bridge natives (for example `nep245:v2_1.omni.hot.tg:56_...` on BNB Chain, also Polygon, Avalanche and Plasma) fail signature verification; their replacements (`nep141:bnb.omdep.near`, `pol.omdep.near`, `avax.omdep.near`, and `nep141:plasma.omft.near` on Plasma) verify. If you pass a deprecated asset id yourself, the quote is refused and the error names the current asset id to use.
- `getSupportedChains()` reads the live list. Each chain has `sourceSupported`. An EVM chain the module does not know yet is a destination only.
- Not supported as source: Spark (not in the 1Click list), XRP and Stellar (no WDK wallet). XRP and Stellar work as destinations with plain addresses.
- The source chain comes from the account: the wallet class for Bitcoin, Solana, TON, Tron and Aptos, the provider's chain id for EVM. Set `fromChain` if it cannot be detected.

### Methods

| Method | What it does |
|---|---|
| `quoteSwidge(options)` | Dry quote: amounts, fees, expiry, duration. Verified like a live quote. |
| `swidge(options, caps?)` | Live quote, checks, deposit, deposit report. |
| `getSwidgeStatus(id, statusOptions?)` | Current status of a swap. `statusOptions`: `{ fromChain, toChain }` hints that label the transactions, and `confidential: true` for a shield or spend this process did not quote. |
| `waitForCompletion(id, options?)` | Polls until the swap is final or needs action. |
| `getMaxSwidgeAmount({ fromToken, fromChain?, feeMultiplier? })` | Largest amount the account can swap. `fromChain` defaults to the configured or detected chain; `feeMultiplier` overrides `maxAmountFeeMultiplier`. |
| `reportDepositTransaction(id, txHash)` | Reports a deposit hash to 1Click later ([Deposit submit](https://docs.near-intents.org/api-reference/oneclick/submit-deposit-transaction-hash)). |
| `getSupportedChains()`, `getSupportedTokens(options?)` | Live chains and tokens ([Tokens](https://docs.near-intents.org/api-reference/oneclick/get-supported-tokens)). |
| `swap`, `bridge`, `quoteSwap`, `quoteBridge` | From the WDK base class. |
| `getConfidentialAccountId()` | Owner id of the NEAR Confidential Balance: the configured owner's, else the account's. No request. See [NEAR Confidential Balance](#near-confidential-balance). |
| `authenticateConfidentialBalance()` | Signs a sign-in message with the account and opens a session. |
| `ensureConfidentialSession({ minValidityMs? })` | Makes sure of the session: as is, renewed without a signature, or one sign-in. See [Keeping the user signed in](#keeping-the-user-signed-in). |
| `getConfidentialBalances()` | Reads the NEAR Confidential Balance, fresh on every call. |
| `waitForConfidentialSettlement(result, options?)` | Confirms a shield or spend by polling the NEAR Confidential Balance, independently of the 1Click status. See [Confirming a shield or spend](#confirming-a-shield-or-spend). |
| `createShieldDeposit(options)` | Live shield quote into the account's NEAR Confidential Balance for another account or wallet to pay. Sends nothing. See [Shield](#shield). |
| `clearConfidentialSession()` | Drops the account's session. |

`quoteSwidge` and `swidge` take `toConfidentialBalance: true` to shield from the account's own chain (see [Shield](#shield)), and `fromConfidentialBalance: true` to withdraw from, swap inside or send privately from the NEAR Confidential Balance (see [Spend](#spend-withdraw-private-swap-and-private-send)). For moving USDT between chains, see [Bridge style](#bridge-style-usdt-from-chain-a-to-chain-b).

The swap id (`result.id`) is the deposit address. If 1Click ever returns a deposit memo, the id is `<address>#<memo>`.

Also exported by this package: `ConfidentialSwapError`, `OneClickApiError`, `OneClickRequestError`, `QuoteAlreadyUsedError`, `QuoteExpiredError`, `QuoteVerificationError`, the reason enums `QuoteVerificationErrorReason`, `ConfidentialSwapErrorReason` and `NearIntentsErrorReason`, `verifyQuoteSignature(response, publicKey?)`, `DEFAULT_QUOTE_SIGNING_PUBLIC_KEY`, `isValidAddress(chain, address)` (`chain` is a 1Click chain id, a WDK blockchain name or an EVM chain id) and `resolveConfidentialOwner(wdk, { blockchains, stored?, config?, discover?, owner? })` (the one owner of a wallet's NEAR Confidential Balance, locked by a record the app stores, see [Choosing the owner](#choosing-the-owner)). The WDK errors the methods throw are re-exported too, so you can import every error from this package: `ValueError`, `ProviderError`, `ProviderRequiredError`, `SwidgeError`, `SwapError`, `BridgeError`, `MaximumFeeExceededError`, `AccountRequiredError`, `ReadOnlyAccountRequiredError`, `InvalidTokenError`, `NoSuchElementError`, `DisposalError`, `TimeoutError` and `UnsupportedOperationError`, with the reason enums `SwidgeErrorReason`, `SwapErrorReason`, `BridgeErrorReason` and `ProviderErrorReason`. They are the classes of `@tetherto/wdk-wallet`, so `instanceof` works with either import.

### Swap types

How 1Click handles each type: see [Swap types](https://docs.near-intents.org/integration/distribution-channels/1click-api/swap-types).

- Exact-in (`EXACT_INPUT`): set `fromTokenAmount`.
- Exact-out (`EXACT_OUTPUT`): set `toTokenAmount`. The module sends exactly the quoted input.
- FLEX_INPUT: set `swapType: 'FLEX_INPUT'` with `fromTokenAmount`. The quote has `minAmountIn`. The module still sends the full amount. FLEX_INPUT works with confidentiality: it is confidential (`basic`) by default on an authenticated path, like the other swap types.
- `ANY_INPUT` is not supported.

<!-- example: examples/flex-input.js -->
```js
const ETH_USDT = '0xdac17f958d2ee523a2206206994597c13d831ec7'
const ARB_USDT0 = '0xfd086bc7cd5c481dcc9c85ebe478a1c0b69fcbb9'

export async function flexSwap (nearIntents) {
  const options = {
    fromToken: ETH_USDT,
    toToken: ARB_USDT0,
    toChain: 'arbitrum',
    fromTokenAmount: 100_000_000n, // 100 USDT
    swapType: 'FLEX_INPUT',
    slippage: 0.01
  }

  const quote = await nearIntents.quoteSwidge(options)
  console.log('Any total deposit from', quote.minAmountIn, 'is swapped')

  return nearIntents.swidge(options) // sends exactly quote.fromTokenAmount
}
```

### Max send

`getMaxSwidgeAmount` keeps a gas reserve when the network fee is paid from the token being sent: the native token, or a token that a gasless account also pays its fee in (for example a Tron gas-free account sending USDT). It then returns the balance minus 1.5 times the fee estimate (`maxAmountFeeMultiplier`). Otherwise it returns the full token balance. `useMaxAmount: true` uses that amount. If the balance or gas changed before sending, `swidge` computes the max again and requotes once. The result then has `requoted: true` and `initialFromTokenAmount`. A second shortfall throws.

<!-- example: examples/max-send.js -->
```js
const ARB_USDT0 = '0xfd086bc7cd5c481dcc9c85ebe478a1c0b69fcbb9'

export async function swapAllEth (nearIntents) {
  const max = await nearIntents.getMaxSwidgeAmount({ fromToken: 'native' })
  console.log('Spendable ETH after the gas reserve:', max)

  const result = await nearIntents.swidge({
    fromToken: 'native',
    toToken: ARB_USDT0,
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
const ETH_USDT = '0xdac17f958d2ee523a2206206994597c13d831ec7'
const ARB_USDT0 = '0xfd086bc7cd5c481dcc9c85ebe478a1c0b69fcbb9'

export async function payInUsdt (nearIntents, { merchant, price }) {
  const options = {
    fromToken: ETH_USDT,
    toToken: ARB_USDT0,
    toChain: 'arbitrum',
    recipient: merchant,
    toTokenAmount: price // the merchant receives at least this much USDT0
  }

  const quote = await nearIntents.quoteSwidge(options)
  console.log('The user pays', quote.fromTokenAmount, 'USDT (base units)')

  return nearIntents.swidge(options)
}
```

### Status

What each 1Click status means: see [Status](https://docs.near-intents.org/api-reference/oneclick/check-swap-execution-status). The module maps them like this:

| 1Click status | `status` |
|---|---|
| `PENDING_DEPOSIT` | `pending`; `expired` after the deadline (see below) |
| `KNOWN_DEPOSIT_TX`, `PROCESSING` | `pending` |
| `INCOMPLETE_DEPOSIT` | `action-required`, with `actionRequired` (`requiredAmount`, `depositedAmount`, `shortfall`, `deadline`): top up before the deadline, or 1Click refunds it |
| `SUCCESS` | `completed` |
| `REFUNDED` | `refunded`, with `refundedAmount` and `refundReason` when 1Click gives them (1Click has no refund transaction field) |
| `FAILED` | `failed`, with `support` and `supportText()` (see [When something is uncertain](#when-something-is-uncertain)) |
| anything else | `pending` (never final) |

An underpaid deposit shows `action-required`, then `refunded` once 1Click refunds it; `waitForCompletion` returns on `action-required` unless you pass `returnOnActionRequired: false`. Status reads are retried on 429 and 5xx with backoff, a malformed answer is an error (never a status), and the wait's `signal` also ends a request in flight. An answer that names another deposit address than the id's (in `quoteResponse.quote.depositAddress`; a `0x` address may differ in letter case only), or another deposit memo when the id has one, counts as malformed: it is read again within the GET retries, then `OneClickApiError` `INVALID_RESPONSE` (`it is for the deposit address '...', not '...'`); it is never mapped and never ends a wait as final.

The module returns only these statuses. The base type's `cancelled`, `refund-pending` and `partial` are never returned.

Shields and spends of a NEAR Confidential Balance have a 1Click status only for their signed-in owner: with a session from `ensureConfidentialSession()` on this account, `baseUrl` and `apiKey` (renewed silently, never signed by a status read), `getSwidgeStatus` and `waitForCompletion` work as for a public swap; without one they throw `ConfidentialStatusUnavailableError` with `reauth`. Confirm them with `waitForConfidentialSettlement` either way (see [Confirming a shield or spend](#confirming-a-shield-or-spend)).

The status also has `rawStatus`, `transactions` (source and destination hashes), `depositedAmount`, `refundedAmount`, `refundReason`, `swapType`, `minAmountIn` and `correlationId` when 1Click reports them.

`expired` is not a 1Click status. 1Click has no expired state. The module reports `expired` when 1Click still says `PENDING_DEPOSIT` after the quote deadline, and sets `derived: true` on the result (`rawStatus` stays `PENDING_DEPOSIT`). Every other `status` comes from 1Click, and `derived` is not set. `waitForCompletion` stops at `expired`. A deposit sent just before the deadline that 1Click has not seen yet can show as `expired`; call `getSwidgeStatus` again later to see whether 1Click processed or refunded it.

`action-required` means the deposit address got less than needed. `actionRequired` has `requiredAmount`, `depositedAmount`, `shortfall`, `deadline` (unix seconds) and `depositAddress`. Send the shortfall to the same address before the deadline, or 1Click refunds the deposit. The module does not top up on its own.

Right after a deposit, 1Click may not know the address yet. `getSwidgeStatus` then throws `NoSuchElementError`. `waitForCompletion` treats that as pending for `notFoundGraceMs` (2 min). It also polls through network errors, timeouts, 429 and 5xx until `timeoutMs`, then throws `TimeoutError`. Other errors (for example a 401) are thrown at once. An aborted `signal` throws `WaitAbortedError`, with the signal's reason as `cause`. Options: `intervalMs` (5 s), `timeoutMs` (1 h), `signal`, `notFoundGraceMs`, `returnOnActionRequired` (true), `onStatus`, and `statusOptions` (`{ fromChain, toChain }`, passed to every `getSwidgeStatus` call).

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
| `@tetherto/wdk-wallet-evm-7702-gasless` | paymaster token or sponsor | `hash` is a UserOperation hash |
| `@tetherto/wdk-wallet-solana-gasless` | paymaster token | none |
| `@tetherto/wdk-wallet-ton-gasless` | paymaster jetton | jettons only, no native TON |
| `@tetherto/wdk-wallet-tron-gasfree` | the sent token | TRC-20 only, no native TRX; `hash` is a relay transfer id |

- Quotes and results have `networkFeeMode`: `'native'`, `'token'` or `'sponsored'`. The network fee item names the token that pays it.
- Balance checks and max amounts count a fee paid in a token. No native gas is needed in token or sponsored mode.
- A native TON send from a TON gasless account, or a native TRX send from a Tron gas-free account, throws `ValueError` before any quote.
- ERC-4337, EVM 7702 gasless and Tron gas-free wallets return an operation id, not the on-chain hash. The module does not report it to 1Click. The result has `hashType` (`'user-operation'` or `'gasfree-transfer'`), `depositSubmitted: false`, `depositSubmitError.reason: 'NOT_A_CHAIN_TX_HASH'`, and empty `transactions`. 1Click still finds the deposit at the address. Report the on-chain hash later if you have it:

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

NEAR Confidential Balance with these wallets: a gasless wallet loses nothing. Signing in and spending are off-chain message signatures (1Click pays the settlement), so the owner of a private balance never needs gas or a gas feature. An account can own a private balance only if `intents.near` verifies its `sign()` output for the address it reports, which means that address must be the key it signs with:

| Account | Owner of a private balance | Why |
|---|---|---|
| `@tetherto/wdk-wallet-solana-gasless` | yes | Its address and `sign()` use the key of the plain Solana wallet; the paymaster only pays the fee. |
| `@tetherto/wdk-wallet-evm-7702-gasless` | yes | Its address is the EOA and `sign()` signs with the EOA; the delegation only changes how it sends. |
| `@tetherto/wdk-wallet-evm-erc-4337` (Safe) | no | Its address is the Safe contract and `sign()` returns a Safe signature. Register the plain EVM wallet (`@tetherto/wdk-wallet-evm`, same seed) for the owner. |
| `@tetherto/wdk-wallet-tron-gasfree` | no | Its address is the GasFree contract account, while `sign()` uses the owner key. Register the plain Tron wallet (`@tetherto/wdk-wallet-tron`, same seed) for the owner. |
| `@tetherto/wdk-wallet-ton-gasless` | no | TON has no NEAR signing standard (like plain TON). |

All of them can still fund the balance: a shield is a normal send to a deposit address.

### Checks before every deposit

Nothing is sent if a check fails.

- Signature: every quote, dry or live, from 1Click or a `quoteProvider`, must carry a valid 1Click signature ([Quote signatures](https://docs.near-intents.org/integration/distribution-channels/1click-api/verify-quote-signature)). This check cannot be turned off. The module checks the same request fields as the 1Click TypeScript SDK, plus the quote. Production signatures do not cover `confidentiality` or `appFees` (observed 2026-12-08, differs from the NEAR Intents docs).
- Echo: the quote must repeat what was asked: assets, recipient, refund address, swap type, referral, confidentiality, deposit and recipient types, amount, slippage and app fees. For `confidentiality` and `appFees` this echo check is the only protection, and the echo is not signed: a `quoteProvider` or proxy you run is trusted for those two fields.
- Amounts: exact-in and FLEX_INPUT need `amountIn` equal to the requested amount. Exact-out needs `amountOut` at least the requested amount. `minAmountOut` must not exceed `amountOut`.
- Addresses: recipient, refund address and deposit address must be valid on their chains. Raw asset ids must be well formed.
- Amount sent: always the quote's `amountIn`, asserted just before signing.
- Balance: checked twice. Before the live quote, the balance must cover the input (no deposit address is created otherwise). After it, the account must hold the amount plus the network fee.
- Age: a quote past its deadline, or older than `maxQuoteAgeMs`, throws `QuoteExpiredError`.
- One send per quote: a second deposit to the same deposit address in the same process throws `QuoteAlreadyUsedError`. The guard is per process and in memory: it does not survive a restart and is not shared between processes or devices. Topping up an `INCOMPLETE_DEPOSIT` is a send your app makes itself (see Status).
- Memo: TON quotes come without a memo today. If a quote has one, a native TON send carries it as the text comment. Anywhere else the module throws `ValueError`.
- Spend from a NEAR Confidential Balance: the balance is read fresh before the live quote, and the intent 1Click generates is checked field by field before the account signs it (see [Spend](#spend-withdraw-private-swap-and-private-send)).

## NEAR Confidential Balance

A NEAR Confidential Balance is a balance held inside NEAR Intents for one owner. This release reads it (owner id, sign-in session, balance), funds it (shield, see below) and spends from it (withdraw to any wallet and chain, private swap inside the balance, and private send to another owner, see Spend). Moving it to a public NEAR Intents balance is not supported (see below). Background: [Confidential swaps](https://docs.near-intents.org/integration/distribution-channels/1click-api/quickstart/confidential-swaps) and [Authentication](https://docs.near-intents.org/integration/distribution-channels/1click-api/authentication) in the NEAR Intents docs.

What ran on mainnet (with small amounts, from the separate harness described in [Live tests on mainnet](#live-tests-on-mainnet-waiver-of-wdk-m18), on 2026-12-17 and 2026-12-18): spends, swaps, withdraws and private sends, shields from Solana and Base, the one owner per wallet (`confidentialBalance.owner`), the owner lock with discovery (`resolveConfidentialOwner`), the 1Click status of shields and spends with the owner's session, `waitForConfidentialSettlement`, a Tron owner (shield into it, withdraw by it), a spend 1Click rejected, and the session renewal with the refresh token. Not run live yet: Bitcoin (dry quotes only), gasless owners, a completed refund (one is pending until 2026-12-21), the re-login path after a refresh token expires, and shields from other chains. See [Known limitations](#known-limitations).

- One owner per wallet, if you set it: `confidentialBalance.owner` gives every chain's protocol the same owner, so shields from any chain land in one private balance (see [Choosing the owner](#choosing-the-owner)). Without it, the owner is the account you bound, so a wallet on two chains has two balances. The module signs only with the owner account's message signature, `account.sign(message)`, the same call as a "sign message" in your app. It never reads keys and takes no second signer.
- Supported owners: EVM accounts including EVM 7702 gasless (`erc191`), Solana accounts including Solana gasless (`raw_ed25519`) and Tron accounts (`tip191`). ERC-4337 smart accounts, Tron gas-free accounts, gasless accounts of unknown packages, Bitcoin, TON and Aptos accounts are refused before any request: `UnsupportedOperationError` (or `ConfidentialSwapError` `CONFIDENTIAL_OWNER_UNSUPPORTED` from `getConfidentialBalances` and shields), whose message names the plain wallet to register instead (see [Gasless and smart accounts](#gasless-and-smart-accounts)).
- Owner id (`getConfidentialAccountId()`): EVM, the lowercase address; Solana, the 64 hex characters of the public key; Tron, `0x` and the 20 address bytes (the `41` prefix dropped). It is a public identifier.
- Sign-in (`authenticateConfidentialBalance()`): the wallet signs a JSON sign-in message with no actions, valid for `sessionDeadlineMs` (5 min). 1Click answers with an access token (15 minutes, and a refresh token of 7 days, measured on mainnet 2026-12-18; the module uses the `expiresIn` 1Click returns, never a fixed lifetime). The token stays in memory, keyed by the account and by the `baseUrl` and `apiKey` it was opened with, never on the protocol instance, never in results, errors, logs or `JSON.stringify` output. Every protocol instance of the same account with the same `baseUrl` and `apiKey` shares it, so a new `getSwidgeProtocol(...)` call does not sign again. An instance with another `baseUrl` or key never gets the token and signs in itself. A token lifetime outside 1 minute to 24 hours is a failed sign-in, and so is an answer without a refresh token and its lifetime. The refresh token is kept the same way as the access token (in memory only, never in results, errors or logs) and renews the access token without a signature, see [Keeping the user signed in](#keeping-the-user-signed-in).
- Nonce salt: the sign-in message carries the current salt of `intents.near`, which the contract rotates. Before it signs, the module reads it with a read-only NEAR RPC call (the view `current_salt` on `intents.near`, through the configured `fetch`) and reuses it for 5 minutes. The default NEAR RPCs are `https://rpc.fastnear.com`, then `https://rpc.mainnet.near.org` (deprecated by NEAR for production use and heavily rate limited; we could not check NEAR's current list of public RPCs, so pick your own provider for production with `nearRpcUrl`: one url, or a list of up to 5 tried in order). A url that answers HTTP 429 or 5xx, times out or cannot be reached is retried once after a short wait, then the next url is tried; each url gets an equal share of `timeoutMs`. If 1Click refuses a sign-in, the cached salt is dropped and the next sign-in reads it again. If no url gives the salt, or one answers with another HTTP status, with an answer that is not JSON or with no salt of 8 lowercase hex characters (never retried), the sign-in throws `ProviderError` `NONCE_SALT_READ_FAILED` and nothing is signed; the message names the origin of each url tried and each outcome. There is no built-in fallback salt. Set `nearRpcUrl` to another NEAR RPC, or set `nonceSalt` to a salt you read yourself, which skips the RPC call.
- Balance (`getConfidentialBalances()`): read fresh on every call, as `{ token, amount }` with the 1Click asset id and a `bigint` in base units. Only the entries 1Click marks `source: 'private'` are returned; any other entry of the answer is dropped.
- The session ends when its refresh token expires (7 days on mainnet, 2026-12-18; kept at most 30 days) or 1Click refuses it, when 1Click refuses the access token even renewed, on `clearConfidentialSession()`, and when the account is disposed (`account.dispose()` or `wdk.dispose()`). With `confidentialBalance: { cacheSession: false }` no token is kept: every balance read signs a new session.
- Funding comes in through a deposit address, from the account's own chain or from another account of your app (see Shield). The owner is still this one account.
- Spending signs one intent with `account.sign(message)`, after the module checked it (see Spend). No transaction is sent from the account.
- Privacy: confidential, not anonymous. The owner id is your public address, and the legs into and out of the balance are public transactions on their chains.

Configuration (`confidentialBalance` in the protocol config): `owner` (the one owner of the wallet's private balance, from `resolveConfidentialOwner`; default: the bound account), `sessionDeadlineMs` (1 to 3600000 ms, default 300000), `nonceSalt` (8 hex characters; default: the current salt of `intents.near`, read at sign-in; set it to skip the read), `nearRpcUrl` (the NEAR RPC the salt is read from: an https url without credentials, or a list of 1 to 5 tried in order; default `['https://rpc.fastnear.com', 'https://rpc.mainnet.near.org']`), `cacheSession` (default `true`), `maxIntentLifetimeMs` (the longest a signed spend intent may stay valid, 1 to 345600000 ms, default 345600000, 96 h, 1Click's documented maximum; a lower value refuses every spend whose intent 1Click dates further out, see Spend), `verifyingContracts` (the contracts a spend intent may name, default `['intents.near', 'intents.far']`; set one to pin it).

WDK core types `getSwidgeProtocol` as the base `ISwidgeProtocol`. In TypeScript, cast to this class to reach the new methods:

```ts
const nearIntents = account.getSwidgeProtocol('near-intents') as NearIntentsSwidgeProtocol
```

<!-- example: examples/confidential-balance.js -->
```js
// The owner id is the account's own address (EVM: lowercase). No request is sent.
export async function showOwner (nearIntents) {
  console.log('NEAR Confidential Balance owner:', await nearIntents.getConfidentialAccountId())
}

// Reads the NEAR Confidential Balance. ensureConfidentialSession signs in only when
// there is no session it can renew: a message signature in the wallet, no transaction, no funds move.
export async function readConfidentialBalance (nearIntents) {
  await nearIntents.ensureConfidentialSession()
  return nearIntents.getConfidentialBalances()
}
```

### Keeping the user signed in

A 1Click access token lasts 15 minutes and its refresh token 7 days (measured on mainnet 2026-12-18; the module uses the `expiresIn` and `refreshExpiresIn` 1Click returns, never a fixed lifetime). The module keeps the refresh token of the sign-in and renews the access token with it (`POST /v0/auth/refresh`), with no wallet prompt, so a session lasts until the refresh token expires (as 1Click sets it, kept at most 30 days; a renewal does not extend it) or the user signs out. A lapsed session never surprises the user with a signature: only two calls ever sign in, and only when you call them.

```text
ensureConfidentialSession({ minValidityMs? })
  -> Promise<{ accountId, expiresAt, obtained: 'cached' | 'refreshed' | 'signed' }>
```

- Call `ensureConfidentialSession()` at a moment your app controls: when the private balance or history screen opens, before a spend, and after an error with `reauth`. It returns at once if the session stays valid for `minValidityMs` (default 5 minutes, at most 10, the spend window, which a 15-minute token covers), renews it silently if it can, and otherwise signs in once (one wallet message signature). Concurrent calls share one renewal and one signature. If 1Click renews the token with a shorter lifetime than `minValidityMs`, the renewed token is used and `expiresAt` reports its real expiry: a short server lifetime never asks for a signature.
- Call it on the protocol of the owner account (`confidentialBalance.owner`, see [Choosing the owner](#choosing-the-owner)). Another account's protocol never signs: it uses or renews the owner's session of this process, else throws `ConfidentialSwapError` `CONFIDENTIAL_NOT_OWNER` naming the owner account.
- What never prompts: balance reads, `getSwidgeStatus`, `waitForCompletion`, `waitForConfidentialSettlement`, shield and spend quotes, and spends up to the intent signature. They renew the access token when it is within 5 minutes of its expiry, and once after 1Click refuses it (HTTP 401), with the refresh token. A live quote is never asked twice: if 1Click refuses its session, the session is renewed for the next attempt and the call throws.
- When no session can be had without a signature, they throw one signal: `ConfidentialSwapError` `CONFIDENTIAL_SESSION_REQUIRED` (no session) or `CONFIDENTIAL_SESSION_EXPIRED` (it could not be renewed, or 1Click refused it even renewed), or for `getSwidgeStatus` and `waitForCompletion` a `ConfidentialStatusUnavailableError`. Each has `reauth: { ownerId, family, accountIndex? }`, the account that must sign, and a message that says to call `ensureConfidentialSession()` on it and try again. A wait that stops this way also has `progress` (what it saw so far) and `resume` (`{ method, args }`: the same call and arguments).
- A spend needs a session valid for 10 minutes before it reads the balance (renewed silently if needed), and checks it again before the intent is generated: if it cannot be renewed, the spend stops with nothing signed.
- With `cacheSession: false` nothing is kept and nothing is renewed; `ensureConfidentialSession()` throws `ValueError`.

<!-- example: examples/keep-signed-in.js -->
```js
// When the private balance or history screen opens (a moment the app controls),
// make sure of the session: no request while it is valid, a silent renewal near its expiry, and
// a wallet signature only when it cannot be renewed (signed out, or the refresh token expired:
// 7 days after the sign-in, measured on mainnet 2026-12-18). 600_000 (10 minutes) is the largest
// minValidityMs: access tokens last 15 minutes.
export async function openPrivateBalance (ownerProtocol) {
  const { obtained } = await ownerProtocol.ensureConfidentialSession({ minValidityMs: 600_000 })
  console.log('NEAR Confidential Balance session:', obtained) // 'cached', 'refreshed' or 'signed'
  return ownerProtocol.getConfidentialBalances()
}

// Any NEAR Confidential Balance call (a balance read, a status, a spend, a wait)
// that needs a new sign-in throws an error with 'reauth': the account that must sign. Ask the
// user, sign in on the protocol of that account (ownerProtocol), and try once more. A wait that
// stopped this way carries 'progress' and 'resume' (the same call and arguments).
export async function withSignIn (ownerProtocol, call) {
  try {
    return await call()
  } catch (error) {
    if (error?.reauth === undefined) throw error
    if (error.progress !== undefined) console.log('Stopped for a sign-in; progress so far:', error.progress)
    await ownerProtocol.ensureConfidentialSession()
    return call()
  }
}
```

### Choosing the owner

A private balance belongs to one account, its owner, the way an account belongs to one login. Your app decides the owner once, and the module guarantees that it never changes on its own. That guarantee matters: a changed owner shows an empty balance, the funds stay with the old owner, and the user thinks they are gone.

One call decides it, after you register the wallets: `resolveConfidentialOwner(wdk, { blockchains, owner?, stored?, discover?, config? })`. It returns `{ owner, ownerRecord, otherBalances, source }`. Pass `owner` (a plain object such as `{ accountId: '0x724a...', family: 'evm', index: 0, blockchain: 'ethereum' }`) as `confidentialBalance.owner` to the protocol of every chain, so shields from any chain land in the same private balance. Without it, each account owns its own balance, and a user on Ethereum and Solana gets two.

**The rule, in order:**

1. **A saved record always wins.** With `stored` (the `ownerRecord` you saved earlier), that owner comes back after a check that this wallet still derives it. No scan, no signature, no request.
2. **No record: discovery, and funds win.** Each candidate signs in and its private balance is read. The candidates, in order: your owner choice (`owner`), then EVM account 0, Solana account 0 and Tron account 0 (once per owner id; accounts that cannot own a balance are skipped). The first funded candidate becomes the owner, even over your owner choice: on a restore, showing an empty balance while the user's funds sit under another account is the worst outcome. Other funded candidates come back in `otherBalances`.
3. **Nothing funded (or `discover: false`): your choice, else the default.** Your owner choice if you set one, otherwise EVM account 0, then Solana account 0, then Tron account 0 (the first family the wallet has).

**The three moments of a wallet:**

| Moment | Pass | What happens |
| --- | --- | --- |
| Wallet just created in your app | `discover: false`, with your owner choice | Nothing to find: no signature, no request. Save `ownerRecord`. |
| Every later launch | `stored: savedRecord` | The record is checked against the wallet: no signature, no request. |
| Restore, import, new device or reinstall | no `stored`; `config` (and your owner choice) | Discovery: up to one off-chain message signature per candidate, no gas, no transaction. Save `ownerRecord`. |

**Hardware wallets:** each signature is a prompt on the device, so use `discover: false` on a restore too. The risk: if the user's private balance is under another candidate (for example Solana account 0, funded from another app), your app shows an empty balance. The funds are not lost, and the account that owns them can still spend them. To recover, pass the right `ownerRecord` as `stored` or the right owner choice (for example `owner: { family: 'solana' }`), or run discovery once with the user's consent.

**Checklist:**

1. Set `owner` to your app's main chain, for example `{ family: 'evm' }`. Optional: EVM account 0 is the default.
2. Save `ownerRecord` (small, public, JSON-safe) with the wallet's data, and pass it back as `stored` on every launch. The module stores nothing.
3. Use `discover: false` for a wallet just created in your app and for hardware wallets.
4. Decide what to show when `otherBalances` is not empty: the wallet has more than one private balance. Offer a merge (`mergeIntoOwner` below does it, one private send per token), and ask first: the user may want to keep them apart.

<!-- example: examples/choose-owner.js -->
```js
import WDK from '@tetherto/wdk'
import WalletManagerEvm from '@tetherto/wdk-wallet-evm'
import WalletManagerSolana from '@tetherto/wdk-wallet-solana'
import WalletManagerTron from '@tetherto/wdk-wallet-tron'
import NearIntentsSwidgeProtocol, { resolveConfidentialOwner } from '@defuse-protocol/wdk-protocol-swidge-near-intents'

const CHAINS = ['ethereum', 'solana', 'tron']
const MAIN_CHAIN = { family: 'evm' } // your app's owner choice: EVM account 0 (also the default)

function openWallet (seedPhrase) {
  return new WDK(seedPhrase)
    .registerWallet('ethereum', WalletManagerEvm, { provider: 'https://ethereum-rpc.publicnode.com' })
    .registerWallet('solana', WalletManagerSolana, { rpcUrl: 'https://api.mainnet-beta.solana.com' })
    .registerWallet('tron', WalletManagerTron, { provider: 'https://api.trongrid.io' })
}

// Gives the protocol of every chain the same owner: one private balance for the whole wallet.
function registerNearIntents (wdk, owner) {
  const config = { apiKey: process.env.NEAR_INTENTS_API_KEY }
  for (const chain of CHAINS) wdk.registerProtocol(chain, 'near-intents', NearIntentsSwidgeProtocol, { ...config, confidentialBalance: { owner } })
}

// 1. The wallet was just created in your app: there is nothing to find, so no discovery and
// no signature. Also use this call for a hardware wallet (see the guide). Save ownerRecord.
export async function walletCreated (seedPhrase) {
  const wdk = openWallet(seedPhrase)
  const { owner, ownerRecord } = await resolveConfidentialOwner(wdk, { blockchains: CHAINS, owner: MAIN_CHAIN, discover: false })
  registerNearIntents(wdk, owner)
  return { wdk, owner, ownerRecord }
}

// 2. Every later launch: pass the saved record. It is checked against the wallet; nothing is
// signed or sent, and the owner cannot change.
export async function walletLaunched (seedPhrase, savedRecord) {
  const wdk = openWallet(seedPhrase)
  const { owner } = await resolveConfidentialOwner(wdk, { blockchains: CHAINS, stored: savedRecord })
  registerNearIntents(wdk, owner)
  return { wdk, owner }
}

// 3. Restore, import, new device or reinstall: no record, so discovery. Each candidate signs in
// once (a message signature, no gas) and the one that holds funds becomes the owner. Save
// ownerRecord; if otherBalances is not empty, offer a merge (mergeIntoOwner below).
export async function walletRestored (seedPhrase) {
  const wdk = openWallet(seedPhrase)
  const config = { apiKey: process.env.NEAR_INTENTS_API_KEY }
  const { owner, ownerRecord, otherBalances } = await resolveConfidentialOwner(wdk, { blockchains: CHAINS, owner: MAIN_CHAIN, config })
  registerNearIntents(wdk, owner)
  return { wdk, owner, ownerRecord, otherBalances }
}
```

The rest of this section is reference.

#### Which account can own the balance

An override is `owner: { family, index, blockchain }`: `family` is `'evm'`, `'solana'` or `'tron'`, `index` the account index (default 0), and `blockchain` picks one chain of that family (default: all of them, which must agree). The rule never moves on to another family by itself: when the rule applies, an owner choice whose family the wallet lacks is a `ValueError`, and a refused account (below) is never replaced by the next family.

| Wallet | Owner | Notes |
| --- | --- | --- |
| EVM wallet (one or more EVM chains) | EVM account 0 | One address on every EVM chain, so one owner. |
| EVM plus Solana (and others) | EVM account 0 | The Solana account shields into the EVM owner's balance. |
| Solana only | Solana account 0 | |
| Tron (no EVM, no Solana) | Tron account 0 | |
| Bitcoin only | none | Refused: `ConfidentialSwapError` `CONFIDENTIAL_OWNER_UNSUPPORTED`. Bitcoin cannot sign for a private balance. Add an EVM, Solana or Tron wallet as the owner; Bitcoin shields are also blocked for now (quote signature issue). |
| EVM 7702 gasless, Solana gasless | EVM or Solana account 0, as above | Allowed: the address is the key it signs with. |
| ERC-4337 or Safe smart account, Tron gas-free | none | Refused as owner with `CONFIDENTIAL_OWNER_UNSUPPORTED` (the address is a contract, not the signing key), and the rule does not fall back to another family by itself. Register the plain EVM or Tron wallet of the same seed and set `owner` to it. The smart or gas-free account can still shield into that owner's balance. |

#### What each protocol instance does

The protocol of the owner account works as usual: it signs in, spends, swaps, withdraws and sends privately. The protocol of any other account (another chain, a Bitcoin or smart account, or no account) shields into the owner's balance, shows the owner's private address and balance, and refuses sign-in and spends with `ConfidentialSwapError` `CONFIDENTIAL_NOT_OWNER`, before any request. The message names the account to use, e.g. "EVM account 0 on 'ethereum'".

| Method | Owner account | Any other account |
| --- | --- | --- |
| `getConfidentialAccountId()` | owner id | owner id (also with no account bound) |
| shield: `swidge` / `quoteSwidge` with `toConfidentialBalance`, `createShieldDeposit` | into the owner's balance | into the owner's balance; the deposit is sent from this account |
| `getConfidentialBalances()`, `waitForConfidentialSettlement()` | with its own session | with the owner's session, if the owner account signed in in this process with the same `baseUrl` and `apiKey`; else `CONFIDENTIAL_SESSION_REQUIRED`, naming the owner account. With `cacheSession: false`, `CONFIDENTIAL_NOT_OWNER` (it cannot sign) |
| `getSwidgeStatus()`, `waitForCompletion()` of a shield or spend | with its own session | with the owner's session, under the same rule as a balance read; it never signs. Without one, `ConfidentialStatusUnavailableError` (`sessionSent: false`), naming the owner account |
| `authenticateConfidentialBalance()` | signs in | `CONFIDENTIAL_NOT_OWNER`, nothing signed |
| spend: withdraw, private swap, private send (`fromConfidentialBalance`) | signs one intent | `CONFIDENTIAL_NOT_OWNER`, before any request |

Merging a second balance, and shielding from another chain into the owner's balance:

<!-- example: examples/private-balance.js -->
```js
import NearIntentsSwidgeProtocol from '@defuse-protocol/wdk-protocol-swidge-near-intents'

const SOL_USDT = 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB' // USDT on Solana

// 'wdk', 'owner' and 'otherBalances' come from walletCreated, walletLaunched or walletRestored
// (examples/choose-owner.js).

// Merges another private balance of the wallet (an entry of otherBalances) into the
// owner's: one private send per token, signed by the account that owns that balance.
export async function mergeIntoOwner (wdk, owner, other) {
  const from = new NearIntentsSwidgeProtocol(await wdk.getAccount(other.blockchain, other.index), { apiKey: process.env.NEAR_INTENTS_API_KEY })
  const ownerAccount = await wdk.getAccount(owner.blockchain, owner.index)
  // The owner's checksummed address (EVM, Tron) or, for a Solana owner, its owner id.
  const recipient = owner.family === 'solana' ? owner.accountId : await ownerAccount.getAddress()

  const sends = []
  for (const { token, amount } of other.balances.filter(({ amount }) => amount > 0n)) {
    sends.push(await from.swidge({ fromConfidentialBalance: true, toConfidentialBalance: true, fromToken: token, toToken: token, recipient, fromTokenAmount: amount }))
  }
  return sends
}

// The owner account signs in once; the Solana account then shows the same private
// address and balance, and quotes a move of its USDT into that balance. Only the owner account
// spends: a spend from the Solana protocol throws CONFIDENTIAL_NOT_OWNER.
export async function moveToPrivateFromSolana (wdk, owner, amount) {
  const ownerProtocol = (await wdk.getAccount(owner.blockchain, owner.index)).getSwidgeProtocol('near-intents')
  const solana = (await wdk.getAccount('solana', 0)).getSwidgeProtocol('near-intents')

  await ownerProtocol.ensureConfidentialSession() // a wallet message signature, no transaction

  const privateAddress = await solana.getConfidentialAccountId() // the owner id, on every chain
  const balances = await solana.getConfidentialBalances() // read with the owner's session
  const quote = await solana.quoteSwidge({ fromToken: SOL_USDT, toToken: SOL_USDT, fromTokenAmount: amount, toConfidentialBalance: true })
  // solana.swidge(...) with the same options sends the deposit from the Solana account.

  return { privateAddress, balances, toTokenAmountMin: quote.toTokenAmountMin }
}
```

#### Locking the owner

The detail behind the rule. A record is needed because the default rule depends on the wallets you register (a Solana-only wallet that later adds an EVM wallet would get EVM account 0 as its default).

- **`ownerRecord`** is `{ version: 1, family, index, accountId }`: JSON-safe public data, no token, no key. Keep it with your app's data (and in your backup if you have one). The module cannot keep it: WDK protocols are stateless and this one stores nothing between runs.
- **`stored`**: the wallet's account at the record's family and index must still derive the record's owner id; that owner is returned (`source: 'stored'`) and the rule is never applied again. Another id (another seed or wallet): `ConfidentialSwapError` `CONFIDENTIAL_OWNER_MISMATCH`, never a fallback. No registered wallet of that family: `ValueError`. The account can no longer own a balance: `CONFIDENTIAL_OWNER_UNSUPPORTED`. An `owner` passed with `stored` must name the same family and index, else `ValueError`.
- **Discovery** (no `stored`, `discover` not false) needs `config`, the protocol config with `apiKey` or `baseUrl` (else `ValueError`). Each candidate signs in through a protocol instance bound to its own account, and its balance is read. It never quotes, never spends and never retries a sign-in. If a sign-in or balance read fails, it throws that error and chooses nothing: no owner on partial data. The candidates stay signed in for this process (as `cacheSession` says), so a merge needs no new sign-in.
- **`source`**: `'stored'`, `'funds'` (discovery found funds; with several funded candidates the first in the candidate order wins and the others are in `otherBalances`, each with owner id, family, index, blockchain and balances), or `'rule'` (nothing funded, or `discover: false`).
- **Merging two balances**: a private send of each token from that balance to the owner (`mergeIntoOwner` above), signed by the account that owns that balance through a protocol instance without `owner`. Each send is a normal private send with all its checks (see [Private send](#private-send)). Ask the user first.
- **Migration from an old owner** (the per-chain balances of an earlier release, or after changing `owner` on purpose): the same as a merge. With a protocol bound to the old owner account and no `owner` setting, make a private send of each token to the new owner (`mergeIntoOwner` does it for an `otherBalances` entry). Use the new owner's EIP-55 checksummed address as `recipient` for an EVM owner.

Limits:

- Confidential, not anonymous. The owner id is the public address of the owner account (the "private address" is not a secret), and every move into the balance (a shield) and out of it (a withdraw) is a public transfer on its chain. 1Click sees every operation.
- The constructor checks the owner's format (lowercase id of its family, account index, no burn id), but it cannot know whether your app controls that id. Pass only the `owner` that `resolveConfidentialOwner` returned.
- Discovery only looks at account 0 of each family (and your `owner` choice). A balance under another account index is found only if you name it with `owner`.
- A non-owner instance reads the balance and the 1Click status of a shield or spend only with a session the owner account opened in the same process. It never signs for the owner.

Suggested wording for your users:

- One "Private balance" per wallet, not one per chain.
- Actions: "Move to private" (shield), "Swap privately" (private swap), "Withdraw to any chain" (withdraw), "Send privately" (private send).
- Call the owner id the "private address". Say that it is shared with whoever you send to, and that moves in and out are visible on the chains.

### Shield

A shield moves funds from a chain into the NEAR Confidential Balance. It is one hop: one 1Click quote and one deposit. Two ways:

- From the account's own chain: `swidge({ fromToken, toToken, fromTokenAmount, toConfidentialBalance: true })` (and `quoteSwidge` with the same options for a dry quote). The deposit is a normal send from the bound account, with every check of a swidge: balance before the live quote, balance and gas after it, one quote one send. `toToken` is the asset the balance holds (often the same as `fromToken`), on `toChain` (default: the source chain).
- From another account of your app, or any wallet: `createShieldDeposit({ fromChain, fromToken, toToken, fromTokenAmount, refundAddress })` returns a live deposit address, the exact `amountIn`, the token (`fromToken`, `fromTokenAddress`) and an `id`. The other account pays it with its own send, for example `tronAccount.transfer(...)`. The bound account is still the owner: it signs nothing and sends nothing, and a read-only account works. Pay each deposit address once.

Rules:

- The quote is `EXACT_INPUT` into `CONFIDENTIAL_INTENTS`, with the owner id as recipient. The amount is `fromTokenAmount`, or `useMaxAmount: true` on `quoteSwidge` and `swidge` (the max. send of `fromToken`, with the usual gas reserve). `toTokenAmount`, `FLEX_INPUT`, `confidential: false` or a `recipient` other than the owner id throw `ValueError`.
- It needs a partner key path: `apiKey` or `baseUrl`. Keyless setups throw `ConfidentialSwapError` `CONFIDENTIAL_AUTHENTICATION_REQUIRED`, and a `quoteProvider` throws `CONFIDENTIAL_QUOTE_PROVIDER_UNSUPPORTED` (the session token never leaves the module). Both before any request.
- When the account has a session (renewed silently near its expiry), the quote carries it as `Authorization: Bearer`. If 1Click answers that user authentication is required, you get `ConfidentialSwapError` `CONFIDENTIAL_SESSION_REQUIRED` (or `CONFIDENTIAL_SESSION_EXPIRED` if it refused the session) with `reauth`: call `ensureConfidentialSession()` and quote again. A dry quote is asked once more after a silent renewal; a live quote never is.
- Read `getConfidentialBalances()` before a shield, then confirm it with `waitForConfidentialSettlement(result, { before })`; with the owner signed in, `getSwidgeStatus(result.id)` also shows its 1Click status (see [Confirming a shield or spend](#confirming-a-shield-or-spend)).
- Bitcoin is refused like any Bitcoin quote today (the quote signature does not verify), before anything is sent.
- Public: the deposit, its amount and its time are public on the source chain, and so is the transfer into the balance on `intents.near`, which names the owner id. A shield hides what you do later inside the balance, not the shield itself. Fees come from the quote's `fees`.

<!-- example: examples/shield.js -->
```js
const USDT = '0xdAC17F958D2ee523a2206206994597C13D831ec7' // USDT on Ethereum
const TRON_USDT = 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t' // USDT on Tron

// Shields USDT from the account's own chain into its NEAR Confidential Balance.
// The deposit is a normal token transfer with the usual balance checks. Needs a partner key.
export async function shieldUsdt (nearIntents, amount) {
  // Sign in first: the quote carries the session, and the balance reads need it.
  await nearIntents.ensureConfidentialSession()
  const before = await nearIntents.getConfidentialBalances()

  const result = await nearIntents.swidge({ fromToken: USDT, toToken: USDT, fromTokenAmount: amount, toConfidentialBalance: true })

  // The balance confirms the shield. Only reads, never resends.
  const { status, balances } = await nearIntents.waitForConfidentialSettlement(result, { before })
  return { status, balances } // 'SETTLED' once credited, else 'TIMEOUT'
}

// Another account of your app pays the shield: here its Tron account sends USDT to
// the deposit address. The NEAR Confidential Balance belongs to the account behind nearIntents,
// which only signs in to read its balance. Pay the deposit address once.
export async function shieldFromTron (nearIntents, tronAccount, amount) {
  await nearIntents.ensureConfidentialSession()
  const before = await nearIntents.getConfidentialBalances()

  const deposit = await nearIntents.createShieldDeposit({
    fromChain: 'tron',
    fromToken: TRON_USDT,
    toToken: TRON_USDT,
    fromTokenAmount: amount,
    refundAddress: await tronAccount.getAddress()
  })

  await tronAccount.transfer({ token: deposit.fromTokenAddress, recipient: deposit.depositAddress, amount: deposit.amountIn })
  return nearIntents.waitForConfidentialSettlement(deposit, { before })
}
```

### Spend: withdraw, private swap and private send

Spending takes funds out of the NEAR Confidential Balance with a signed intent instead of a chain transaction. It is an option of `quoteSwidge` and `swidge`:

- Withdraw to any wallet and chain: `swidge({ fromConfidentialBalance: true, fromToken, toToken, toChain, recipient, fromTokenAmount })`. `toChain` and `recipient` are required. Use the same asset for a plain withdraw, or another one to swap on the way out.
- Private swap inside the balance: `swidge({ fromConfidentialBalance: true, toConfidentialBalance: true, fromToken, toToken, fromTokenAmount })`. The output stays in the balance.
- Private send to another owner: the same, with `toToken` equal to `fromToken` and `recipient` the other owner's id (see Private send).
- `fromToken` is the 1Click asset id the balance reports in `getConfidentialBalances()`, for example `nep141:usdt.tether-token.near`. For a private swap, `toToken` is an asset id too, or a token on `toChain`.
- Amount, exactly one of: `fromTokenAmount` (exact-in), `toTokenAmount` (exact-out: the output you want; the quote's `fromTokenAmount` is what the balance pays, and anything 1Click does not need is refunded into the balance), or on `swidge` `useMaxAmount: true` (the whole balance of `fromToken`; there is no gas to keep back). `minAmountOut` works as for any swap. `FLEX_INPUT` is refused: the module signs only the exact quoted input.

What `swidge` does, in order, each request once (never retried):

1. Reads the balance fresh (it needs a session valid for 10 minutes, renewed silently if it can be: call `ensureConfidentialSession()` first; without one it throws `CONFIDENTIAL_SESSION_REQUIRED` or `CONFIDENTIAL_SESSION_EXPIRED` with `reauth`, nothing quoted or signed). If the 1Click token list is not cached yet (`tokenCacheTtlMs`), it is read first (`GET /v0/tokens`, as on the first spend), to resolve the tokens. If the balance holds less than `fromTokenAmount` (exact-out and max.: none of `fromToken`), it throws `SwidgeError` `INSUFFICIENT_TOKEN_BALANCE` and asks for no quote. A max. spend takes the amount held.
2. Asks for one live quote, with deposit and refunds in the balance (`CONFIDENTIAL_INTENTS`), and checks it like any quote (signature, echoed request, amounts, deadline, age, fee caps, `minAmountOut`). Exact-out: if the balance read holds less than the quoted input, it throws `INSUFFICIENT_TOKEN_BALANCE` and signs nothing. It marks the deposit address used: it is never used again in this process.
3. Asks 1Click for the intent (`POST /v0/generate-intent`) and checks it before anything is signed: exactly one `transfer` of exactly the quoted input, from the balance (`imt:` token of the asset), to the quote's deposit address, signed by this owner, for `intents.near` or `intents.far` (or your `verifyingContracts`), with a strict RFC 3339 UTC deadline that is ahead, not after the quote's and at most `maxIntentLifetimeMs` (96 hours) away, a versioned nonce whose deadline is not after the payload's, and no memo (an empty memo is accepted). The raw string must be exactly one JSON object, with no repeated key in any object and no `\u` escape. Anything else throws `ConfidentialSwapError` `CONFIDENTIAL_INTENT_REJECTED` and nothing is signed.
4. Checks the quote age against `maxQuoteAgeMs` again, then signs the exact payload string with `account.sign(payload)` and submits it (`POST /v0/submit-intent`).

The intent deadline is long. 1Click writes the quote deadline into the intent it generates, and for a spend that is the requested deadline (`deadlineMs`, 30 minutes) plus 72 hours (seen on mainnet, 2026-12-17). No request field shortens it. So a signed intent can be executed by 1Click until its deadline, about 72 hours, but only as the quoted swap: the quoted input to the quote's deposit address, the output to the quote's recipient, a refund to the quote's `refundTo` (your balance), and no less than the quoted `minAmountOut`. The intent deadline does not protect the price: `maxQuoteAgeMs` (default 2 minutes) does, because the module refuses to sign once the quote is older than that. Set it lower for tighter pricing.

The result has the deposit address as `id`, no `hash`, `transactions: []`, `hashType: 'intent'`, `intentHash`, and `confidentialBalanceBefore` (the amounts of both tokens in the read of step 1). Confirm it with `waitForConfidentialSettlement(result)`; with the owner signed in, `getSwidgeStatus(result.id)` is a second check (see [Confirming a shield or spend](#confirming-a-shield-or-spend)). There is no network fee for the account (`networkFeeMode: 'sponsored'`). `quoteSwidge` with the same options is a preview: it needs no session, reads no balance and signs nothing (so it refuses `useMaxAmount`: quote the amount `getConfidentialBalances()` shows).

If 1Click rejects the signed intent before publishing it (HTTP 400, 401 or 422; on mainnet, HTTP 400 `Signed intent simulation failed`), you get `ConfidentialSwapError` `CONFIDENTIAL_SUBMIT_REJECTED` with `outcome: 'rejected'`, the 1Click `status`, `apiMessage` and `correlationId`: the intent was not executed and will not execute, nothing was spent, and it is safe to get a new quote (this one stays marked used). `waitForConfidentialSettlement(error)` confirms it with one balance read and returns `NOT_EXECUTED` at once. `error.rejectedBy` tells who refused: `'intent'` (HTTP 400 or 422, the intent itself) or `'auth'` (HTTP 401: 1Click refused the API key or session, so it did not accept the intent). With `'auth'`, fix the API key or session (behind a proxy `baseUrl`, the proxy's credentials) before you quote again: a new quote fails the same way until then.

If the submission fails in any other way (a 5xx, a timeout, a network error, a malformed answer, any other status), you get `ProviderError` `INTENT_OUTCOME_UNKNOWN` with `outcome: 'unknown'`, `id`, `depositAddress`, `intentDeadline`, `correlationId`, `support` and `supportText()`: the intent may have been executed, or may still be until `intentDeadline`, so check again before you spend again (see [When something is uncertain](#when-something-is-uncertain)). A 5xx is never read as a rejection.

Both errors carry the spend's `quoteResponse` and `confidentialBalanceBefore`, so you can pass the error itself to `waitForConfidentialSettlement(error)`, as the withdraw example below does: `SETTLED` means the spend executed; `TIMEOUT` means it was not seen yet and can still execute until `error.intentDeadline`; `NOT_EXECUTED` (rejected errors only) means nothing moved.

One spend at a time per balance: while a spend of this owner is in progress in the process, a second `swidge` with `fromConfidentialBalance` throws `SwidgeError` `SPEND_IN_PROGRESS` before any request. Wait for the first, read the balance, then try again.

Rules: `FLEX_INPUT` and `confidential: false` throw `ValueError`; `fromChain` and `refundAddress` do not apply; with `toConfidentialBalance`, a `recipient` must be unset or an owner id (see Private send). Like a shield, a spend needs `apiKey` or `baseUrl`, and is refused keyless or with a `quoteProvider`. What is public: a withdraw's payout on the destination chain and the release from the treasury on `intents.near`. A private swap sends no chain transaction.

<!-- example: examples/withdraw.js -->
```js
import {
  ConfidentialSwapError,
  ConfidentialSwapErrorReason,
  NearIntentsErrorReason,
  ProviderError
} from '@defuse-protocol/wdk-protocol-swidge-near-intents'

const BALANCE_USDT = 'nep141:usdt.tether-token.near' // USDT as getConfidentialBalances() reports it
const ARB_USDT0 = '0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9' // USDT0 on Arbitrum

// Withdraws USDT from the NEAR Confidential Balance to any wallet, here as USDT0 on
// Arbitrum. The account signs one intent (a wallet message signature) and sends no transaction.
export async function withdrawUsdt (nearIntents, recipient, amount) {
  await nearIntents.ensureConfidentialSession() // the balance is read before the quote

  const options = { fromConfidentialBalance: true, fromToken: BALANCE_USDT, toToken: ARB_USDT0, toChain: 'arbitrum', fromTokenAmount: amount, recipient }
  const preview = await nearIntents.quoteSwidge(options) // dry: nothing is read, signed or sent
  console.log('The recipient gets at least', preview.toTokenAmountMin)

  try {
    const result = await nearIntents.swidge(options)
    // The debit of the balance confirms the spend (getSwidgeStatus is a second check).
    return await nearIntents.waitForConfidentialSettlement(result)
  } catch (error) {
    // Rejected by 1Click before publishing: not executed, nothing spent. A new quote is safe, but
    // with error.rejectedBy 'auth' (HTTP 401) fix the API key or session first.
    if (error instanceof ConfidentialSwapError && error.reason === ConfidentialSwapErrorReason.SUBMIT_REJECTED) {
      return await nearIntents.waitForConfidentialSettlement(error) // 'NOT_EXECUTED' after one read
    }
    // Uncertain: the signed intent may still execute until error.intentDeadline. Do not spend
    // again before the balance shows whether it did; the error carries the quote for the check.
    if (error instanceof ProviderError && error.reason === NearIntentsErrorReason.INTENT_OUTCOME_UNKNOWN) {
      const outcome = await nearIntents.waitForConfidentialSettlement(error, { timeoutMs: 600_000 })
      if (outcome.status !== 'TIMEOUT') return outcome
      // Still unresolved: the user opens a ticket at error.support.url with this text.
      return { ...outcome, ticket: { url: error.support.url, text: error.supportText() } }
    }
    throw error
  }
}
```

<!-- example: examples/private-swap.js -->
```js
const BALANCE_USDT = 'nep141:usdt.tether-token.near' // USDT on NEAR
const BALANCE_USDC = 'nep141:17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1' // USDC on NEAR

// Swaps USDT to USDC inside the NEAR Confidential Balance: one signed intent, no
// transaction, nothing leaves the balance. Refunds also go back into the balance.
export async function swapPrivately (nearIntents, amount) {
  await nearIntents.ensureConfidentialSession()

  const result = await nearIntents.swidge({
    fromConfidentialBalance: true,
    toConfidentialBalance: true,
    fromToken: BALANCE_USDT,
    toToken: BALANCE_USDC,
    fromTokenAmount: amount
  })
  // The balance confirms the spend: settled once USDT is debited and USDC credited.
  return nearIntents.waitForConfidentialSettlement(result)
}
```

### Private send

A private send moves a token from this account's NEAR Confidential Balance into another owner's: `swidge({ fromConfidentialBalance: true, toConfidentialBalance: true, fromToken, toToken: fromToken, recipient, fromTokenAmount })`. It works like a private swap: one live quote, one checked intent, one signature, no transaction.

- A wrong owner id loses the funds. Nobody can undo a private send, and funds sent to an id nobody signs for stay there for good.
- `recipient` is the other owner's id, the value their own `getConfidentialAccountId()` returns: `0x` and 40 hex characters for an EVM or Tron owner, 64 lowercase hex characters for a Solana owner. A Tron owner may also give their Tron `T...` address: the module reads it as their `0x` owner id. A Solana base58 address, a NEAR account name or a wrong checksum throws `ValueError` before any request.
- A Tron `T...` address carries its own checksum, so it needs no EIP-55 form and no `allowUnchecksummedRecipient`. A `T...` address with a wrong checksum throws `ValueError`.
- A `0x` id must carry its EIP-55 checksum (mixed case, as EVM wallets show addresses). A `0x` id in lowercase or uppercase has no checksum, so a typo in it cannot be detected: it throws `ValueError` unless you set `allowUnchecksummedRecipient: true`, after the recipient has confirmed the id. `getConfidentialAccountId()` returns lowercase, so ask the recipient for the checksummed form, or confirm the id with them first. A Solana id has no checksum either: check it with the recipient.
- The zero address or key, burn addresses such as `0x...dEaD`, precompiles and ids of one repeated digit throw `ValueError`, also with `allowUnchecksummedRecipient`.
- The module cannot tell whether anyone controls an owner id, or whether it is a contract or a smart account. A smart account (for example an ERC-4337 or Safe address) can never sign for a NEAR Confidential Balance, and neither can a token contract. The recipient must already own that NEAR Confidential Balance id: it belongs to the wallet that signs for it.
- The token stays the same: `toToken` must equal `fromToken`. Sending to your own id needs another token (a private swap); the same token into your own balance is refused as a no-op.
- What it reveals: the amounts and timing of every shield are public, so a private send hides only the move inside the balance. It is only as private as 1Click: 1Click sees the sender, the recipient, the token and the amount.

<!-- example: examples/private-send.js -->
```js
const BALANCE_USDT = 'nep141:usdt.tether-token.near' // USDT as getConfidentialBalances() reports it

// Sends USDT from this account's NEAR Confidential Balance into another owner's.
// 'recipientId' is the recipient's owner id: '0x...' with its EIP-55 checksum (EVM or Tron
// owner) or 64 hex characters (Solana owner), not a chain address. A wrong id loses the funds:
// confirm it with the recipient. One signed intent, no transaction; the token stays the same.
export async function sendPrivately (nearIntents, recipientId, amount) {
  await nearIntents.ensureConfidentialSession() // the balance is read before the quote

  const result = await nearIntents.swidge({
    fromConfidentialBalance: true,
    toConfidentialBalance: true,
    fromToken: BALANCE_USDT,
    toToken: BALANCE_USDT,
    fromTokenAmount: amount,
    recipient: recipientId
  })

  // The balance confirms the spend: settled once your balance is debited.
  return nearIntents.waitForConfidentialSettlement(result)
}
```

### Confirming a shield or spend

There are two independent checks for shields and spends.

The 1Click status: `GET /v0/status` answers a confidential deposit address only when the owner's session goes as `Authorization: Bearer` next to the partner key in `X-API-Key`. Without the session it answers 404. This was observed live on mainnet on 2026-12-17 (13 settled shields and spends answered `SUCCESS`) and is not in the 1Click OpenAPI. `getSwidgeStatus` and `waitForCompletion` send the account's valid session for a shield or spend quoted in this process (or with `confidential: true`). They never sign a new session for this. Public swaps never carry the session.

The balance, which the module relies on: `waitForConfidentialSettlement` compares the owner's NEAR Confidential Balance with the read from before the operation.

```text
waitForConfidentialSettlement(result, { before?, intervalMs?, timeoutMs?, signal? })
  -> Promise<{ status: 'SETTLED' | 'TIMEOUT' | 'NOT_EXECUTED', operation, id, debit?, credit?, balances, reads, support? }>
```

- `result` is the `swidge` result of the shield or spend, or the `createShieldDeposit` result. The module reads from its verified quote what must change, and checks that it belongs to the owner (`confidentialBalance.owner`, else the bound account).
- `before` is the balance read before the operation. A spend result carries it (`confidentialBalanceBefore`); for a shield, call `getConfidentialBalances()` before `swidge` or the payment and pass it, else `ValueError`.
- It reads the balance every `intervalMs` (5 s) until the change shows, or until `timeoutMs` (1 hour). `SETTLED` means: a shield credited at least the quoted `toTokenAmountMin`; a private swap debited the quoted input of `fromToken` and credited at least `toTokenAmountMin` of `toToken`; a withdraw or private send debited the quoted input (exact-out: any debit, since the unused input is refunded). On-chain arrival of a withdraw, or the other owner's credit, is yours to check.
- `TIMEOUT` returns the last read, with `support` and `supportText()`: the operation may still be pending, refunded or failed (see [When something is uncertain](#when-something-is-uncertain)). Nothing is ever resent: the method only reads. Transient 1Click errors (network, timeout, 429, 5xx) are retried with backoff and polled through; a malformed answer is thrown at once. The wait never signs: a session that nears its expiry, or that 1Click refuses once, is renewed with its refresh token; if it cannot be, the wait stops with `ConfidentialSwapError` `CONFIDENTIAL_SESSION_EXPIRED` (or `CONFIDENTIAL_SESSION_REQUIRED`) with `reauth`, `progress` (the last observation) and `resume` (call `ensureConfidentialSession()`, then the same call again); a sign-in during the wait is picked up. With `cacheSession: false`, the wait signs one session for all its reads. `signal` aborts with `WaitAbortedError`, also during a read in flight.
- For the error of a spend 1Click rejected (`CONFIDENTIAL_SUBMIT_REJECTED`), one read decides: if the spend's tokens did not move, `NOT_EXECUTED` at once. If they moved (which should not happen), the outcome has `unexpectedAfterRejection: true` and the support path, and the wait goes on as usual.
- Other moves of the same tokens in the meantime blur the comparison: avoid running two operations on one token at once.
- `getSwidgeStatus(id)` for a shield or spend throws `ConfidentialStatusUnavailableError`, a `NoSuchElementError`, when 1Click gives no status. With `sessionSent: false`, the account has no session on this instance that can be had without a signature (another `baseUrl` or `apiKey`, signed out, or not renewable): the error has `reauth`, call `ensureConfidentialSession()` on that account and ask again, or use this method. With `sessionSent: true`, 1Click answered 404 or 403 with the session (use this method), or refused it with 401 even renewed (the session is dropped; `reauth` set). `waitForCompletion` throws it at once, without the not-found grace.
- The status does not end this wait early: the balance alone decides.

### Not supported: moving to a public NEAR Intents balance

The module does not move funds from the NEAR Confidential Balance into a public NEAR Intents balance (1Click recipient type `INTENTS`). The option `toIntentsBalance: true` throws `ValueError` before any request. The reason: the NEAR Intents Agent API refuses moves from a confidential balance back to the public balance, and 1Click has not confirmed that it keeps this route for partners. Withdraw to an address on a chain instead.

### Bridge style: USDT from chain A to chain B

Two ways to move USDT from one chain to another, both with `swidge`:

- Option A, the default recommendation: one confidential swap, `swidge({ fromToken, toToken, toChain, recipient, fromTokenAmount, confidential: true })`. One quote, one deposit, no sign-in and no intent. It ships today and works without a NEAR Confidential Balance. The deposit on chain A and the payout on chain B are public and close in time and amount, so an observer can often pair them.
- Option B, through the NEAR Confidential Balance: shield on chain A (`toConfidentialBalance: true`), and later withdraw on chain B (`fromConfidentialBalance: true`). The funds wait in the balance, so the payout can come at another time, in other amounts and to another chain, which makes the pairing harder. What it costs you extra: the fees of a second quote, a sign-in message and an intent signed with the owner account, and the owner id named on `intents.near` by the shield. The deposit and the payout are still public.

Use option A unless the time gap is worth those extras. Fees: the quote shows them, for each quote.

<!-- example: examples/bridge.js -->
```js
const ETH_USDT = '0xdAC17F958D2ee523a2206206994597C13D831ec7' // USDT on Ethereum (chain A)
const ARB_USDT0 = '0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9' // USDT0 on Arbitrum (chain B)
const BALANCE_ETH_USDT = 'nep141:eth-0xdac17f958d2ee523a2206206994597c13d831ec7.omft.near' // USDT on Ethereum, as the balance holds it after the shield

// Option A, the default: one confidential swap from Ethereum to Arbitrum. One quote, one deposit,
// no sign-in. The deposit and the payout are public, close in time and amount.
export async function bridgeNow (nearIntents, recipient, amount) {
  const result = await nearIntents.swidge({
    fromToken: ETH_USDT,
    toToken: ARB_USDT0,
    toChain: 'arbitrum',
    fromTokenAmount: amount,
    recipient,
    confidential: true
  })
  return nearIntents.waitForCompletion(result.id)
}

// Option B, step 1: shield USDT on Ethereum into the NEAR Confidential Balance.
export async function shieldOnEthereum (nearIntents, amount) {
  await nearIntents.ensureConfidentialSession()
  const before = await nearIntents.getConfidentialBalances()

  const result = await nearIntents.swidge({ fromToken: ETH_USDT, toToken: ETH_USDT, fromTokenAmount: amount, toConfidentialBalance: true })
  return nearIntents.waitForConfidentialSettlement(result, { before }) // the balance confirms the shield
}

// Option B, step 2, later and in any amount: withdraw from the balance to
// Arbitrum. Costs the fees of a second quote and one more signed intent.
export async function withdrawOnArbitrum (nearIntents, recipient, amount) {
  await nearIntents.ensureConfidentialSession()

  const result = await nearIntents.swidge({
    fromConfidentialBalance: true,
    fromToken: BALANCE_ETH_USDT,
    toToken: ARB_USDT0,
    toChain: 'arbitrum',
    fromTokenAmount: amount,
    recipient
  })
  return nearIntents.waitForConfidentialSettlement(result) // debited; arrival on Arbitrum is on-chain
}
```

## Fees and caps

Every quote and result lists its fees in `fees`: `network` (the deposit's network fee, estimated by the wallet), `protocol` (the 1Click withdrawal fee) and `affiliate` (each of your app fees). See [Fees](https://docs.near-intents.org/resources/fees) for NEAR Intents fees.

App fees may total at most 475 bps keyless and 500 bps with a key (`apiKey`, `baseUrl` or `quoteProvider`; a custom `fetch` alone is keyless). The module rejects a higher total before any request.

Fee caps: `maxNetworkFeeBps` and `maxProtocolFeeBps` (config or per `swidge` call) throw `MaximumFeeExceededError` when a fee is above the cap. No cap is set by default.

## Errors

| Error | When | What to do |
|---|---|---|
| `ValueError` | Invalid options, address, token id or config | Fix the input |
| `OneClickRequestError` (a `ValueError`) | 1Click rejected the request: pair, amount too low (for example the Tron $100 minimum), recipient, app fees above the cap, a source that needs memo deposits (`Incorrect depositMode`, not supported) | Show the message. It has `status`, `apiMessage` (1Click's raw text), `correlationId`. |
| `InvalidTokenError` | Token not listed by 1Click on that chain | Use `getSupportedTokens()` |
| `AccountRequiredError` | `swidge` without an account that can send | Use a full account |
| `ReadOnlyAccountRequiredError` (an `AccountRequiredError`) | Quote without account and without `refundAddress`; `getMaxSwidgeAmount` or `useMaxAmount` without an account | Pass `refundAddress`, or bind an account |
| `SwidgeError` | `INSUFFICIENT_BALANCE`, `INSUFFICIENT_TOKEN_BALANCE` (from the balance checks, or a wallet balance error during the fee estimate or the send, kept as `cause`; for a spend, the NEAR Confidential Balance holds less than the amount), `COULD_NOT_MET_THRESHOLD` | Fund the wallet, or lower the amount or `minAmountOut` |
| `SwidgeError` `POLICY_VIOLATION` | A wallet policy (`@tetherto/wdk-policies`) denied a wallet call; the `PolicyViolationError` is the `cause` | Show the policy message (`error.cause.message`) |
| `SwidgeError` `ACCOUNT_DISPOSED` | `quoteSwidge` or `getMaxSwidgeAmount` with a disposed account; the wallet's `DisposalError` is the `cause` | Use a live account |
| `SwidgeError` `NETWORK_FEE_ESTIMATE_FAILED` | The wallet failed the fee estimate with a `TransactionError` or `TransferError` (`cause`). Nothing was sent. | Retry, or check the wallet |
| `SwidgeError` `DEPOSIT_SEND_FAILED` | The wallet refused the deposit with a `TransactionError` or `TransferError` (`cause`): the deposit was not made. Has `id` and `depositAddress`. | Get a new quote |
| `ProviderError` `BALANCE_READ_FAILED`, `NETWORK_FEE_ESTIMATE_FAILED`, `CHAIN_ID_READ_FAILED` | The wallet failed to read a balance, estimate the fee or (EVM) return its chain id with an untyped error (`cause`), or returned no fee estimate. Nothing was sent. | Retry, check the wallet's RPC, or set `fromChain` |
| `ProviderError` `DEPOSIT_OUTCOME_UNKNOWN` | The wallet's send failed with an error that does not say whether the deposit was broadcast, for example a timeout, or with a frozen error that cannot carry `id` (`cause`). Has `id` and `depositAddress`. | Check `getSwidgeStatus(error.id)` before a new swap; it has `outcome: 'unknown'`, `support` and `supportText()` (see [When something is uncertain](#when-something-is-uncertain)) |
| `ProviderError` `UNSUPPORTED_CHAIN`, `UNSUPPORTED_TOKEN` | `getSupportedTokens`: a chain filter or `fromToken` that 1Click does not list (the `ValueError` or `InvalidTokenError` is the `cause`) | Fix the filter |
| `MaximumFeeExceededError` | Fee above a cap, a capped fee that cannot be priced, or a `maxNetworkFeeBps` cap with no network fee estimate from the wallet | Retry later or raise the cap |
| `QuoteVerificationError` | Bad signature (today: every quote with Bitcoin on either side, and `(DEPRECATED)` assets), mismatch, bad deposit address | Do not retry blindly. Report the `correlationId`. |
| `QuoteExpiredError` | `QUOTE_EXPIRED` or `QUOTE_STALE` | Get a new quote |
| `QuoteAlreadyUsedError` | Second send to one deposit address | Get a new quote |
| `ConfidentialSwapError` | 1Click refused a confidential quote | Add a 1Click partner key, or ask the user and use `confidential: false` |
| `ConfidentialSwapError` `CONFIDENTIAL_SESSION_REQUIRED`, `CONFIDENTIAL_SESSION_EXPIRED` | A balance read, a spend, a wait or a shield or spend quote when no NEAR Confidential Balance session can be had without a signature: none, refresh token expired or refused, or 1Click refused the access token even renewed. Has `reauth` (the account that signs); a wait also `progress` and `resume`. Nothing was signed. | Call `ensureConfidentialSession()` on the `reauth` account, then retry (see [Keeping the user signed in](#keeping-the-user-signed-in)) |
| `ConfidentialSwapError` `CONFIDENTIAL_AUTHENTICATION_REQUIRED`, `CONFIDENTIAL_QUOTE_PROVIDER_UNSUPPORTED` | A shield (`toConfidentialBalance`, `createShieldDeposit`) or a spend (`fromConfidentialBalance`) without `apiKey` or `baseUrl`, or with a `quoteProvider`. No request was sent. | Configure `apiKey` or a `baseUrl` proxy |
| `ConfidentialSwapError` `CONFIDENTIAL_AUTH_REJECTED` | 1Click refused the signed sign-in (`signature verification failed`, `invalid salt`, `invalid nonce`, `timestamp validation failed`); the 1Click error is the `cause`. 1Click reports any rejection by `intents.near` as `signature verification failed`: a stale nonce salt, or a signer the contract does not know or has locked. | Sign in again (the salt is read anew), check `nonceSalt` if you set it and the device clock; report the `correlationId` |
| `ProviderError` `NONCE_SALT_READ_FAILED` | A sign-in could not read the current salt of `intents.near` from any NEAR RPC of `nearRpcUrl` (the message lists the origin of each url tried and each HTTP status or failure; `cause` on a network error or timeout). Nothing was signed. | Retry, set `nearRpcUrl` to another NEAR RPC, or set `nonceSalt` |
| `ConfidentialSwapError` `CONFIDENTIAL_OWNER_UNSUPPORTED`, `UnsupportedOperationError` | The account cannot own a NEAR Confidential Balance (not EVM, Solana or Tron; or an ERC-4337, Tron gas-free or unknown gasless account, whose address is not its signing key), on the account itself or as the chosen account of `resolveConfidentialOwner`; or the wallet has no EVM, Solana or Tron wallet | Register the plain wallet the message names (same seed) and use it, or set `owner` to it (see [Choosing the owner](#choosing-the-owner)) |
| `ConfidentialSwapError` `CONFIDENTIAL_NOT_OWNER` | `confidentialBalance.owner` is set and this protocol's account is not the owner: a sign-in, a spend (withdraw, private swap, private send), or a balance read with `cacheSession: false`. The message names the owner account. Nothing was signed or sent. | Use the protocol of the owner account |
| `ProviderError` `OWNER_READ_FAILED` | `resolveConfidentialOwner`: the wallet failed to return the owner account's address (`cause`) | Retry, or check the wallet |
| `ConfidentialSwapError` `CONFIDENTIAL_OWNER_MISMATCH` | `resolveConfidentialOwner` with `stored`: the wallet's account at the record's family and index derives another owner id (another seed or wallet). Nothing was signed or sent. | Restore the wallet the owner was created with; never drop the record to pick a new owner while funds sit with the old one |
| `ConfidentialSwapError` `CONFIDENTIAL_INTENT_REJECTED` | A spend (`fromConfidentialBalance`): the intent 1Click generated is not exactly the expected transfer. Nothing was signed; the quote is marked used. | Do not retry blindly. Report the `correlationId`. |
| `ConfidentialSwapError` `CONFIDENTIAL_SUBMIT_REJECTED` | A spend: 1Click rejected the signed intent before publishing it (HTTP 400, 401 or 422, for example `Signed intent simulation failed`). `outcome: 'rejected'`: it was not executed and will not execute, nothing was spent. Has `rejectedBy` (`'auth'` for HTTP 401: the API key or session was refused; else `'intent'`), `status`, `apiMessage`, `correlationId`, `id`, `depositAddress`, `intentDeadline`, `quoteResponse` and `confidentialBalanceBefore`. | `'intent'`: get a new quote (it is safe). `'auth'`: fix the API key or session first. `waitForConfidentialSettlement(error)` confirms `NOT_EXECUTED` with one read. |
| `ProviderError` `INTENT_OUTCOME_UNKNOWN` | A spend: the submission of the signed intent failed without saying whether 1Click executed it (5xx, timeout, network error, any other status, malformed answer; `cause`). `outcome: 'unknown'`. Has `id`, `depositAddress`, `intentDeadline`, `correlationId`, `quoteResponse`, `confidentialBalanceBefore`, `support`, `supportText()`; 1Click may still execute it until `intentDeadline`. | Check again before a new spend (`waitForConfidentialSettlement(error)`, or `getSwidgeStatus` with the owner signed in); if still unresolved, open a ticket (see [When something is uncertain](#when-something-is-uncertain)) |
| `ProviderError` `INTENT_SIGN_FAILED` | The wallet failed to sign the sign-in message or a spend's intent, or returned a signature in an unexpected format (`cause`) | Retry, or check the wallet |
| `SwidgeError` `SPEND_IN_PROGRESS` | A spend while another spend of the same NEAR Confidential Balance is in progress in this process. Nothing was sent. | Wait for the first spend, read the balance, then try again |
| `OneClickApiError` (a `ProviderError`) | Network error, timeout, 401, 403, 429, 5xx, bad response | Retry later. It has `reason`, `status`, `correlationId`, and a body cut to 500 characters. |
| `ProviderError` `QUOTE_PROVIDER_ERROR` | Your `quoteProvider` threw | Check your backend |
| `NoSuchElementError` | `getSwidgeStatus`: 1Click does not know the id | Wait, or use `waitForCompletion` |
| `ConfidentialStatusUnavailableError` (a `NoSuchElementError`) | `getSwidgeStatus` or `waitForCompletion` for a shield or spend: 1Click gave no status (404 without the owner's session; 404, 403 or 401 with it). Has `id`, `sessionSent` and, when a sign-in would help, `reauth` (`waitForCompletion` also `progress` and `resume`). | With `reauth`: call `ensureConfidentialSession()` on that account and ask again. Either way, `waitForConfidentialSettlement(result)` |
| `TimeoutError` | `waitForCompletion` timed out. Has `support` and `supportText()`. | Check the status later; if still unresolved, open a ticket (see [When something is uncertain](#when-something-is-uncertain)) |
| `WaitAbortedError` | `waitForCompletion` or `waitForConfidentialSettlement`: its `signal` aborted (the signal's reason is the `cause`) | Nothing to do |
| `DisposalError` | `swidge` with a disposed account: checked before any request when the account has `disposed: true`, else the wallet's own error | Use a live account |

Every method throws only the errors its base `SwidgeProtocol` definition declares, or sub-classes of them. The NEAR Confidential Balance methods have no base definition; each declares its own errors in its JSDoc and in `types/`, as listed in the table above. A wallet error that the method declares (for example `ProviderError`, `MaximumFeeExceededError`, or `DisposalError` from `swidge`) passes through as the same instance; any other wallet error is mapped as in the table above, with the original as `cause`. When the deposit send fails, the error has `id` and `depositAddress`, so you can check `getSwidgeStatus(error.id)` before a new swap. Errors of the wallet, the provider and 1Click are always translated (or passed through when the method declares them); an argument of the wrong type (for example `null` where the types say a string) is a caller bug and is not checked at runtime. `quoteSwidge` returns a quote without the network fee when the wallet cannot simulate the deposit (a revert, a transaction or transfer error, a balance error), and throws any other estimate failure (see "Quotes before funding").

Error `reason` values (every reason the module sets itself is also in the exported enum `NearIntentsErrorReason`):

| Error | `reason` |
|---|---|
| `QuoteVerificationError` | `INVALID_SIGNATURE` (the quote is unsigned or its signature did not verify; nothing was sent), `QUOTE_MISMATCH`, `INVALID_RESPONSE`, `INVALID_DEPOSIT_ADDRESS` (enum `QuoteVerificationErrorReason`) |
| `ConfidentialSwapError` | `CONFIDENTIAL_AUTHENTICATION_REQUIRED`, `CONFIDENTIAL_FLEX_INPUT_UNSUPPORTED`, `CONFIDENTIAL_SESSION_REQUIRED`, `CONFIDENTIAL_SESSION_EXPIRED`, `CONFIDENTIAL_AUTH_REJECTED`, `CONFIDENTIAL_OWNER_UNSUPPORTED`, `CONFIDENTIAL_NOT_OWNER`, `CONFIDENTIAL_QUOTE_PROVIDER_UNSUPPORTED`, `CONFIDENTIAL_INTENT_REJECTED`, `CONFIDENTIAL_SUBMIT_REJECTED` (enum `ConfidentialSwapErrorReason`) |
| `QuoteExpiredError` | `QUOTE_EXPIRED`, `QUOTE_STALE` |
| `QuoteAlreadyUsedError` | `QUOTE_ALREADY_USED` |
| `OneClickApiError` | `NETWORK_ERROR`, `REQUEST_TIMEOUT`, `UNAUTHORIZED`, `FORBIDDEN`, `NOT_FOUND`, `RATE_LIMITED`, `INTERNAL_SERVER_ERROR`, `INVALID_RESPONSE` |
| `ProviderError` | `QUOTE_PROVIDER_ERROR` (your `quoteProvider` threw), `BALANCE_READ_FAILED`, `NETWORK_FEE_ESTIMATE_FAILED`, `CHAIN_ID_READ_FAILED`, `DEPOSIT_OUTCOME_UNKNOWN`, `UNSUPPORTED_CHAIN`, `UNSUPPORTED_TOKEN`, `INTENT_SIGN_FAILED`, `INTENT_OUTCOME_UNKNOWN`, `NONCE_SALT_READ_FAILED`, `OWNER_READ_FAILED` |
| `depositSubmitError` on a result | `MISSING_TX_HASH`, `NOT_A_CHAIN_TX_HASH`, or the `OneClickApiError` reason |
| `SwidgeError` | `INSUFFICIENT_BALANCE`, `INSUFFICIENT_TOKEN_BALANCE`, `COULD_NOT_MET_THRESHOLD` (the base library's spelling), `POLICY_VIOLATION`, `ACCOUNT_DISPOSED`, `NETWORK_FEE_ESTIMATE_FAILED`, `DEPOSIT_SEND_FAILED`, `SPEND_IN_PROGRESS` |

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
  if (error instanceof SwidgeError && error.reason === 'POLICY_VIOLATION') return `A wallet policy refused it: ${error.cause.message}`
  if (error instanceof ValueError) return `Check the swap details: ${error.message}`
  if (error instanceof ProviderError) return `NEAR Intents did not answer. Try again later (id: ${error.correlationId ?? 'none'}).`
  throw error // for example DisposalError from the wallet
}
```

## When something is uncertain

Some outcomes the module cannot settle on its own. Each of them carries a support path:

| What you get | When |
|---|---|
| `ProviderError` `INTENT_OUTCOME_UNKNOWN` (`outcome: 'unknown'`) | A spend's signed intent was submitted, and the answer was lost or was a 5xx: it may have executed, or may until `error.intentDeadline`. |
| `ProviderError` `DEPOSIT_OUTCOME_UNKNOWN`, or the wallet's own `ProviderError` from the deposit send (`outcome: 'unknown'`) | The deposit may have been broadcast. |
| A status with `status: 'failed'` | 1Click reports `FAILED`; 1Click handles failed swaps by hand. |
| `TimeoutError` from `waitForCompletion` | The swidge was not final in time. |
| `TIMEOUT` (or `unexpectedAfterRejection`) from `waitForConfidentialSettlement` | The balance did not show the change in time (or moved after a rejection). |

Each has `support` (`{ url, summary, ids }`) and `supportText()`, a plain ticket body. `support.url` is the `supportUrl` option, by default `https://near.com/support` (also exported as `NEAR_INTENTS_SUPPORT_URL`), the "Contact support" page of near.com; the error messages and `supportText()` name the same url. `ids` holds what support needs to find the operation: the swidge id, deposit address and memo, the correlation ids (the quote's first), the owner id of a shield or spend, intent and transaction hashes, the last 1Click status, and the quote, intent and report times. Never an API key, an access token, a signature or a balance.

What to do, in this order:

1. Do not send or spend again for the same operation.
2. Check again: `waitForConfidentialSettlement(error)` for a spend (the error carries the quote), `getSwidgeStatus(id)` or `waitForCompletion(id)` for a swap or deposit. Most outcomes resolve here.
3. If it is still unresolved, let the user open a ticket at `support.url` with the text of `supportText()`. The module never contacts support itself.

`supportText()` looks like this:

```text
NEAR Intents support request (from @defuse-protocol/wdk-protocol-swidge-near-intents)
Support page: https://near.com/support

The submission of the signed intent of the NEAR Confidential Balance spend '<deposit address>' failed (...): 1Click may have executed it, or may still execute it until its deadline 2026-12-21T12:30:00.000Z.

Swidge id: <deposit address>
Deposit address: <deposit address>
Quote correlation id: <id>
Correlation ids: <quote id>, <intent id>, <submission id>
NEAR Confidential Balance owner id: 0x...
Quote issued at: ...
Quote deadline: ...
Intent deadline: ...
Reported at: ...
```

A rejection is not uncertain: `ConfidentialSwapError` `CONFIDENTIAL_SUBMIT_REJECTED` (HTTP 400, 401 or 422 from 1Click) means the spend was not executed and will not execute, so it has no support path; get a new quote (with `rejectedBy: 'auth'`, fix the API key or session first). The withdraw example in [Spend](#spend-withdraw-private-swap-and-private-send) shows both paths.

## Known limitations

- No fork or testnet run of the main flow: NEAR Intents and 1Click have no testnet, and a fork cannot run the 1Click relay. The live tests ran on mainnet from a separate harness (see [Live tests on mainnet](#live-tests-on-mainnet-waiver-of-wdk-m18)).
- Bitcoin as a source or a destination: blocked while 1Click's Bitcoin quote signatures do not verify (see "Chains"). It was run as a dry quote only. No funds move.
- Not run against live 1Click yet:
  - Gasless owners of a NEAR Confidential Balance.
  - That 1Click accepts `reportDepositTransaction` for ERC-4337 and Tron gas-free deposits.
  - A completed refund, including how 1Click lists the refund transaction in the status: an underpaid shield of 2026-12-18 waits for its refund at the deposit deadline, 2026-12-21. The module labels transactions by chain side only: `source` or `destination`.
  - The re-login path of [Keeping the user signed in](#keeping-the-user-signed-in) after a refresh token expires (the renewal with the refresh token ran on mainnet, read only).
  - Shields from chains other than Solana and Base.
- Memo deposits: the module sends no `depositMode`, so 1Click uses `SIMPLE`. A source that 1Click accepts only with memo deposits is answered with `Incorrect depositMode`, which throws `OneClickRequestError` saying memo deposit chains are not supported.
- Fee-on-transfer tokens: the 1Click token list does not mark them, so the module cannot detect them. Such a token delivers less than `amountIn`. For exact-in and exact-out that is an incomplete deposit, then a refund. Do not use them as the source token.
- Tron and TON: the network fee estimate may miss the extra cost of the first transfer to a new deposit address.
- The one-send-per-quote check is per process and in memory. It does not survive an app restart and is not shared between processes.
- Swap minimums: see [Swap limits](https://docs.near-intents.org/resources/swap-limits). The module hardcodes no minimum. A quote below a limit is answered with HTTP 400 (for example `Temporary swap limits: minimum swap amount is $100` for a Tron origin, or `Amount is too low for bridge, try at least ...`), which throws `OneClickRequestError` with a clear message. For other small amounts 1Click answers only `Failed to get quote`; the module then says the amount may be below the route minimum or the pair unsupported, and keeps 1Click's text.
- Retries: the module retries GET requests on 429, 408 and 5xx with backoff (honouring `Retry-After` up to 5 s) and never retries a quote or deposit report.
- The quote signature does not cover `confidentiality` or `appFees` (observed 2026-12-08 on production signatures and in the 1Click SDK; differs from the NEAR Intents docs, which describe the whole request as signed). The module checks both against the echoed request instead. A `quoteProvider` or proxy is trusted for these fields.
- Quote age counts from receipt and from the signed `timestamp`. A device clock more than about 2 minutes ahead causes `QUOTE_STALE`. Raise `maxQuoteAgeMs` if needed.
- A token max send keeps no gas: the native balance must cover the gas.
- The TON gasless wallet throws a plain `Error` when its own `transferMaxFee` is exceeded. The module cannot tell it from a failure after the broadcast, so it arrives as `ProviderError` `DEPOSIT_OUTCOME_UNKNOWN` with the wallet's error as `cause`.
- Address checks: EVM addresses are not checked for the EIP-55 checksum. A private send recipient is the exception: a `0x` owner id must carry its EIP-55 checksum (see Private send). Bitcoin is mainnet only. Aptos needs the long form (`0x` and 64 hex characters). Other destination chains get a basic format check, and 1Click checks the rest.
- Not supported: limit orders, [reusable deposit addresses](https://docs.near-intents.org/integration/distribution-channels/1click-api/reusable-deposit-addresses) (authorized partners only), shielding to another owner's NEAR Confidential Balance, a swap into another owner's balance (a private send keeps the token), `FLEX_INPUT` spends and a max. spend on `quoteSwidge`, moving the balance to the public NEAR Intents balance (`toIntentsBalance` throws), `ANY_INPUT`, NEAR Intents accounts as recipient or refund address.
- The 1Click status of shields and spends needs the owner's session next to the API key. This is observed live (mainnet, 2026-12-17) but not in the 1Click OpenAPI, and 1Click has been asked to document it and confirm it is stable. Without a session, a status read fails with `ConfidentialStatusUnavailableError`, and a status read never signs a new session. The balance check (`waitForConfidentialSettlement`) does not depend on the status, but other moves of the same token can blur it. `GET /v0/account/history` stays invite-only (HTTP 403) and the module does not use it.
- NEAR Confidential Balance: what ran on mainnet (2026-12-17 and 2026-12-18) and what did not is listed at the top of [NEAR Confidential Balance](#near-confidential-balance). The account family is detected from the wallet class name, so a wrapper class must keep the `WalletAccountEvm`, `WalletAccountSolana` or `WalletAccountTron` name prefix. The owner rule for gasless and smart accounts was checked in the published wallet code (Solana gasless 1.0.0-beta.10, EVM 7702 gasless 1.0.0-beta.16, Tron gas-free 1.0.0-beta.16, ERC-4337 1.0.0-beta.30); a Tron owner ran on mainnet (2026-12-18), no gasless owner has yet. An EVM 7702 gasless account is told apart from an ERC-4337 account by its `delegationAddress` setting.
- Shield: whether 1Click needs the session token on a shield quote is not confirmed; the module sends it when the account has a valid session. Which assets 1Click shields is not published; a refused asset throws `OneClickRequestError`. Shield amounts and timing are public (see [Shield](#shield)).
- Spend: the intent 1Click generates is checked against the shape the near.com app accepts; live spends ran on mainnet (2026-12-17 and 2026-12-18). The verifying contract is accepted as `intents.near` or `intents.far` by default; the spend intent inspected on mainnet (2026-12-17) named `intents.far`, and you can pin it with `verifyingContracts: ['intents.far']`. 1Click dates the spend intent 72 hours after the requested deadline (seen on mainnet; the docs allow up to 96 hours), so the intent lifetime cap is 96 hours and `maxQuoteAgeMs` keeps the price fresh. A signed intent whose outcome is unknown can still run until `intentDeadline`. The spend lock is per process, not across devices. A spend quote with a deposit memo is refused (`QuoteVerificationError` `INVALID_RESPONSE`), since the signed transfer carries no memo of the module's.

## Disposal and state

The module keeps no keys, seeds or signatures. The account and its signer stay in the wallet, and disposing them is the wallet's job (`wdk.dispose()` or the wallet manager). After that, `swidge` throws `DisposalError` before any request; `quoteSwidge` still works where the wallet can read its address, and stays dry (a wallet that refuses the fee estimate after disposal gives `SwidgeError` `ACCOUNT_DISPOSED`).

Per-account value: the NEAR Confidential Balance access and refresh tokens, after a sign-in. They are held in memory only, in closures, keyed by the account object (a `WeakMap`) and by the `baseUrl` and a non-reversible fingerprint of the `apiKey` (never exposed), and dropped when the session cannot be renewed (refresh token expired or refused), on `clearConfidentialSession()`, and on the first use after the account is disposed through `account.dispose()` or the wallet manager (`wdk.dispose()`); that use throws `DisposalError`. With `cacheSession: false` neither is kept.

This state is process-wide and outlives an account on purpose:

- The used-deposit-address registry (one send per quote). It must outlive the account and the protocol instance, or a quote could be sent twice from a new instance. It holds deposit addresses (with memo) and expiry times only. Entries are dropped one hour after the quote deadline, and at most 10,000 are kept.
- The 1Click token list cache. It holds public data only.
- The confidential id registry: the ids (deposit addresses) of the shields and spends quoted in this process, so their status request carries the owner's session and a 1Click 404 becomes `ConfidentialStatusUnavailableError`. Ids and expiry times only, kept 7 days after the quote deadline, at most 10,000.
- The spend in-progress marks: one per NEAR Confidential Balance owner id while a spend runs, shared by every account object and protocol instance with that owner id, and released when the spend settles. They hold owner ids only.
- The session scopes: one empty marker per `baseUrl` and API key used for a NEAR Confidential Balance session, keyed by the base url and a non-reversible fingerprint of the key (never exposed). They hold no token and are kept for the life of the process.

## Migration

`1.0.0-beta.1` is the first release of this package, so there are no breaking changes to migrate from. Each release lists its changes, and the steps for any breaking change, in `CHANGELOG.md`.

If you tested a pre-release build: wallet `PolicyViolationError`s now arrive as `SwidgeError` with reason `POLICY_VIOLATION` (the original is `error.cause`), `getSupportedTokens` filter errors are `ProviderError` (`UNSUPPORTED_CHAIN`, `UNSUPPORTED_TOKEN`), and an aborted `waitForCompletion` throws `WaitAbortedError`. `CHANGELOG.md` lists every change.

## Supported WDK versions

- `@tetherto/wdk-wallet` `^1.0.0-beta.28` (the range `create-wdk-module` uses). Keep one installed copy (`npm ls @tetherto/wdk-wallet`), or WDK will not recognise the protocol.
- Tested with `@tetherto/wdk` `1.0.0-beta.24`, `@tetherto/wdk-wallet` `1.0.0-beta.28`, `@tetherto/wdk-wallet-evm` `1.0.0-beta.29`, Node.js 22 and Bare 1.40.0.
- Gasless detection was written against `@tetherto/wdk-wallet-evm-erc-4337` `1.0.0-beta.28`, `@tetherto/wdk-wallet-solana-gasless` `1.0.0-beta.10`, `@tetherto/wdk-wallet-ton-gasless` `1.0.0-beta.19` and `@tetherto/wdk-wallet-tron-gasfree` `1.0.0-beta.16`. The TON memo comment was checked against `@tetherto/wdk-wallet-ton` `1.0.0-beta.21`.

## Development and tests

```bash
npm install
npm run lint
npm test                 # unit tests; no network, no keys, no funds
npm run test:coverage
npm run check:types      # compiles the hand-written types/ strictly (they are never generated)
npm run test:bare        # the Bare entry (bare.js) under the bare runtime, from this checkout
npm run test:bare-packed # npm pack, install the tarball with @tetherto/wdk in tmp/, check one
                         # @tetherto/wdk-wallet, run the main flow from the packed entry with `bare`
```

Caveats for these commands:

- Network and credentials: `npm test`, `test:bare` and `test:bare-packed` never touch the network. 1Click is a fake API behind an injected `fetch`, and the wallet is a fake account. They need no API key and no seed. `test:bare-packed` runs `npm pack` and installs the tarball into `tmp/bare-packed` from the local npm cache only (`npm install --offline`); run `npm install` once first so its dependencies are cached.
- Bare: the Bare tests run the `bare` binary from `devDependencies` (Bare 1.40.0). Bare uses the package's `bare` export condition, which loads `bare-wdk-runtime` before the module. In your own Bare app, import this package before any module that needs `TextEncoder` at load time (see "Install").
- Bundlers: the package is plain ESM with explicit `.js` imports. A bundler for a Bare or React Native target must honour the `bare` export condition (or alias the package to `bare.js`); one that picks `default` gets the Node entry without the Bare runtime globals. Web and Node bundlers use `default` (`index.js`) and need a global `fetch`, `AbortController` and `TextEncoder`.
- Credentials: never put a real 1Click key or seed phrase in the repository or in a `.env` file you commit. `.env.example` lists every variable the examples read, with empty secrets. Read the key from your host's config (see "Get a 1Click partner key").
- Real funds: none of these commands sends a transaction or a live quote. The examples in this README do send real funds when you run them with a funded wallet.

### Live tests on mainnet (waiver of WDK M18)

The WDK review rule M18 asks for the main flow to run on a fork at a known block, or on an automated live testnet, and never on mainnet. This module cannot meet it: NEAR Intents and 1Click have no testnet, and a fork cannot run the 1Click relay, so a deposit on a fork is never swapped. The live tests therefore run on mainnet with small amounts, from a separate harness outside this package. The harness is not published with the package and is not run by `npm test` or CI. This waiver is open with Tether for approval.

What the harness covered:

- Runs on 2026-12-17 and 2026-12-18.
- Ran on mainnet: spends, swaps, withdraws and private sends from the NEAR Confidential Balance, shields from Solana and Base, the one owner per wallet (`confidentialBalance.owner`), the owner lock with discovery (`resolveConfidentialOwner`), the 1Click status of shields and spends with the owner's session, and `waitForConfidentialSettlement`.
- The owner runs of 2026-12-18, on one seed, in this order (the harness starts a run only after the one before it passed or was accepted). Each run passed, with every money move confirmed by the 1Click status, the balance change and `waitForConfidentialSettlement`, except the refund, which is pending:
  - Funding: 1 USDT shielded from Solana into the Solana owner's balance, and 1 USDC shielded from Base into the EVM owner's balance.
  - Restore discovery: `resolveConfidentialOwner` with discovery and no stored record, with funds only under the Solana owner (a non-default owner).
  - Two owners and the merge: discovery with the EVM and Solana owners both funded; a private send of all of the Solana owner's USDT to the EVM owner (the `mergeIntoOwner` example); discovery again after it.
  - Tron owner: a shield from Solana into the Tron owner's balance, then a withdraw of all of it to Solana by the Tron owner instance (a signature only, no TRX and no Tron transaction).
  - Rejected spend: a withdraw whose signature was altered on purpose. submit-intent answered HTTP 400 `Signed intent simulation failed`, nothing moved, and the 1Click status stayed `PENDING_DEPOSIT` through a 15 minute watch.
  - Clean up: the EVM owner withdrew its USDT to Solana and its USDC to Base.
  - Refund, run last: a shield deposit underpaid on purpose (0.5 USDT for a 1 USDT quote). 1Click set the deposit deadline to 2026-12-21T22:16:24.993Z, about 72 hours after the quote, although 10 minutes were asked for, and refunds an incomplete deposit only at that deadline. The refund is pending until then.
  - `POST /v0/deposit/submit` answered HTTP 500 for the three shields of these runs, as for the earlier shields; each was still credited.
- Session renewal (read only: nothing quoted, spent or sent): the access token lasted 15 minutes (`expiresIn` 900) on the sign-in and on each renewal, and the refresh token 7 days (`refreshExpiresIn` 604800). `POST /v0/auth/refresh` answered HTTP 201 with exactly `{ accessToken, expiresIn }`, the refresh token was not rotated and could be used again, and the old access token still worked after a renewal.
- Not run live yet: Bitcoin (dry quotes only), gasless owners, a completed refund (one is pending until 2026-12-21), the re-login path after a refresh token expires, and shields from chains other than Solana and Base.

Safety rules of the harness:

- Small amounts only, under spending caps.
- One quote, one send: each live quote's deposit address is paid once.
- A live quote (`POST /v0/quote` with `dry: false`) is never retried: each one creates a deposit address.

The package's own tests (`npm test`, `test:bare`, `test:bare-packed`) use fakes only: a fake 1Click behind an injected `fetch` and fake wallet accounts that sign with throwaway keys. They need no network, no key and no funds.

## Support

- Questions and help: the NEAR Intents Telegram community, https://t.me/near_intents
- Bugs and feature requests: GitHub issues on [github.com/defuse-protocol/wdk-protocol-swidge-near-intents](https://github.com/defuse-protocol/wdk-protocol-swidge-near-intents/issues).
- Security vulnerabilities: do not open a public issue. Report them privately through the NEAR Intents bug bounty on HackenProof, https://hackenproof.com/programs/near-intents. See `SECURITY.md`.

## License

Apache-2.0. Copyright 2026 Defuse Labs. See `LICENSE` and `NOTICE`.
