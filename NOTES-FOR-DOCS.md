# Notes for the README (temporary)

Facts the README must state, gathered while building. Delete this file once the docs are written (roadmap step 8).

## Phase 2: safety

### Quote verification (S1, S2)
- Every quote, dry or live and from the API or a `quoteProvider`, is checked on the device before use. A failure throws `QuoteVerificationError` (a `ProviderError`) with a `reason` (`INVALID_SIGNATURE`, `QUOTE_MISMATCH`, `INVALID_DEPOSIT_ADDRESS`, `INVALID_RESPONSE`) and `correlationId`. Nothing is sent.
- Signature: ed25519 over the quote, ported from the 1Click TS SDK (`verifyQuoteSignature`, ISC). Built-in key `ed25519:reYaWhvwu8Jzo3WUM3zhn6VrhuMEF4eADL17qtRVifc` (from SDK 0.1.26). The `quoteSigningPublicKey` config option overrides it, so a key rotation needs no release. The check cannot be turned off.
- `quoteProvider` backends must return the 1Click response unchanged (all fields, `signature`, `timestamp`); any change breaks the signature.
- The signature does not cover `confidentiality`, `appFees`, `depositMode` or `correlationId`, so the module also compares the echoed request with what it sent: assets, recipient, refundTo (0x addresses compared without letter case), swapType, referral, confidentiality, depositType/recipientType/refundType, amount, slippage, app fees, dry.
- Amounts: exact-in and FLEX_INPUT need `amountIn == requested amount`. Exact-out needs `amountOut >= requested`, `minAmountIn <= amountIn`. Every quote needs `minAmountOut <= amountOut`.
- The deposit address must be a valid address on the source chain.
- `verifyQuoteSignature(response, publicKey?)` and `DEFAULT_QUOTE_SIGNING_PUBLIC_KEY` are exported for integrators who check quotes on their backend.

### Address checks (S7, S8)
- Recipient (destination chain) and refund address (source chain) are format-checked before a quote is requested: `ValueError`, no API call.
  - EVM: `0x` + 40 hex characters, any letter case (no EIP-55 checksum enforcement).
  - Solana: base58 that decodes to 32 bytes.
  - Bitcoin: mainnet only. bech32 (`bc1q`), bech32m (`bc1p`), base58check P2PKH (`1...`) and P2SH (`3...`), with checksums.
  - TON: raw (`0:<64 hex>`) or user-friendly (48 chars base64/base64url, valid CRC16).
  - Tron: `T...` base58check, version byte 0x41.
  - Aptos: long form only (`0x` + 64 hex). Short forms such as `0x1` are rejected.
  - NEAR: named accounts (lowercase, 2-64 chars), implicit (64 hex), eth-implicit (`0x` + 40 hex).
  - Other destination chains (XRP, Stellar, Sui, LTC, DOGE, ...): only a generic check (1-128 printable characters, no spaces). 1Click validates them itself.
- Asset ids passed as tokens must look like `nep141:` / `nep245:` / `nep171:` ids.
- Only 0x addresses are lowercased for token lookups; base58 and TON addresses are case-sensitive.
- `isValidAddress(chain, address)` is exported.

### Memos (S6, D11)
- TON deposits currently get no memo (verified live 12-08), so the normal path sends a plain transfer with no comment.
- If a quote ever returns `depositMemo`: native TON deposits attach it as the text comment (`body` of wdk-wallet-ton `sendTransaction`; checked in `@tetherto/wdk-wallet-ton@1.0.0-beta.21`). The memo is sent on deposit-submit and kept in the swidge id (`<address>#<memo>`).
- Memos are refused with a `ValueError` before sending when the deposit is a TON jetton (wdk-wallet-ton `transfer` has no comment field), comes from any other chain, or could not safely be sent as a comment (non-printable, over 120 chars, or would be parsed as a serialized cell).

