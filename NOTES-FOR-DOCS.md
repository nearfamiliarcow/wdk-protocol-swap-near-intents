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
- Gasless and smart accounts (D18) come in phase 3 through the protected hook `_paysNetworkFeeInNative(context)`, which is always true today.
- Every amount is a bigint in base units. Decimals come from the 1Click token list (`getSupportedTokens()[i].decimals`) and are never hardcoded.

### Short-deposit protections (S12, M1-M7)
- M1: the deposit is always `quote.amountIn`. Just before signing, the module asserts the amount and address match the quote (`AssertionError`).
- M2: before sending, a native deposit needs `balance >= amountIn + estimated fee`. A token deposit needs `token balance >= amountIn` and `native balance >= estimated fee`. On failure it throws `SwidgeError` with reason `INSUFFICIENT_BALANCE` (native/gas) or `INSUFFICIENT_TOKEN_BALANCE` (token), and nothing is sent. An account without `getBalance`/`getTokenBalance` skips that check.
- M3: `getMaxSwidgeAmount({ fromToken, fromChain?, feeMultiplier? })` returns a bigint. For a token it is the full token balance (gas is not reserved; the native balance must cover gas). For the native token it is `balance - ceil(fee estimate x 1.5)`, never negative. The multiplier is set by the `maxAmountFeeMultiplier` config option (1-100) or per call. Works with read-only accounts. The fee is estimated by sending the full balance to the account's own address, falling back to half the balance if the wallet refuses (EVM refuses full-balance estimates).
- M4: `useMaxAmount: true` (instead of `fromTokenAmount`) on `quoteSwidge`/`swidge`. If the balance or gas no longer covers the quote at send time, `swidge` recomputes the max once (reserving 1.5x the larger of the fresh estimate and the real deposit's estimate) and requotes. The result then has `requoted: true`, `initialFromTokenAmount`, and the new `fromTokenAmount` and `quoteResponse`. A second shortfall throws. Explicit amounts are never requoted.
- M5: a quote past its deadline, or older than `maxQuoteAgeMs` (default 120000), throws `QuoteExpiredError` (reason `QUOTE_EXPIRED` / `QUOTE_STALE`); request a new quote. Age is checked on receipt and again right before sending. It counts from receipt and from the quote's signed `timestamp`, so a device clock more than about 2 minutes ahead of 1Click's causes `QUOTE_STALE`. Raise `maxQuoteAgeMs` if that is a problem.
- M6: each protocol instance sends at most one deposit per deposit address (+ memo), checked synchronously right before sending, so concurrent calls send once. A failed send keeps the address marked used, because it may have been broadcast. Otherwise it throws `QuoteAlreadyUsedError`. Limit: WDK's `account.getSwidgeProtocol(label)` builds a new instance on every call, so the guard does not span instances. It mainly protects against a `quoteProvider` handing out the same quote twice.
- M7: `INCOMPLETE_DEPOSIT` maps to `action-required` with `actionRequired.{requiredAmount, depositedAmount, shortfall, deadline, depositAddress, depositMemo}`. To finish, send the shortfall to the same deposit address before the deadline; otherwise 1Click refunds. The module does not top up automatically.

### Fee-on-transfer tokens (S13)
- The 1Click token list has no fee-on-transfer flag. Its fields are `assetId`, `decimals`, `blockchain`, `symbol`, `price`, `priceUpdatedAt`, `contractAddress`, `coingeckoId`. The module cannot detect these tokens.
- A token that takes a fee on transfer delivers less than `amountIn` to the deposit address. For EXACT_INPUT/EXACT_OUTPUT that is an incomplete deposit (action-required, then refund after the deadline). Docs should advise against using such tokens as the source. FLEX_INPUT accepts partial deposits.

### Errors added in phase 2
- `QuoteVerificationError`, `QuoteExpiredError`, `QuoteAlreadyUsedError` (all `ProviderError`s, exported), `QuoteVerificationErrorReason`.
- `SwidgeError` reasons `INSUFFICIENT_BALANCE` / `INSUFFICIENT_TOKEN_BALANCE` (base class enum).

### Runtime (S5)
- Every request has a timeout (default 15 s; quotes add `quoteWaitingTimeMs`). GETs (tokens, status) retry up to 2 times with backoff on timeouts, network errors, 408/429 (Retry-After honoured, capped at 5 s) and 5xx. Quotes and deposit-submits are never retried. Malformed JSON gives `OneClickApiError` with reason `INVALID_RESPONSE`.
- Bare: `bare-wdk-runtime` loads `bare-abort-controller` 1.1.3, which has `AbortSignal.timeout`. There is a fallback (`AbortController` + `setTimeout`) for runtimes without it. Not yet run under a real Bare binary (T5).
- Crypto deps are pure ESM JS, pinned exactly: `@noble/curves` 2.5.0, `@noble/hashes` 2.5.0, `@scure/base` 2.4.0. No axios, no tweetnacl, no json-stable-stringify (canonical JSON is in-house and tested against live signatures).

### Open points found in phase 2 (not docs yet; decide first)
- Keyless confidential quotes: on 12-08 live 1Click answered a keyless `confidentiality: "basic"` quote with HTTP 401 "User authentication is required for confidential intent quotes" (scratch `c_basic.out`, `c_live.out`). With confidential on by default (D8), keyless swaps may fail. To verify with a key and decide for phase 3. The echo of `confidentiality: "basic"` in a signed quote is also unverified live (all signed samples are `public`); S1 requires the echo to match.
- FLEX_INPUT: the module requires `amountIn == requested amount` (as for exact-in); not verified live.