### Status and waiting (S9)
- `getSwidgeStatus` throws `NoSuchElementError` on 404, as the base class contract requires. Right after a deposit, 1Click may not have seen it yet.
- `waitForCompletion(id, { intervalMs = 5000, timeoutMs = 3600000, signal, notFoundGraceMs = 120000, returnOnActionRequired = true, onStatus, statusOptions })`: polls until completed/refunded/failed/expired/cancelled. By default it also returns on action-required. A 404 counts as pending during `notFoundGraceMs`; network errors, timeouts, 5xx and 429 are polled through. Throws `TimeoutError` on timeout, and the signal's reason on abort.

### Fees (S10, S11)
- The network fee is an estimate from the wallet (`quoteSendTransaction` / `quoteTransfer`) to the real deposit address; after sending it is replaced by the fee the wallet reports.
- Tron: 1Click deposit addresses are new accounts. The first transfer to an unactivated address costs more (activation, more energy for TRC-20), and the estimate may miss it. The fee description says so.
- TON: a first jetton transfer to a new address also deploys its jetton wallet, which the estimate may miss.
- Gasless and smart accounts (D18): see phase 3.
- Every amount is a bigint in base units. Decimals come from the 1Click token list (`getSupportedTokens()[i].decimals`) and are never hardcoded.

### Short-deposit protections (S12, M1-M7)
- M1: the deposit is always `quote.amountIn`. Just before signing, the module asserts the amount and address match the quote (`AssertionError`).
- M2: before sending, a native deposit needs `balance >= amountIn + estimated fee`. A token deposit needs `token balance >= amountIn` and `native balance >= estimated fee`. On failure it throws `SwidgeError` with reason `INSUFFICIENT_BALANCE` (native/gas) or `INSUFFICIENT_TOKEN_BALANCE` (token), and nothing is sent. An account without `getBalance`/`getTokenBalance` skips that check.
- M3: `getMaxSwidgeAmount({ fromToken, fromChain?, feeMultiplier? })` returns a bigint. For a token it is the full token balance (gas is not reserved; the native balance must cover gas). For the native token it is `balance - ceil(fee estimate x 1.5)`, never negative. The multiplier is set by the `maxAmountFeeMultiplier` config option (1-100) or per call. Works with read-only accounts. The fee is estimated by sending the full balance to the account's own address, falling back to half the balance if the wallet refuses (EVM refuses full-balance estimates).
- M4: `useMaxAmount: true` (instead of `fromTokenAmount`) on `quoteSwidge`/`swidge`. If the balance or gas no longer covers the quote at send time, `swidge` recomputes the max once (reserving 1.5x the larger of the fresh estimate and the real deposit's estimate) and requotes. The result then has `requoted: true`, `initialFromTokenAmount`, and the new `fromTokenAmount` and `quoteResponse`. A second shortfall throws. Explicit amounts are never requoted.
- M5: a quote past its deadline, or older than `maxQuoteAgeMs` (default 120000), throws `QuoteExpiredError` (reason `QUOTE_EXPIRED` / `QUOTE_STALE`); request a new quote. Age is checked on receipt and again right before sending. It counts from receipt and from the quote's signed `timestamp`, so a device clock more than about 2 minutes ahead of 1Click's causes `QUOTE_STALE`. Raise `maxQuoteAgeMs` if that is a problem.
- M6: at most one deposit per deposit address (+ memo) per process, across all protocol instances (phase 3; WDK's `account.getSwidgeProtocol(label)` builds a new instance on every call). Checked and recorded synchronously right before sending, so concurrent calls send once. A failed send keeps the address marked used, because it may have been broadcast. Otherwise it throws `QuoteAlreadyUsedError`. Entries are kept until the quote deadline + 1 h (1 h if the deadline is missing or past); at most 10,000 entries, the ones closest to expiry are dropped first. The registry is in memory: it does not survive an app restart and is not shared between processes. It mainly protects against a `quoteProvider` handing out the same quote twice.
- M7: `INCOMPLETE_DEPOSIT` maps to `action-required` with `actionRequired.{requiredAmount, depositedAmount, shortfall, deadline, depositAddress, depositMemo}`. To finish, send the shortfall to the same deposit address before the deadline; otherwise 1Click refunds. The module does not top up automatically.

### Fee-on-transfer tokens (S13)
- The 1Click token list has no fee-on-transfer flag. Its fields are `assetId`, `decimals`, `blockchain`, `symbol`, `price`, `priceUpdatedAt`, `contractAddress`, `coingeckoId`. The module cannot detect these tokens.
- A token that takes a fee on transfer delivers less than `amountIn` to the deposit address. For EXACT_INPUT/EXACT_OUTPUT that is an incomplete deposit (action-required, then refund after the deadline). Docs should advise against using such tokens as the source. FLEX_INPUT accepts partial deposits.

### Errors added in phase 2
- `QuoteVerificationError`, `QuoteExpiredError`, `QuoteAlreadyUsedError` (all `ProviderError`s, exported), `QuoteVerificationErrorReason`.
- `SwidgeError` reasons `INSUFFICIENT_BALANCE` / `INSUFFICIENT_TOKEN_BALANCE` (base class enum).

### Runtime (S5)
- Every request has a timeout (default 15 s; quotes add `quoteWaitingTimeMs`). GETs (tokens, status) retry up to 2 times with backoff on timeouts, network errors, 408/429 (Retry-After honoured, capped at 5 s) and 5xx. Quotes and deposit-submits are never retried. Malformed JSON gives `OneClickApiError` with reason `INVALID_RESPONSE`.
- Bare: `bare-wdk-runtime` loads `bare-abort-controller` 1.1.3, which has `AbortSignal.timeout`. There is a fallback (`AbortController` + `setTimeout`) for runtimes without it. Run under a real Bare binary in phase 3 (T5, see below).
- Crypto deps are pure ESM JS, pinned exactly: `@noble/curves` 2.5.0, `@noble/hashes` 2.5.0, `@scure/base` 2.4.0. No axios, no tweetnacl, no json-stable-stringify (canonical JSON is in-house and tested against live signatures).

### Open points found in phase 2
- Keyless confidential quotes: resolved in phase 3 (confirmed by work-bot review 12-08), see "Confidentiality" below.
- FLEX_INPUT: the module requires `amountIn == requested amount` (as for exact-in) and `minAmountIn <= amountIn`; not verified live.

## Phase 3: v1 features

### Confidentiality (D8, D8a, A2)
- Request field: `confidentiality`, enum `public | basic | advanced` (openapi.yaml, QuoteRequest; default `public`). The module sends `basic` or `public`, never `advanced`.
- Default: `basic` whenever the integrator configured any authenticated path: `apiKey`, `baseUrl` (a proxy that adds the key), `quoteProvider` or a custom `fetch`. In pure keyless mode (none of these) the default is `public`, because 1Click answers keyless confidential quotes with HTTP 401 "User authentication is required for confidential intent quotes" (live 12-08, dry and live quotes; fixture `tests/fixtures/error-confidential-unauthenticated.json`). Keyless public quotes work (fixture `quote-dry-public-keyless.json`, signed by 1Click, echoes `"public"`).
  - Caveat for docs: a custom `fetch` or `baseUrl` counts as authenticated even if it adds no key; such a setup gets the 401 below and must set `confidential: false` or add a key.
- Override: config `confidential: true|false`, and per swap `confidential: true|false` (per swap wins). An explicit value always wins over the default.
- Quote and result expose `confidential` (boolean) and `confidentiality` (`'basic' | 'public'`), so the app can show whether a swap is confidential.
- A confidential request (explicit or authenticated default) that 1Click refuses for missing authentication throws `ConfidentialSwapError` (a `ProviderError`, exported) with reason `CONFIDENTIAL_AUTHENTICATION_REQUIRED`, the HTTP status, `apiMessage` and `correlationId`. The message says to configure a partner API key (or a proxy / quoteProvider that adds one), or to set `confidential: false`. Also mapped when a `quoteProvider` rethrows that 401 (error with `status` 401 and the message). The module never retries a confidential request as public. Nothing is sent.
- S1: the echoed `confidentiality` must equal what was requested (a missing echo counts as `public`). Public responses echo `"public"` (seen live). That a keyed `basic` quote echoes `"basic"` is **unverified until a keyed quote is seen** (no partner key used yet); if 1Click echoes something else, every confidential quote fails with `QuoteVerificationError` `QUOTE_MISMATCH`. Check in T6.
- Chain-to-chain path only: confidential quotes use `depositType: ORIGIN_CHAIN`, `recipientType: DESTINATION_CHAIN`, `refundType: ORIGIN_CHAIN`. `CONFIDENTIAL_INTENTS` balances are out of v1.
- What confidentiality covers (docs must say this; 1Click docs warning, ToS 7.1): it covers the swap settlement inside NEAR Intents. The origin deposit (user -> deposit address) and the destination payout (-> recipient) are ordinary public transactions on their chains, and they can often be paired by amount and timing. It must not be presented as unlinkable or anonymous.

### Swap types (D8)
- `EXACT_INPUT` (`fromTokenAmount`) and `EXACT_OUTPUT` (`toTokenAmount`) follow from the amount option. Passing a matching `swapType` is accepted; a mismatching one is a `ValueError`.
- `FLEX_INPUT`: per swap `swapType: 'FLEX_INPUT'` or config `swapType: 'FLEX_INPUT'` (applies to exact-in calls only; exact-out calls stay `EXACT_OUTPUT`; a call can pass `swapType: 'EXACT_INPUT'` to opt out). Needs `fromTokenAmount`. Per the spec, slippage applies to both sides and defines `minAmountIn` / `minAmountOut`; any total deposit from `minAmountIn` up is swapped, a total below it is refunded after the deadline. The module still deposits exactly `amountIn` (M1). Quote and result expose `swapType` and `minAmountIn`.
- `ANY_INPUT` is rejected with `ValueError` (per call and in config); it is partner-only and not part of v1.
- Status: `getSwidgeStatus` now also returns `swapType`, `minAmountIn` and `depositedAmount` when 1Click reports them. An incomplete FLEX_INPUT (and EXACT_OUTPUT) deposit's `actionRequired.requiredAmount` is `minAmountIn`; EXACT_INPUT needs `amountIn`. A FLEX_INPUT refund whose deposit was below `minAmountIn` and that has no 1Click `refundReason` gets `refundReason: 'DEPOSIT_BELOW_MIN_AMOUNT_IN'`.
- FLEX_INPUT + confidential: **open point**, the API's behaviour is unknown (no keyed test yet). Flex swaps follow the normal confidentiality default; they become public only if the caller sets `confidential: false`. If 1Click rejects the combination (4xx on a `basic` FLEX_INPUT quote whose message mentions confidentiality or flex), the module throws `ConfidentialSwapError` with reason `CONFIDENTIAL_FLEX_INPUT_UNSUPPORTED`, suggesting an exact-in swap or `confidential: false`. The matching is on the message text, so it needs checking against the real rejection in T6.

### Memo guard (D11) — final
- TON with no memo: plain transfer (native: `{ to, value }`; jetton: `{ token, recipient, amount }`), no comment.
- Memo present on native TON: attached as the text comment (`body`) in the fee estimate and the send; also sent on deposit-submit and kept in the swidge id.
- Memo present anywhere it cannot be attached (TON jettons incl. TON gasless, EVM, Solana, Tron, BTC, Aptos): `ValueError` before anything is sent.

### Gasless and smart accounts (D18)
Inspected (npm pack, read only): `@tetherto/wdk-wallet-evm-erc-4337` 1.0.0-beta.28, `@tetherto/wdk-wallet-solana-gasless` 1.0.0-beta.10, `@tetherto/wdk-wallet-ton-gasless` 1.0.0-beta.19, `@tetherto/wdk-wallet-tron-gasfree` 1.0.0-beta.16. Detected by duck-typing (works through policy Proxies; property reads that throw are treated as missing), never by class:
- ERC-4337: has `getUserOperationReceipt()`. Mode from the account's config: `useNativeCoins` -> gas in ETH (like a normal account); `isSponsored` -> sponsored; otherwise fees in `paymasterToken.address`. Fees reported by the wallet include its own 1.2x buffer.
- Solana gasless: `getPaymasterTokenBalance()` + a Kora `_paymaster`. Fees always in `paymasterToken`. Can send native SOL and SPL tokens.
- TON gasless: `getPaymasterTokenBalance()` + `_tonApiClient.gasless`. Fees in `paymasterToken`. Jettons only.
- Tron gas-free: `_getGasfreeAccount()` or `gasFreeProvider` config. Fees (transfer + activation) in the transferred token. TRC-20 only.
- Unknown accounts with `getPaymasterTokenBalance()` are treated as paying fees in a token; if the fee token cannot be read, only the input amount is checked.

Effects:
- `networkFeeMode` on quote and result: `'native' | 'token' | 'sponsored'`. The network fee item is in the fee token (asset id if 1Click lists it, else the contract address) with a description saying who pays; sponsored fees show the wallet's estimate (normally 0) and "nothing is deducted".
- M2: fee paid in the source token -> source balance >= amountIn + fee (`INSUFFICIENT_TOKEN_BALANCE`). Fee in another token -> source balance >= amountIn and fee-token balance (`getPaymasterTokenBalance()`, else `getTokenBalance(feeToken)`) >= fee. Sponsored -> source balance >= amountIn, no gas. No native gas is required in token or sponsored mode.
- M3: max = balance - fee estimate x multiplier when the fee comes out of the source token (native gas on native sends, or a gasless fee paid in that same token, estimated with `quoteTransfer` to the own address); otherwise the full balance.
- Native deposits from TON gasless and Tron gas-free accounts are refused with `ValueError` before any quote (those wallets cannot send TON/TRX).
- Fee caps price token fees with the 1Click USD prices (fail closed if unpriced); a zero (sponsored) fee always passes.
- Wallet hashes: ERC-4337 returns a UserOperation hash and Tron gas-free a relay transfer id, not on-chain hashes. For those the module does not call deposit-submit (`depositSubmitted: false`, `depositSubmitError.reason: 'NOT_A_CHAIN_TX_HASH'`), returns `hash` as the wallet gave it with `hashType: 'user-operation' | 'gasfree-transfer'`, and leaves `transactions` empty. 1Click detects the deposit at the address anyway. New `reportDepositTransaction(id, txHash)` lets the app report the on-chain hash later (e.g. from the wallet's `getTransaction`).
- The TON gasless wallet throws a plain `Error` (not `MaximumFeeExceededError`) when its own `transferMaxFee` is exceeded; it passes through unchanged.
- Gasless relays and paymasters are third-party services configured in the wallet, not by this module.

### Read-only accounts (T4)
- `quoteSwidge` (with the network fee estimate) and `getMaxSwidgeAmount` work with `IWalletAccountReadOnly` accounts, including read-only gasless accounts. `swidge` throws `AccountRequiredError` before any request.

### Bare runtime (T5)
- `npm run test:bare` runs `tests/bare/smoke.js` with the `bare` binary (devDependency `bare` 1.40.0): it imports the package through `bare.js`, then runs `getSupportedChains`, a dry quote (signature verified) and a swidge against a fake API and account. Passes on Bare v1.40.0 (macOS, 12-08). Also in CI.
- Finding: under Bare, `TextEncoder` and friends exist only after `bare-wdk-runtime/global` is loaded. `bare.js` loads it first, so integrators must import the package through its `bare` export (automatic with Bare's export conditions) and must not import `@noble/*` before it.

### Errors added in phase 3
- `ConfidentialSwapError` (`ProviderError`) and `ConfidentialSwapErrorReason` (`CONFIDENTIAL_AUTHENTICATION_REQUIRED`, `CONFIDENTIAL_FLEX_INPUT_UNSUPPORTED`).
- `ProviderError` reason `NOT_A_CHAIN_TX_HASH` on `depositSubmitError`.
