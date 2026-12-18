# Plan audit

Audit of `../update-plan.md` (Decisions, sections 1 to 7) against the code and tests, phase 4, 2026-12-08. Updated in phase 5 (docs conformance fixes), phase 7 (keyed live verification), phase 8 (fixes from the three independent reviews), phase 9 (BTC signature scope) and phase 10 (re-review fixes), all on 2026-12-08, then phase 11 (quotes before funding), phase 12 (partner key is the expected setup, docs only) phase 13 (WDK conformance pass, barebones fee docs, live harness moved out) and phase 14 (WDK review violations cleared, module split), all on 2026-12-16: see the phase sections below. Not published (excluded from the npm package by `files` in package.json).

Status values:
- **done**: implemented and covered by unit tests.
- **done-not-run**: written, but needs a live run or an approval step to be exercised.
- **moved out**: kept outside this repository (Tyler, phase 13).
- **out of scope**: not a code item; reason given.

`P` = `src/near-intents-swidge-protocol.js`. References are `file:functionName:line` (or `file:line` for constants and top-level code); the function name is the stable part. Line numbers are as of the phase 14h commits: they were regenerated after the last code change by `scripts/regen-audit-refs.mjs`, which finds each function's definition line and checks that every named ref lands inside that function (`node scripts/regen-audit-refs.mjs HEAD`: 136 refs, 0 problems). Refs to functions that moved out of `P` in phase 14 were pointed at their new module by hand, then checked the same way. Test names are given as `file > test`; test files named in the phase 4 to 13 rows were replaced in phases 14c and 14f (see the map in Phase 14).

## Decisions

| Item | Status | Evidence | Tests |
|---|---|---|---|
| D1 SwidgeProtocol base | done | `P:662` `extends SwidgeProtocol`; `P:quoteSwidge:874`, `P:swidge:969`, `P:getSwidgeStatus:1235`, `P:getSupportedChains:1268`, `P:getSupportedTokens:1299` | near-intents-swidge-protocol > extends SwidgeProtocol (A1); registration > the class is recognised as a swidge protocol |
| D2 No code before approval | out of scope | Process. Plan approved by Tyler before phase 1. | |
| D3 Auth modes, precedence, private key | done | `P:constructor:737` key split from config; `src/one-click-client.js:204` `#apiKey`, `:392` header; `P:_requestQuote:1592` quoteProvider first, else client (baseUrl + key). A custom `fetch` is a transport option only, not an auth mode (phase 8, see D8a) | near-intents-swidge-protocol > auth modes (D3) and referral (D4): none / apiKey / baseUrl / quoteProvider (4 tests) / custom fetch; v1-features > a custom fetch alone is not an authenticated path (D8a) (4 tests); readme-examples > auth modes (5 tests) |
| D4 Referral `tether-wdk` / `<appname>-tether-wdk`, normalisation, checked on return | done | `src/referral.js:normalizeAppName:67`, `:buildReferral:93`; `src/quote-verification.js:52` echo check (the S1 field list, checked in `src/quote-verification.js:verifyQuoteResponse:168`); `examples/setup.js`, `examples/app-fees.js` read `APP_NAME` | referral > buildReferral (D4) (all); near-intents-swidge-protocol > quoteProvider: a quote without our referral is refused; the referral returned by the API is checked in direct mode too; registration > registerProtocol(...) |
| D5 Pay in USDT as docs recipe | done | `examples/pay-in-usdt.js`; README "Pay in USDT" | readme-examples > pay in USDT: exact-out to the merchant |
| D6 Hosting, naming | done (naming) / out of scope (hosting) | package.json name `@defuse-protocol/wdk-protocol-swidge-near-intents`; default export `NearIntentsSwidgeProtocol`; registered as `'near-intents'` in README and tests. Repo move and publish: Tyler, after approval (P7). | registration > registerProtocol('near-intents') ... |
| D7 Swidge only, no OneClickProtocol, no jwt | done | No `OneClickProtocol`, `OneClickPay`, `jwt` in `src/`, `index.js` (grep) | |
| D8 v1 scope: exact-in, exact-out, flex, confidential default | done | `P:_resolveSwapType:1522`; `P:_buildQuoteRequest:1439` confidential default; `P:_buildQuoteRequest:1500` request field; `P:_buildQuoteRequest:1491-1497` ORIGIN_CHAIN / DESTINATION_CHAIN path. After-v1 and not-planned items: out of scope by the plan. | v1-features > confidential by default (D8, A2) (all); swap types (D8) (all) |
| D8 FLEX_INPUT + confidential error | done (phase 7) | 1Click accepted FLEX_INPUT + `basic` on 2026-12-08 (U2 verified). `src/quote-verification.js:mapConfidentialRejection:259` still maps a 4xx FLEX_INPUT confidentiality rejection to `ConfidentialSwapError` `CONFIDENTIAL_FLEX_INPUT_UNSUPPORTED`, as a defensive fallback only. | live-keyed > U1: keyed basic live-keyed-basic-flex.json (FLEX_INPUT) ...; U2/U3: FLEX_INPUT + basic is accepted ...; v1-features > a 1Click rejection of FLEX_INPUT + confidential (%s) throws a typed error |
| D8a Keyless confidential 401: basic only on an authenticated path, error, no downgrade | done (revised phase 8) | `P:constructor:764` `_authenticated` = `apiKey` (non-empty), `baseUrl` or `quoteProvider`. A custom `fetch` alone is NOT authenticated (phase 8, plan-audit review row 1): default `public`, keyless app fee cap 475 bps, keyless app fee echo rule. `baseUrl` alone counts as authenticated, even for a plain forwarder without a key (kept, fails closed; phase 10): README says a plain forwarding proxy without a key should not set `baseUrl`, or should set `confidential: false`. `src/quote-verification.js:mapConfidentialRejection:259`; fixture `tests/fixtures/error-confidential-unauthenticated.json`. **Open:** plan says "NEEDS TYLER'S CONFIRMATION" of this default. | v1-features > pure keyless mode defaults to public; a custom fetch alone is not an authenticated path (D8a) (4 tests); a custom fetch alone is keyless (D8a): cap 475 bps; an explicit confidential request without a key gets a typed error (live 401), never a public retry; an authenticated default that gets the 401 ... is not downgraded either |
| D9 INCOMPLETE_DEPOSIT -> action-required | done | `src/status.js:43` (map entry), `src/status.js:toStatusResult:136` actionRequired | near-intents-swidge-protocol > INCOMPLETE_DEPOSIT (exact-in) reports the shortfall ...; (exact-out) ...; safety > M8: an incomplete deposit is action-required ... |
| D10 Deadlines 30 min / 2 h BTC family | done | `src/chains.js:123`, `src/chains.js:130`, `src/chains.js:getDefaultDeadlineMs:188`; `P:_buildQuoteRequest:1423` | token-registry > default deadlines follow D10; near-intents-swidge-protocol > BTC source chains get 2 hours (exact bounds, phase 8); the deadline is overridable |
| D11 Memos | done | `P:_prepareDeposit:1684` guard; `P:_checkMemoSupport:1779`; `P:_sendDeposit:1830-1833` native TON comment | safety > deposit memos (S6, D11) (all); v1-features > memo guard on TON (D11) (all) |
| D12 Partner portal steps | done (phase 12: linked) | README "Get a 1Click partner key": links to the NEAR Intents Going live and Authentication pages instead of restating the portal steps | |
| D13 Live test last, needs OK | moved out | Not in this repository since phase 13. | |
| D14 M1-M8, getMaxSwidgeAmount, 1.5x, quote age 2 min | done | see S12; `P:505` DEFAULT_MAX_QUOTE_AGE_MS, `P:486` DEFAULT_MAX_AMOUNT_FEE_MULTIPLIER | safety > short-deposit protections (S12) (all) |
| D15 No default fee cap; optional caps; app fees within 500 bps | done (phase 5: 500 bps includes 1Click's share, see K6) | `P:swidge:981-984` caps; `src/fees.js:checkFeeCaps:236`; `src/referral.js:validateAppFees:115` | near-intents-swidge-protocol > fee caps (D15) (all); referral > validateAppFees (K6) (all); v1-features > app fee cap (K6 ...) (all) |
| D16 Tests every phase, docs last | done | README written in phase 4 from code; examples run in `tests/readme-examples.test.js` | readme-examples (all) |
| D17 Start from the starter tool | done | commit f216551 "Initial commit from create-wdk-module" | |
| D18 Gasless and smart accounts | done | `src/account-types.js:getAccountFeeProfile:106`; `src/fees.js:feeSource:117`; `src/balances.js:checkBalances:205`; `src/balances.js:computeMaxAmount:266`; `P:swidge:1035` operation ids not submitted; `P:reportDepositTransaction:1141` | v1-features > gasless and smart accounts (D18) (all, 24 tests) |
| D19 Apache-2.0, Defuse | done | `LICENSE`, `NOTICE`, header on every file in `src/`, `index.js`, `bare.js`, `examples/`, `scripts/`, `tests/bare/packed-flow.js`, `tests/live-quotes.test.js`. Holder "Defuse Labs" (phase 6, Tyler 2026-12-08); `package.json` author matches. | |

## 1. Architecture

| Item | Status | Evidence | Tests |
|---|---|---|---|
| A1 extends SwidgeProtocol, swap/bridge from base | done | `P:662` | near-intents-swidge-protocol > extends SwidgeProtocol (A1); works through the base quoteSwap and quoteBridge wrappers; works through the base swap and bridge wrappers |
| A2 Field mapping | done | `P:_buildQuoteRequest:1423` | near-intents-swidge-protocol > quotes an exact-in swidge (A2) and returns the SwidgeQuote shape; maps the slippage decimal to basis points ...; uses explicit recipient and refund addresses; defaults to a same-chain swap when toChain is omitted |
| A3 Result mapping | done (refund label: done-not-run) | `P:swidge:1056` result (incl. `appFeesEchoed`, phase 8); `P:getSwidgeStatus:1239-1244` status transactions. 1Click's status has no refund tx field; transactions are labelled `source` / `destination` by chain side only. Where the refund tx appears is not verified live (U6). | near-intents-swidge-protocol > executes an exact-in token swidge ... (A3); maps origin and destination transactions, labelled with the quoted chains |
| A4 Itemised fees, drop swapMaxFee | done | `src/fees.js:buildFees:144` (network, protocol = withdrawFee, affiliate). 1Click's service fee is inside the quoted rate and not itemised by the API. No swapMaxFee (grep). | near-intents-swidge-protocol > sends app fees and itemises them as affiliate fees (A4); v1-features > the fee is itemised in the token ... |
| A5 Status mapping | done | `src/status.js:40` (status map); `src/status.js:toStatusResult:128` `derived: true` on `expired` (phase 5: not a 1Click status, module-derived). Phase 8: `cancelled` removed from `FINAL_STATUSES` (the `QuoteContext` typedef in P), the module never returns it. | near-intents-swidge-protocol > maps %s to %s (every status + unknown, none derived); maps PENDING_DEPOSIT past the deadline to expired, marked as derived ...; a status other than PENDING_DEPOSIT past the deadline is passed through, not derived |
| A6 Source chain from the account, early ValueError | done | `P:_resolveSourceChain:1379`; `src/chains.js:detectAccountFamily:201` | near-intents-swidge-protocol > source chain (A6) (all) |
| A7 Second argument = fee caps only | done | `P:swidge:969`, caps at `:920` | near-intents-swidge-protocol > the constructor caps apply when the call sets none; the call overrides them |
| A8 Registration via wdk core | done | | registration > (all, T1) |
| A9 Policy-wrapped accounts | done | `src/wallet-errors.js:walletError:149`; no identity checks, `src/account-types.js:64` read | near-intents-swidge-protocol > policy-wrapped and disposed accounts (A9, A10) (all); v1-features > works through a policy Proxy ...; a policy-Proxy-wrapped gasless account is handled the same way |
| A10 Disposal | done | DisposalError passes through (`src/wallet-errors.js:walletError:149`). The base protocol API has no dispose method; the module keeps no key or account in module-level state (token cache holds token data only, `src/token-registry.js:293`; deposit registry holds deposit ids only). | near-intents-swidge-protocol > a DisposalError from the account passes through unchanged |
| A11 Source chains, live chain list, no Spark | done | `src/chains.js:isSourceChainFamily:175`; `P:getSupportedChains:1268`. Bitcoin is listed but blocked in practice by W2, as a source and as a destination (see Phase 8, Phase 9). | token-registry > source chains are EVM plus btc, sol, ton, tron, aptos (A11); near-intents-swidge-protocol > lists every chain of the live token list, flagging source chains |

## 2. Auth and keys

| Item | Status | Evidence | Tests |
|---|---|---|---|
| K1 `X-API-Key`, option `apiKey` | done | `src/one-click-client.js:392` | one-click-client > sends X-API-Key on every endpoint when set; sends no auth header without a key |
| K2 No method requires a key | done | keyless path (documented as prototyping only since phase 12) | near-intents-swidge-protocol > none: no key header, default base url, referral tether-wdk; readme-examples > quick start without NEAR_INTENTS_API_KEY falls back to keyless; auth modes > keyless |
| K3 Auth modes per D3 | done | see D3 | see D3 |
| K4 Key private, never serialised | done | `P:constructor:737`; `src/one-click-client.js:204`, `:_scrub:531` | near-intents-swidge-protocol > never keeps the api key in _config, JSON or inspection output (K4); one-click-client > never exposes the key ...; redacts the key if a response echoes it; redacts the key from a transport error cause |
| K5 Referral per D4 | done | see D4 | see D4 |
| K6 appFees validation | done (revised phases 5 and 8) | `src/referral.js:validateAppFees:115`: total <= 475 bps keyless (500 cap incl. 1Click's 25 bps), <= 500 bps on an authenticated path; constants the cap constants in `src/referral.js`; `P:constructor:787` passes `_authenticated` (phase 8: a custom `fetch` alone is keyless, 475); `src/quote-verification.js:mapQuoteRejection:297` maps a 1Click 400 about fees to a clear `OneClickRequestError` (ValueError) | referral > validateAppFees (K6) > total cap (474/475/476 keyless; 475/500/501 authenticated); v1-features > app fee cap (K6 ...) (all) |
| K7 Signing key built in, overridable | done | `src/quote-signature.js:53`; `P:constructor:820` | quote-signature > the built-in key is the 1Click SDK key; a quote signed with a configured key verifies with that key only (K7); safety > uses the built-in 1Click key by default ... |
| K8 Partner portal docs, env name | done | README "Get a 1Click partner key"; `.env.example` `NEAR_INTENTS_API_KEY`, `APP_NAME` | |

## 3. Safety and correctness

| Item | Status | Evidence | Tests |
|---|---|---|---|
| S1 Cross-check every quote | done | `src/quote-verification.js:verifyQuoteResponse:168` (echoed fields `src/quote-verification.js:52`, addresses `src/quote-verification.js:55`, app fees via `src/quote-verification.js:appFeesEchoMatches:127`); `P:_prepareDeposit:1677` deposit address | safety > quote cross-check (S1) (all); v1-features > S1: ... (3 tests); live-quotes > W1: app fee echo rule (all) |
| S2 Signature on device, always on | done | `src/quote-signature.js:verifyQuoteSignature:220`; `src/quote-verification.js:verifyQuoteResponse:168`. Scope comment at `src/quote-signature.js:55` (phase 5): SDK subset, not the whole request the docs describe; confidentiality and appFees rely on the S1 echo. Phase 8: clearer INVALID_SIGNATURE message (refused, no funds sent); Quotes with Bitcoin on either side fail it (W2, widened in phase 9) and stay refused; phase 9 adds a cause hint to the message (`signatureFailureHint` in `src/quote-verification.js`). | quote-signature (all), incl. signature scope: %s does not verify over the whole request ...; safety > quote signature (S2) (all); live-quotes > W2 (all) |
| S3 Deadlines | done | see D10 | see D10 |
| S4 Deposit-submit failures on the result | done | `P:swidge:1044` | near-intents-swidge-protocol > deposit submit (S4) (all) |
| S5 Timeouts, GET-only retries, Bare AbortSignal | done | `src/one-click-client.js:178`, `:361`; `bare.js:17` | one-click-client > retries; timeouts (all); `npm run test:bare` (tests/bare/smoke.js, Bare 1.40.0) |
| S6 Memo guard | done | see D11 | see D11 |
| S7 Token registry TTL, 0x-only lowercase | done | `src/token-registry.js:309`, `src/addresses.js:normalizeAddress:323` | token-registry > lowercases 0x addresses only; caches per scope and base url until the ttl expires (S7); safety > base58 and TON addresses keep their case (S7) |
| S8 Address and asset id validation | done | `src/addresses.js:295`, `:358`; `P:_buildQuoteRequest:1477-1480` | addresses (all); safety > address and asset id validation (S7, S8) (all) |
| S9 404 handling, waitForCompletion | done | `P:getSwidgeStatus:1235`; `P:waitForCompletion:1169`. Phase 8: JSDoc and README name network errors (polled through until `timeoutMs`) and `statusOptions`. | near-intents-swidge-protocol > throws NoSuchElementError on 404 (S9) ...; safety > waitForCompletion (S9) (all, incl. network errors are polled through ...; statusOptions are passed to every getSwidgeStatus call) |
| S10 First-time recipient fee notes; gasless | superseded (phase 13) | Tyler's phase 13 decision: fee descriptions are one plain line (`P:_buildFees`); the Tron / TON first-transfer cost is a README known limitation. Gasless see D18 | safety > network fee description (all) |
| S11 bigint base units, decimals from registry | done | `P:toPositiveBigInt:611`; decimals from `getSupportedTokens` | near-intents-swidge-protocol > accepts integer-string and number amounts; lists every token with the SwidgeSupportedToken shape |
| S12 M1 amountIn asserted | done (revised phase 14) | The deposit amount is always the quoted `amountIn` (`P:_prepareDeposit:1696`), and `_sendDeposit` sends exactly that. The separate assertion was removed in phase 14 (WDK E8: an invariant the code already guarantees). | swidge > the deposit tests assert the exact `transfer` / `sendTransaction` arguments |
| S12 M2 balance check | done | `src/balances.js:precheckBalance:175` before the live quote, `src/balances.js:checkBalances:205` after it | safety > M2: balance check before sending (all); v1-features gasless M2 tests |
| S12 M3 getMaxSwidgeAmount | done | `P:getMaxSwidgeAmount:1109`, `src/balances.js:computeMaxAmount:266` | safety > M3: getMaxSwidgeAmount (all) |
| S12 M4 requote once | done | `P:swidge:997` | safety > M4: requote once on drift for max sends (all) |
| S12 M5 deadline and age | done | `P:_checkQuoteFreshness:1737` | safety > M5: stale and expired quotes (all) |
| S12 M6 one quote, one send | done | `src/deposit-registry.js:92`; `P:swidge:970` | safety > M6: one quote, one send (all); v1-features > one quote, one send across instances (M6) (all) |
| S12 M7 action-required | done | `src/status.js:toStatusResult:136` | safety > M8: an incomplete deposit is action-required ... |
| S12 M8 unit tests for each | done | tests labelled M8 in `tests/safety.test.js` | |
| S13 Fee-on-transfer tokens | done (docs) | 1Click token list has no flag (fields: assetId, decimals, blockchain, symbol, price, priceUpdatedAt, contractAddress, coingeckoId), so not detectable. README "Known limitations". | |

## 4. Errors

| Item | Status | Evidence | Tests |
|---|---|---|---|
| E1 Typed errors, status/correlationId/body, clear quote errors, @throws | done | `src/errors.js` (all classes); `src/one-click-client.js:_httpError:469`; `src/quote-verification.js:mapQuoteRejection:297` (phase 8: `Incorrect depositMode` -> memo deposit chains unsupported; bare `Failed to get quote` -> amount may be below the route minimum or pair unsupported, raw message kept); `@throws` on every public method of `P` and `src/one-click-client.js`. README has one table of error `reason` values (phase 8). | one-click-client > errors (all); near-intents-swidge-protocol > 1Click quote errors (E1) (all, incl. maps the live "Incorrect depositMode" 400 (fixture) ...); readme-examples > errors: one message per error type ... |

## 5. Packaging, repo, CI

| Item | Status | Evidence | Tests |
|---|---|---|---|
| P1 Pin wdk-wallet exactly | done | package.json `@tetherto/wdk-wallet` `1.0.0-beta.28`; dev `@tetherto/wdk` `1.0.0-beta.24`; CI `npm ls @tetherto/wdk-wallet` | registration > the class is recognised ... by the single installed wdk-wallet copy |
| P2 bare-wdk-runtime | done | package.json `bare-wdk-runtime` `^3.0.2`, the same range Tether declares in `wdk`, `wdk-wallet`, `wdk-wallet-evm` and `wdk-protocol-fiat-moonpay` (checked phase 4); `bare.js` | `npm run test:bare` |
| P3 name, repository, homepage, author, license, 1.0.0-beta.1 | done | package.json | |
| P4 CI: lint + tests on PR, tag publish with provenance, dependabot | done-not-run | `.github/workflows/build.yml` (lint, test, bare, types, single wdk-wallet copy); `.github/workflows/publish.yml` (OIDC + provenance, gated by `PUBLISH_APPROVED`); `.github/dependabot.yml`. Runs only once the repo is on GitHub (P7). | |
| P5 Old fund-spending tests removed; no dotenv | done | No integration tests ported; no dotenv (grep). No fund-spending code in this repository since phase 13. | |
| P6 AGENTS.md, CHANGELOG.md, SECURITY.md, .env.example | done | repo root | |
| P7 Repo move and publish | out of scope | Tyler: not until approval (D6). | |

## 6. Tests

| Item | Status | Evidence | Tests |
|---|---|---|---|
| T1 Registration through wdk core | done | | registration (all) |
| T2 One test per method and per thrown error | done | Phase 4 went through the `@throws` list of each public method. Gaps found and fixed: `reportDepositTransaction` ValueError / ProviderError from 1Click; `getMaxSwidgeAmount` InvalidTokenError, ValueError (non-source chain), ProviderError (token list). `AssertionError` (M1) cannot occur through the public API; it is tested by calling the private send. | v1-features > reportDepositTransaction: a 1Click rejection is a ValueError, an API failure a ProviderError; neither is retried; safety > M3: getMaxSwidgeAmount > errors |
| T3 Edge cases | done | every status, mismatch, bad signature, stale/expired, timeout/429/5xx/network/malformed JSON, base58 case, fee-cap boundary, key not serialised, appName normalisation, referral in every auth mode, confidential default/override, custom fetch alone keyless, FLEX_INPUT + confidential, memo guard, halved keyless app fee echo | see A5, S1, S2, M5, S5, S7, S9, D15, K4, D4, D8, D8a, D11, W1 rows |
| T4 Read-only account can quote | done | | v1-features > read-only accounts (T4) (all); near-intents-swidge-protocol > a read-only account can quote (T4) |
| T5 Bare smoke test | done | `tests/bare/smoke.js`, `npm run test:bare`, CI step | passes on Bare 1.40.0 (macOS) |
| T6 Live test | moved out | Not in this repository since phase 13 (Tyler). README "Known limitations": no fork or testnet run of the main flow. | |

## 7. Docs

| Item | Status | Evidence |
|---|---|---|
| R0 New README from the code, built around integrator jobs | done | `README.md`: install and register, first swap with a 1Click partner key (phase 12; keyless was the first swap before), partner key, setup by app type, keyless mode (prototyping only), confidentiality, swap types and max send, attribution, status and action-required, errors, pay in USDT, chains, limits |
| R1 Section order | done | Install, Quick start (example), Configuration, Supported chains and operations, Fees and caps, Errors, Known limits, Supported WDK versions, Support |
| R2 Fee text | done (revised phases 5, 8 and 12) | Phase 12: README "Fees and caps" links to the NEAR Intents Fees, Fee configuration and stablecoin fee assets pages instead of restating 1Click's fees. Phase 13 (Tyler): barebones. The quote lists every fee; the README states the module caps (475 / 500 bps), the fee cap options and one link to the NEAR Intents Fees page. No 1Click fee terms anywhere. |
| R3 Every example runs in the tests | done | `examples/` (12 files since phase 12); `tests/readme-examples.test.js` runs each one and checks the README blocks are exact copies, that every JS block is an example, and that the README has no em dash |
| R4 No frontend integration guide | done | |
| R5 Record live tx hashes | moved out | Kept with the live test outside this repository (phase 13). |

## Phase 5: docs conformance fixes (2026-12-08)

From the docs-vs-implementation review of 2026-12-08 (docs snapshot docs1208, review `docs-vs-impl.md`, findings numbered there).

| Item | Review # | Status | Change | Tests |
|---|---|---|---|---|
| App fee cap includes 1Click's share (docs, Fee configuration: "After 1Click adds its share, the combined total cannot exceed 500 bps"; keyless adds 25) | 3 | done | `src/referral.js`: `MAX_TOTAL_FEE_BPS` 500, `KEYLESS_ONE_CLICK_FEE_BPS` 25, `MAX_KEYLESS_APP_FEE_BPS` 475, `MAX_AUTHENTICATED_APP_FEE_BPS` 500 (replaces `MAX_TOTAL_APP_FEE_BPS`); `validateAppFees(appFees, { authenticated })`, keyless by default. Keyed stays 500 locally because 1Click's share is a split of the app fee there. `_mapQuoteRejection`: a 400 mentioning fees, when app fees were sent and the message is not an amount-too-low one, becomes an `OneClickRequestError` (ValueError) naming the total and the rule for the mode. | referral > total cap (8); v1-features > app fee cap (12); near-intents-swidge-protocol > throws ValueError for keyless app fees above 475 bps |
| `expired` is module-derived | 9 | done | Kept. JSDoc on `getSwidgeStatus` and `NearIntentsSwidgeStatusExtras.derived`; result has `derived: true` only for `expired` (`rawStatus` stays PENDING_DEPOSIT). No grace period added (owner decision: keep, document). | near-intents-swidge-protocol > getSwidgeStatus (A5): 3 tests changed/added |
| Signature scope | 5 | done (comment) | Comment on `buildSignedQuoteRequest`: docs describe the whole request; SDK and production sign a subset. Verified on 7 production fixtures: all verify with the subset, none with the whole request. confidentiality, appFees (and depositMode, insured) unsigned, covered by the S1 echo. | quote-signature > signature scope (7, one per production fixture) |
| README: fees | 3, 4, 16 | done (superseded by phase 8 W1) | Keyless app fees <= 475, keyed <= 500; `affiliate` item is the requested fee. Superseded by phase 13. | readme-examples (README checks) |
| README: minimums | 8 | done | Tron $100 when the origin token is on Tron, with the 400 message; USD valuation per swap type; no other chain minimum listed; bridge "Amount is too low for bridge" case. BNB minimum not mentioned (removed from the docs). The 0.5 USDC Hyperliquid deposit minimum applies only to deposits from Hyperliquid, which is not a source chain here, so it is not listed. | |
| README: `expired` derived | 9 | done | Status section. | |
| README: rate limits | 10 | done | None published for 1Click; the Explorer API limit is not cited. Retry behaviour stated. | |
| README: deposit reuse guard per process | 12 | done | "Checks before every deposit" and Known limits; top-ups are the app's own send. | |
| Not changed | 1, 2, 6, 7, 11, 13, 14 | open / none | 1 and 2 stay UNVERIFIED (U1, U2) until a keyed quote is run. 15 (plan D8 wording, depositType ORIGIN_CHAIN / recipientType DESTINATION_CHAIN) is in `../update-plan.md`, outside this repo: not edited. | |

## Phase 7: keyed live verification (2026-12-08)

Dry quotes with a partner key (`X-API-Key`; Bearer not needed), no funds. Raw responses copied to `tests/fixtures/live-keyed-basic-exact-in.json`, `live-keyed-basic-exact-out.json`, `live-keyed-basic-flex.json`, `live-keyed-public.json`, `live-keyed-default-omitted.json`, `live-keyless-public.json` (no key in the files).

- U1, U2, U3: VERIFIED (see the table below). Review findings 1 and 2 (phase 5 "Not changed") are resolved by this.
- The real `quoteSwidge` passed end to end for keyed default (basic), keyed exact-out, keyed flex + confidential, keyed `confidential: false`, keyless default (public). Keyless `confidential: true` threw `ConfidentialSwapError` `CONFIDENTIAL_AUTHENTICATION_REQUIRED` from the real 401.
- Tests: `tests/live-keyed.test.js` (production signatures, S1 echo, tampered echo and amounts).
- Fee seen: the protocol fee (`withdrawFee`) on one 5 USDC Base to Arbitrum route was the same keyed and keyless. One sample; the README keeps the published fee text (U7 unchanged).

## Phase 8: fixes from the three independent reviews (2026-12-08)

Reviews: `plan-audit-review.md`, `readme-flows/readme-vs-flows.md`, `api-docs-vs-impl.md` (all of commit 65b19d5). Live dry quotes by work-bot the same day (no funds, no key in the files) copied to `tests/fixtures/live-keyless-fees50.json`, `live-keyed-fees50.json`, `live-keyless-btc*.json`, `live-keyed-btc.json`, `live-keyless-sol.json`, `live-keyless-ton.json`, `live-keyless-eth-native.json`.

| Item | Source | Status | Change | Tests |
|---|---|---|---|---|
| W1 Keyless app fee echo | readme-vs-flows W1 | done | Live: keyless `fee: 50` is echoed as 25 (also 25 -> 13); keyed echoes 50. Output impact vs the no-fee keyless baseline about 49-50 bps in both modes (4993903 -> 4969405 keyless, 4968905 keyed). The strict echo threw `QUOTE_MISMATCH` on every keyless quote with `appFees`. Now `src/quote-verification.js:appFeesEchoMatches:127`: recipients equal and in order; each fee equal to the request, or keyless only `floor(fee/2)` or `ceil(fee/2)`; anything else stays `QUOTE_MISMATCH`. Quotes and results expose `appFeesEchoed` (`src/quote-verification.js:echoedAppFees:148`). Affiliate description (keyless) no longer claims the full fee goes to the recipient. | live-quotes > W1: app fees (live) (4); W1: app fee echo rule (20); v1-features > keyless app fee echo rule applies: a halved echo is accepted |
| W2 Bitcoin origin quotes do not verify | readme-vs-flows W2 | open (1Click) | Live keyless and keyed BTC-origin dry quotes (201) fail `verifyQuoteSignature`; SOL, TON and ETH-native origin quotes verify. Brute force over extra request fields (depositMode, confidentiality, insured, appFees), quote fields and number formats found no verifying variant. Kept fail-closed, signature check unchanged. INVALID_SIGNATURE message (phase 10, same form as the other quote errors): "Unusable 1Click quote: its 1Click signature did not verify. (correlationId: ...) Nothing was sent." README lists Bitcoin as blocked. Phase 9: blocked as a destination too (see below). | live-quotes > W2: origin chains (live) (8: 3 verify, 5 BTC refused) |
| Custom fetch alone is keyless | plan-audit row 1 | done | See D8a, K6, U8. Test `setup()` helpers that relied on fetch = authenticated now also pass a proxy `baseUrl` (`AUTH_PROXY` in tests/helpers.js). The Bare smoke test (fetch only) now expects `public`. | v1-features > a custom fetch alone is not an authenticated path (D8a) (4); a custom fetch alone is keyless (D8a): cap 475 bps |
| Error mapping | api-docs minor 1, readme-vs-flows M4 | done | See E1. | near-intents-swidge-protocol > 1Click quote errors (E1) |
| Status | readme-vs-flows M5 | done | See A5, S9. | safety > waitForCompletion (S9) (2 new) |
| BTC deadline exact bounds | plan-audit row 4 | done | Request test asserts `before + 2 h <= deadline <= after + 2 h`. | near-intents-swidge-protocol > BTC source chains get 2 hours |
| README | readme-vs-flows W1, M1-M7, X1, X2, style | done | Fees rewritten from live numbers (see R2); exports list (package vs `@tetherto/wdk-wallet/protocols` vs `@tetherto/wdk-wallet`, both reason enums); gasless max-send reserve; status (no `cancelled`, network errors, `statusOptions`); "Untested against live 1Click" instead of release wording; "2 h for Bitcoin"; `getMaxSwidgeAmount` options incl. `fromChain`, `feeMultiplier`; one table of error reasons; intro sentence, "Maximum", cap rule stated once, affiliate sentence split, "(once the repository is public)" removed. | readme-examples |
| Audit refs | plan-audit rows 2, 3 | done | Every `P` ref regenerated as `file:functionName:line`; `_authenticated` `P:constructor:764`, `_mapConfidentialRejection` (FLEX branch), first-time notes (removed in phase 13). | |

## Phase 9: BTC signature scope (2026-12-08)

Wider live signature sweep by work-bot (keyless dry quotes, no funds, no key in the files; raw files in work-bot's `scratch/sweep/`). Copied to `tests/fixtures/live-keyless-dest-btc.json`, `live-keyless-btc-to-arb.json`, `live-keyless-bsc-deprecated.json`, `live-keyless-pol-deprecated.json`, `live-keyless-op-nep245.json`.

| Item | Status | Change | Tests |
|---|---|---|---|
| W2 widened: Bitcoin on either side | open (1Click) | Every quote with BTC on either side that we tried fails the signature. Routes with saved evidence: BTC to Arbitrum USDC (keyless and keyed, fixtures), Base USDC to BTC (keyless, fixture), BTC to Solana and Solana to BTC (phase 8/9 re-review live checks). Keyed was tested with BTC as the source only. Bitcoin is blocked as a source AND as a destination until 1Click fixes BTC quote signatures. The module refuses before sending, so no funds move. The earlier "destination works" wording is removed from README, CHANGELOG and this file. `INVALID_SIGNATURE` messages now end with a cause hint (`src/quote-verification.js:signatureFailureHint:98`, called from `src/quote-verification.js:verifyQuoteResponse:168`). | live-quotes > Phase 9 sweep: ... BTC as destinationAsset / originAsset ... names the Bitcoin issue |
| Deprecated HOT-bridge natives | open (1Click), mitigated | Legacy `(DEPRECATED)` natives (`nep245:v2_1.omni.hot.tg:<chainId>_111...` on bsc, plasma, pol, avax) fail the signature; their current replacements (`nep141:bnb.omdep.near`, `pol.omdep.near`, `avax.omdep.near`, `plasma.omft.near`) verify per the sweep and the re-review. Current nep245 natives (op, scroll, monad, xlayer, adi, ton) verify, so the cause is the deprecated asset, not nep245. `'native'` and contract lookups already rank `(...)` entries lower; now tested over the whole live token list. A caller passing a deprecated raw asset id gets `INVALID_SIGNATURE` with "The asset '...' is marked deprecated by 1Click ... Use the current asset '...' instead." | token-registry > 'native' on bsc/pol/avax/plasma resolves to the current asset; never selects a (DEPRECATED) asset when a current one exists; live-quotes > Phase 9 sweep: raw deprecated asset id is refused with a hint; current nep245 native verifies; no hint on unaffected routes |
| Verified routes | done | EVM natives (base, eth, arb, op, scroll, hood, gnosis, bera, monad, xlayer, adi), sol, ton, aptos and EVM USDC routes verify. abs: 400 `refundTo is not valid` because the test used an invalid refund address (route not retested). tron: 400, below the documented $100 minimum. Neither shows the route is unsupported. | |

## Phase 10: fixes from the phase 8/9 re-review (2026-12-08)

| Item | Review | Status | Change | Tests |
|---|---|---|---|---|
| `validateAppFees` JSDoc | code should-fix | done | `src/referral.js` and its d.ts no longer call a custom fetch an authenticated path ("a custom fetch alone is keyless"). | |
| Keyless fee 1 echoed as 0 | code should-fix | done (kept) | Keyless floor/ceil echo kept; a 1 bps keyless fee echoed as 0 is accepted and documented (README, `_appFeesEchoMatches` JSDoc, CHANGELOG). Keyed still needs the exact fee. | live-quotes > keyless accepts: 1 bps, halved down to 0; keyed accepts only the exact fee |
| `baseUrl` alone is authenticated | code should-fix | done (kept) | Fails closed. README `baseUrl` row and Confidentiality, D8a and U8: a plain forwarder without a key should not set `baseUrl`, or should set `confidential: false`. | v1-features > a baseUrl proxy is authenticated: a halved echo is a QUOTE_MISMATCH (fails closed) |
| Bitcoin hint on a tampered BTC quote | code minor | done | Hint reworded to "This is likely the known 1Click issue"; still refused. | live-quotes > Phase 9 sweep (BTC hint) |
| INVALID_SIGNATURE message form | code minor | done | Built with `_quoteError` (optional hint argument): "Unusable 1Click quote: ... (correlationId: ...) Nothing was sent." plus the hint. | live-quotes > W2, Phase 9 sweep; safety > not signed |
| Missing tests T1 to T3 | code minor | done | No raw status maps to `cancelled`/`refund-pending`/`partial`; unsigned BTC quote gets "it is not signed" and no hint; `nativeRank` paren rule on a synthetic deprecated-nep141 vs current-nep245 list. | near-intents-swidge-protocol > never maps any raw status to 'cancelled' ...; live-quotes > an unsigned BTC quote ...; token-registry > a '(' in the symbol outranks the nep141 preference |
| Docs M-1 to M-6, X-1, X-2, S-1, S-3 | docs review | done | Fee split wording (README, `_buildFees`, CHANGELOG; removed in phase 13); "under 2 bps in our samples"; Bitcoin evidence list trimmed to saved routes; abs note (invalid refund address); CHANGELOG lists Bitcoin as blocked, not working; "rejected locally by the module"; Plasma replacement `nep141:plasma.omft.near`; 475 cap stays for fetch-only setups; CHANGELOG `[Unreleased]` folded into Added and Known issues; "one sample". | readme-examples |
| Line refs | code should-fix, docs W-1 | done | Every `P:` line ref regenerated after the last code edit by a script that finds each named function's definition line and checks that each ref lands inside it. | |
| Not done here | docs X-3, code fixture note | open | Partner portal steps need a login: check by hand before release. `tests/fixtures/live-keyed-btc.json` addresses: confirm they are throwaway (no key, header or token in any fixture). S-2 (split long table cells) not done. | |

## Phase 11: quotes before funding, typed balance errors, dep range (2026-12-16)

Background: a packed-tarball check through WDK Core with the real EVM, Solana and Tron wallets (public seed, no funds, dry quotes) showed Solana quotes working, Ethereum USDT failing with a raw ethers "missing revert data (action=estimateGas)" and Tron USDT with `TransferError` "Insufficient token balance": `quoteSwidge` estimated the network fee with the wallet, which simulates the transfer. Decision (Tyler): a quote must not be blocked by a missing balance; quotes stay dry; sending still needs the balance.

| Item | Status | Change | Tests |
|---|---|---|---|
| Quote without balance | done | `P:quoteSwidge:874` catches any estimate error except `PolicyViolationError` / `DisposalError`, leaves the `network` fee out and sets `networkFeeEstimate` (`{ available: true }`, or `{ available: false, reason, cause }` with `INSUFFICIENT_BALANCE`, `ESTIMATE_FAILED`, or `UNSUPPORTED` when no account / no estimator). Balance errors are recognised by `src/errors.js:balanceErrorReason:620` (WDK reasons, ethers `INSUFFICIENT_FUNDS`, wallet messages; a bare "missing revert data" is `ESTIMATE_FAILED`). Typedef `NetworkFeeEstimate`, README "Quotes before funding". | unfunded > quoteSwidge (all); core-evm > quoteSwidge returns a quote without the network fee |
| Quotes are dry | done (test added) | `quoteSwidge` always builds the request with `dry: true`; the result has no deposit address and reads no balance. | unfunded > is always dry |
| Balance pre-check before the live quote | done | `src/balances.js:precheckBalance:175`, called from `P:_prepareDeposit:1657` before `_requestQuote`: token balance (or native for native) must cover the input; exact-out needs a non-zero balance. Skipped when the account cannot read the balance. Returns the shortfall so a max send requotes once (M4). | unfunded > swidge: balance pre-check (all); core-evm > swidge throws INSUFFICIENT_TOKEN_BALANCE before any live quote; safety > a token max requotes when the token balance dropped |
| Typed wallet failures | done | Non-WDK errors are wrapped with the original as `cause`: balance reads `src/balances.js:readBalance:109` (`ProviderError` `BALANCE_READ_FAILED`); fee estimate in `swidge` (`P:_prepareDeposit:1657`) and `getMaxSwidgeAmount` (`src/balances.js:computeMaxAmount:266`) via `src/wallet-errors.js:walletError:149` (`NETWORK_FEE_ESTIMATE_FAILED`, or `SwidgeError` with the balance reason); send via `src/wallet-errors.js:wrapSendError:192` (since phase 14g: `DEPOSIT_SEND_FAILED` when the wallet refused the send, `DEPOSIT_OUTCOME_UNKNOWN` when it may have been broadcast, both with `id` and `depositAddress`). WDK errors are detected by class name along the prototype chain (`src/wallet-errors.js:isDeclared:92`) and pass through when the method declares them. Before: `getMaxSwidgeAmount` rethrew the raw last estimate error. | unfunded > fee estimate failures, send failures, getMaxSwidgeAmount, error helpers |
| Disposal | done | `P:swidge:969` throws `DisposalError` before any request when `account.disposed` is true (a disposed EVM account still reads its address and balances, so without the guard the pre-check answered first). A wallet's own `DisposalError` passes through unchanged. README "Disposal and state": no per-account secrets; the used-deposit registry is process-wide on purpose; the token cache holds public data. | unfunded > swidge: disposed accounts; core-evm > after wdk.dispose() ...; a disposal error thrown by the wallet itself passes through unchanged |
| Core-path test | done | `tests/core-evm.test.js`: real `@tetherto/wdk` 1.0.0-beta.24 and `@tetherto/wdk-wallet-evm` 1.0.0-beta.29 (exact devDependencies), wallet `provider` set to an in-process EIP-1193 object (the wallet wraps it in an ethers `BrowserProvider`): chain id 8453, zero balances, `eth_estimateGas` reverts without data. No network. | core-evm (4 tests) |
| Dependency range | done | `@tetherto/wdk-wallet` `^1.0.0-beta.28` (was exact). `npm ls @tetherto/wdk-wallet`: one copy (1.0.0-beta.28, deduped under wdk and wdk-wallet-evm). AGENTS.md and README "Supported WDK versions" updated. | registration |
| `.env.example` | done | Every variable read by the examples, with one-line comments. The secret (`NEAR_INTENTS_API_KEY`) stays empty, as SECURITY.md and CLAUDE.md require. | |

## Phase 12: partner key is the expected setup (2026-12-16)

Decisions (Tyler, 2026-12-16): NEAR Intents expects every partner to use its own 1Click partner key (a JWT from the Partner Portal); keyless use is a restricted fallback for prototyping. Where the NEAR Intents docs cover a topic, link to them instead of restating 1Click behaviour. Docs, examples and JSDoc only; no behaviour change.

| Item | Status | Change | Tests |
|---|---|---|---|
| Quick start keyed | done | `examples/setup.js` passes `apiKey: process.env.NEAR_INTENTS_API_KEY`. README quick start leads with the key, recommends `baseUrl` / `quoteProvider` for client apps, and drops "No API key is needed". | readme-examples > quick start: register with WDK and run a keyed swap to completion; quick start without NEAR_INTENTS_API_KEY falls back to keyless |
| Keyless mode (prototyping only) | done | New README section and `examples/keyless.js` (moved out of `examples/auth-modes.js`). Restrictions listed: confidential quotes 401 (observed 2026-12-08), 475 bps app fee check, reusable deposit addresses for authorized partners only. | readme-examples > auth modes > keyless; README text checks |
| Setup table | done | "Choose a setup": proxy and `quoteProvider` first, then key on server or device, keyless last. `examples/auth-modes.js` in the same order. | readme-examples > auth modes |
| Get a 1Click partner key | done | Renamed; says the key is a JWT and expected for production; portal steps replaced by links to Going live and Authentication (link, don't restate). | |
| Fees and `appFeesEchoed` | done | Fee table replaced by links (Fees, Fee configuration, stablecoin fee assets). Kept: 475 / 500 bps module checks. Trimmed further in phase 13. | |
| Other links | done | Overview, Swap types, Confidential swaps, Quote signatures, Status, Tokens, Deposit submit, Swap limits, Reusable deposit addresses. Signed-field subset marked "observed 2026-12-08, differs from the NEAR Intents docs". "1Click publishes no rate limit" removed (not citable); retry behaviour kept. | |
| JSDoc and types | done | `apiKey` in `P` and `src/one-click-client.js`: "1Click partner key (JWT), sent as X-API-Key. Expected for production; without it quotes are keyless, public only, and carry the keyless fee." `appFeesEchoed` JSDoc updated. `types/` regenerated. Line counts unchanged, so the line refs did not move. | |
| CHANGELOG, `.env.example` | done | CHANGELOG "Documentation" entry reworded. `.env.example` names the key "1Click partner key (JWT)". | |
| Not changed | closed in phase 13 | Runtime fee `description` strings in `P:_buildFees` were changed in phase 13 (Tyler's decision). | |

## Phase 13: WDK conformance pass (2026-12-16)

WDK review skills (wdk-review-module M1 to M25, errors, tests, jsdocs, dts, code-of-conduct) run against the repo; results, evidence and before/after counts in `REVIEW-WDK.md` (repo root, not published). Two decisions from Tyler override the brief: the live test harness moved out of the repository, and fee docs are barebones.

| Item | Status | Evidence | Tests |
|---|---|---|---|
| Error contracts (E1, E2, E4, E6) | done | `P:getMaxSwidgeAmount:1109` throws `ReadOnlyAccountRequiredError` (in the `quoteSwidge` contract, a sub-class of `AccountRequiredError`); `P:_resolveSourceChain:1379` wraps a failed `getNetwork()` (`CHAIN_ID_READ_FAILED`, now in `src/source-chain.js`); `src/balances.js:readPaymasterBalance:130` wraps a failed paymaster balance read; `@throws {AssertionError}` removed; `MaximumFeeExceededError` documented as cap-only | error-contract (all) |
| M4 never lose a transaction | done | `src/wallet-errors.js:wrapSendError:192` adds `id` and `depositAddress` to a WDK error of the deposit send | error-contract > should keep the swidge id and deposit address on a WDK error of the deposit send |
| TD2, TD3, TD5 exports | done | `index.js` re-exports the WDK errors in `@throws` and their reason enums, plus `NetworkFeeEstimate`, the `*Extras` typedefs and `OneClickErrorDetails` | error-contract > should re-export ... (17) |
| M16, M19 packed install and Bare | done | `scripts/test-bare-packed.mjs` (`npm run test:bare-packed`): offline install of the tarball with `@tetherto/wdk`, one `@tetherto/wdk-wallet`, then `tests/bare/packed-flow.js` (quote, swidge, status) under `bare` | `npm run test:bare-packed` |
| M7, M22, M23, M25 README | done | Network requests and telemetry; Migration; Development and tests with caveats; examples on Ethereum USDT and Arbitrum USDT0; partner portal text | readme-examples (all) |
| Decision 1: live harness moved out | done | Removed from the repo with its guard test, the `test:mainnet` script, the jest ignore, `.env.example` entries and the docs; README "Known limitations" keeps one line (no fork or testnet run) | |
| Decision 2: barebones fee docs | done | `src/fees.js:buildFees:144` one line per fee; `src/quote-verification.js:mapQuoteRejection:297` app fee text names only the module caps; `src/referral.js:validateAppFees:115` messages; README "Fees and caps" short; keyless echo and payout text removed from README, JSDoc, types and CHANGELOG. Echo validation unchanged. | safety > network fee description; v1-features > app fee cap (all); referral (all) |
| Open | closed in phase 14 | The "Needs a decision" list was settled by Tyler's decision (WDK rules win); see Phase 14. | |

## Phase 14: WDK review violations cleared (2026-12-16)

Decision (Tyler, 2026-12-16): "We want to follow their guidance." Where a WDK review rule conflicted with an earlier plan item, the WDK rule won; the safety rules stayed (signature fail-closed, one quote one send, API key privacy, never retry POST /v0/quote, no live sends in tests). Results per rule, counts before 920da10, after b0cd335 and now, and the Cannot comply list: `REVIEW-WDK.md`. Batches 14a to 14h are separate commits.

| Item | Status | Change | Tests |
|---|---|---|---|
| Error contracts (E1 to E8) | done | Wallet errors are mapped to each method's declared errors by `src/wallet-errors.js:walletError:149` (policy denial `SwidgeError` `POLICY_VIOLATION`, undeclared disposal `ACCOUNT_DISPOSED`); `getSupportedTokens` throws `ProviderError` `UNSUPPORTED_CHAIN` / `UNSUPPORTED_TOKEN`; `waitForCompletion` throws `WaitAbortedError`; the M1 assertion is gone (E8). Every reason the module sets is in `NearIntentsErrorReason` (`src/errors.js`), exported. | swidge, quote-swidge, get-max-swidge-amount, discovery, swidge-status (error tests); public-helpers > NearIntentsErrorReason |
| Quote fee estimate | done (revised) | `P:quoteSwidge:874` leaves the network fee out only for a failed simulation (`src/wallet-errors.js:isSimulationFailure:121`: revert, balance, transaction or transfer error); any other failure throws. The quote stays dry and returns without a balance. | quote-swidge > unfunded and fee estimate tests; core-evm |
| Send errors (M4) | done | `src/wallet-errors.js:wrapSendError:192`: `DEPOSIT_SEND_FAILED` (not made) vs `DEPOSIT_OUTCOME_UNKNOWN` (may be broadcast), both with `id` and `depositAddress`; a frozen wallet error is replaced, keeping it as `cause`. | swidge > ... frozen declared error of the deposit send |
| Balance safety | done | `src/balances.js:precheckBalance:175` before the live quote, `src/balances.js:checkBalances:205` with the real fee estimate after it; max. send via `src/balances.js:computeMaxAmount:266`, one requote (`P:swidge:997`). | swidge > balance checks; get-max-swidge-amount |
| Fee caps (M10, E5) | done | A set `maxNetworkFeeBps` with no estimate throws `MaximumFeeExceededError` (`P:_prepareDeposit:1657`). | swidge > fee caps |
| Module split (C001) | done | `P` went from 2,400+ to 1,866 lines: `src/wallet-errors.js`, `src/balances.js`, `src/source-chain.js`, `src/quote-verification.js`, `src/fees.js`, `src/status.js`, `src/swidge-id.js`, `src/utils.js`, `src/constants.js`. Lookups throw `NoSuchElementError` (R26, E5). | all |
| Types (TD1 to TD9) | done | `types/` hand-written, public API only; `npm run check:types` compiles it with `tests/types/usage.ts`. | check:types |
| JSDoc (R1 to R35) | done | Named typedefs, one `@throws` per condition, wire types instead of `any`, brackets for trailing optional params. | |
| Tests (R1 to R11, T001 to T005) | done | Public API only; internal-module test files removed and their coverage moved to the protocol methods; 770 tests; 99.15% lines, 97.32% branches (thresholds 99 / 94). | `npm run test:coverage` |
| C005 runtime guards | done | Type guards on typed arguments removed (14c); value checks and every check of 1Click responses kept. | |
| M18 main flow on a fork or testnet | cannot comply | 1Click is mainnet only; a real main flow needs a live quote and a deposit, which the hard rules forbid. Question for Tether in `REVIEW-WDK.md`. | core-evm (stubbed provider); `npm run test:bare-packed` |
| Bitcoin quote signatures | known upstream issue | Being fixed by 1Click. No Bitcoin exception; the signature check stays fail-closed. | live-fixtures (BTC fixtures) |
| API spec (P002) | waiting on Tether | `API-SPEC.md`, not published. | |

Test files before and after phases 14c and 14f (`git show --stat 4ce5b15`): `near-intents-swidge-protocol.test.js`, `safety.test.js`, `v1-features.test.js`, `unfunded.test.js` and `error-contract.test.js` became `constructor`, `quote-swidge`, `swidge`, `get-max-swidge-amount`, `swidge-status` and `discovery` (`.test.js`); `one-click-client`, `token-registry`, `referral`, `addresses` and `quote-signature` (internal modules) are covered through those and `public-helpers.test.js`; `live-quotes.test.js` became `live-fixtures.test.js`.

## NEAR Confidential Balance slice 1 (branch shield/s1, 2026-12-16)

Brief: `../shielding-build-plan.md` section 7, with sections 1 to 3, `../shielding-decisions.md` and `../shielding-research2.md` section 1 as the source of truth. Tyler's correction to step 4: `getAccountBalances(token)` sends `GET /v0/account/balances` with `Authorization: Bearer <token>` and uses the normal GET retry. Decision 4 (WDK M8): one host account per instance, explained in API-SPEC 11.1, not raised with Tether. Branch from fb36dcf; main untouched. Skill results: `REVIEW-WDK.md`, "NEAR Confidential Balance slice 1".

| Brief step | Status | Where | Tests |
|---|---|---|---|
| 1 Signers and owner id | done | `src/confidential-signers.js`: family from `detectAccountFamily` (EVM erc191, Solana raw_ed25519, Tron tip191; ERC-4337 via `getAccountFeeProfile`; others refused), owner ids, `signPayload` (only `account.sign`, v 27/28 to 0/1 else `INTENT_SIGN_FAILED`, ed25519 with `public_key`) | confidential-balance > getConfidentialAccountId, authenticateConfidentialBalance (signature recovery and ed25519 verify with @noble/curves) |
| 2 Nonce | done | `src/intents-nonce.js`: magic, version 0, salt, deadline and start (u64 LE ns), 7 random bytes, base64; clock and random source are inputs | confidential-balance > should write the nonce as ...; packed Bare flow (real random bytes) |
| 3 Session store | done | `src/confidential-session.js`: module `WeakMap` keyed by the account, token in a closure, dropped when `disposed`; no refresh token | confidential-balance > getConfidentialBalances; core-confidential (second Core instance, dispose through account and manager) |
| 4 Client | done | `src/one-click-client.js:authenticate:409` (never retried), `getAccountBalances:435` (Bearer, GET retry); signature and token scrubbed as request secrets; private bodies off errors | confidential-balance > server error without a retry, retry a failed read, token and signature redaction |
| 5 Protocol methods and config | done | `getConfidentialAccountId`, `authenticateConfidentialBalance`, `getConfidentialBalances`, `clearConfidentialSession` (flows in `src/confidential-balance.js`); `confidentialBalance.{sessionDeadlineMs, nonceSalt, cacheSession}` checked in the constructor (`nearRpcUrl` added by the nonce salt fix: `nonceSalt` has no default any more, the salt is read from intents.near) | confidential-balance (all) |
| 6 Errors | done | `ConfidentialSwapErrorReason` + `SESSION_REQUIRED`, `SESSION_EXPIRED`, `AUTH_REJECTED`, `OWNER_UNSUPPORTED`; `src/errors.js:mapAuthRejection:576` maps 401 and 400/422 (signature verification failed, invalid nonce, timestamp validation failed) with `cause`. Added: `NearIntentsErrorReason.INTENT_SIGN_FAILED` (plan 2.2) for wallet sign failures | one test per reason and per `@throws` |
| 7 Types, exports, docs | done | `types/`, `index.js` (+ `UnsupportedOperationError`), `tests/types/usage.ts` (Core cast), API-SPEC section 11 (Rationale is now 12), README "NEAR Confidential Balance (experimental)" with `examples/confidential-balance.js`, CHANGELOG, AGENTS | check:types; readme-examples > NEAR Confidential Balance |

Deviations from the brief, all small: `OWNER_UNSUPPORTED` is thrown by `getConfidentialBalances` (the one S1 method without `UnsupportedOperationError` in its plan `@throws`), so the reason is live and tested in S1; `INTENT_SIGN_FAILED` comes forward from S3 because sign-in also signs; `cacheSession: false` signs a new session inside each balance read; an extra internal module `src/confidential-balance.js` keeps the protocol class small.

Open after slice 1:
- Live check L1 (Tyler): erc191 sign-in with our key, empty balance. Until then the payload, nonce and signature formats rest on the OpenAPI spec and the SDK sources (research2 section 1).
- `X-API-Key` is sent with the auth and balance requests when `apiKey` is set; 1Click does not need it there. L1 should confirm it is harmless.
- A disposed account's token stays in the `WeakMap` until the next use of the session (which drops it) or until the account is garbage collected; the module cannot observe `dispose()` itself.
- Family detection reads the wallet class name: wrapper classes must keep the `WalletAccountEvm` / `WalletAccountSolana` / `WalletAccountTron` prefix. Gasless and gas-free variants (`sign()` behaviour, research2 U8) are not tested as owners.
- The 401 on `GET /v0/account/balances` is read as an expired session; any other 1Click wording for a revoked token is unverified.

## NEAR Confidential Balance slice 2: shield (branch shield/s2, 2026-12-16)

Brief: `../shielding-build-plan.md` sections 1, 2, 3 (S2) and 6, `../shielding-decisions.md` (decision 4), `../shielding-research2.md` (F1, Q2, Q3, Q6). Branch from shield/s1; main untouched. Skill results: `REVIEW-WDK.md`, "NEAR Confidential Balance slice 2".

| Requirement | Status | Where | Tests |
|---|---|---|---|
| Own-chain shield: `toConfidentialBalance` on `quoteSwidge` and `swidge` | done | `P:_shieldTarget` (checks before any request), `P:_buildQuoteRequest` (`recipientType` `CONFIDENTIAL_INTENTS`, owner id as recipient, `EXACT_INPUT`, `basic`, same asset allowed), `P:_prepareDeposit` and `P:swidge` unchanged otherwise | confidential-shield > quoteSwidge with toConfidentialBalance, swidge with toConfidentialBalance |
| Quote shape ORIGIN_CHAIN to CONFIDENTIAL_INTENTS, owner id recipient, EXACT_INPUT only | done | `src/confidential-shield.js:checkShieldOptions`; `CONFIDENTIAL_RECIPIENT_TYPE` | request bodies asserted exactly; ValueError for exact-out, FLEX_INPUT, `confidential: false`; EVM, Solana and Tron owner ids |
| Echo check of `recipientType` and `recipient` | done | `src/quote-verification.js` (both were already in the echoed fields; no change needed) | QUOTE_MISMATCH for both, on quoteSwidge and createShieldDeposit |
| Bearer on the quote when a session exists (Q2) | done | `src/one-click-client.js:getQuote` (token as request secret), `src/confidential-balance.js:activeSessionToken`, `P:_requestQuote` | Bearer on dry, live and createShieldDeposit quotes; with `apiKey`; not for an expiring or disposed session; token redacted from a transport error |
| `CONFIDENTIAL_SESSION_REQUIRED` when 1Click says authentication is required | done | `src/confidential-shield.js:mapShieldRejection` | live 401 fixture (`error-confidential-unauthenticated.json`), 403 with the token echoed (redacted, session dropped), 400 with the wording; a plain 401 stays `OneClickApiError` |
| Own-chain send path: one quote one send, balance checks | done | unchanged `precheckBalance`, `checkBalances`, `markDepositUsed` | INSUFFICIENT_TOKEN_BALANCE before the live quote; QuoteAlreadyUsedError; full result asserted |
| Bitcoin origin stays fail-closed | done | no change to the signature check | createShieldDeposit from `btc` with the production key: INVALID_SIGNATURE with the Bitcoin hint |
| `createShieldDeposit(options)`: owner quotes, returns deposit address, amount, quote; never sends | done | `P:createShieldDeposit` | never calls `transfer`, `sendTransaction`, `sign`, balance or fee reads; read-only owner; TON memo; every `@throws` |
| M8 explanation (decision 4) | done | API-SPEC 11.1 (why `createShieldDeposit` never sends or calls `transfer`), 11.8, rationale | |
| getSwidgeStatus after the send; balance shows the result | done | unchanged | confidential-shield > should report the status of a shield by its id; README example `shieldUsdt` (status then balance) |
| Shield amounts and timing public | done | README "Shield", API-SPEC 11.8 | |
| Packed Bare flow with a shield quote | done | `tests/bare/packed-flow.js` | `npm run test:bare-packed` |
| Docs, types, CHANGELOG | done | README "Shield", `examples/shield.js`, API-SPEC, `types/`, CHANGELOG, AGENTS | readme-examples > shield; check:types |

Plan points that were unclear, and the safer reading taken:

- Keyless and `quoteProvider` (plan 2.3, 2.2 `CONFIDENTIAL_QUOTE_PROVIDER_UNSUPPORTED`): a shield is refused before any request without `apiKey` or `baseUrl` (`CONFIDENTIAL_AUTHENTICATION_REQUIRED`, keyless confidential quotes get 401 anyway) and with a `quoteProvider` (new reason `CONFIDENTIAL_QUOTE_PROVIDER_UNSUPPORTED`): the provider gets only the request body, and passing it the session token would hand the token to the integrator's backend. The reason was planned for S3; it is used in S2 because the shield quote is the first balance flow that can need the token.
- Recipient (plan 1.2 "defaults to this account's owner id", 2.4.4, brief "recipient is the owner's id"): in S2 the recipient is always the owner id. A `recipient` option must be unset or equal the owner id (any letter case), else `ValueError`. Shielding into another owner's balance waits for the owner id validation of S5.
- Expired or disposed session: not sent (and dropped), instead of failing the shield with `CONFIDENTIAL_SESSION_EXPIRED`, because the Bearer is optional until Q2 is answered. If 1Click then demands it, the caller gets `CONFIDENTIAL_SESSION_REQUIRED`. With `cacheSession: false` no token exists, so none is sent (quotes never sign).
- A 1Click authentication refusal after a token was sent: the session is dropped and the reason is `CONFIDENTIAL_SESSION_REQUIRED` (message "did not accept the session ... call authenticateConfidentialBalance() again"), so the stored state matches the reason.
- `swapType` configuration `FLEX_INPUT`: ignored for a shield (always `EXACT_INPUT`); only an explicit per-call `FLEX_INPUT` or `EXACT_OUTPUT` throws.
- `createShieldDeposit` result names (plan: `amountIn`, `deadline`): kept `amountIn`; the deadline is `expiry` (unix seconds) like `NearIntentsSwidgeResult.expiry`. Added `fromChain`, `fromToken`, `fromTokenAddress` (so the payer knows what to send), `toToken`, `toTokenAmount`, `recipient`, `correlationId` and `quoteResponse` (the brief asks for the quote). No network fee item: the payer pays it.
- `createShieldDeposit` options (plan: fromChain, fromToken, toToken, fromTokenAmount, refundAddress): added optional `toChain` and `slippage`, as on `swidge`. `fromChain` and `refundAddress` are required by the types and not checked for `undefined` at runtime (C005); a blank `refundAddress` is a `ValueError`.
- `createShieldDeposit` marks the deposit address used (not in the plan): "never reuse a deposit address" also holds for addresses this process hands to another payer; a repeat is `QuoteAlreadyUsedError`. A disposed owner account is refused with `DisposalError` before any request.
- `createShieldDeposit` checks: signature, echo, amounts, deposit address valid on `fromChain`, deadline and age. Balance checks do not apply (the payer is another account).
- App fees: still sent and echo-checked on shield quotes. The research says AppFee does not apply to confidential swaps; if 1Click drops them from the echo, the quote fails closed with `QUOTE_MISMATCH` (open point below).

Open after slice 2:

- Q2 (live test L2, L5): whether a shield quote needs the Bearer token, and the exact 1Click wording when it is missing. The mapping keys on 401/403 or an authentication message that names confidential or user authentication (the keyless 401 fixture of 2026-12-08).
- Live L2 (own-chain USDT0 shield on Arbitrum) and L5 (Tron USDT through `createShieldDeposit`) will record the first real shield quotes; fixtures today are synthetic echoes signed with the test key.
- App fees on shield quotes: echo behaviour unknown (see above).
- Q6: which assets 1Click shields is not published; a refused asset is `OneClickRequestError`.
- Q3 (BTC shield asset) is untouched: Bitcoin is refused at the signature check, as for every Bitcoin quote.
- Shield into another owner's balance: not supported until S5.

## NEAR Confidential Balance slice 3: spend (branch shield/s3, 2026-12-16)

Brief: Tyler's slice 3 brief, with `../shielding-build-plan.md` sections 1, 2 (2.4 hard safety rules), 3 (S3), 4 and 6, `../shielding-decisions.md`, `../shielding-research2.md` (sections 1.4, F3, F4). Branch from shield/s2; main untouched. Skill results: `REVIEW-WDK.md`, "NEAR Confidential Balance slice 3".

| Requirement | Status | Where | Tests (`confidential-spend.test.js` unless named) |
|---|---|---|---|
| `fromConfidentialBalance` on `quoteSwidge` and `swidge`; CONFIDENTIAL_INTENTS deposit and refund, owner id as `refundTo` | done | `P:quoteSwidge`, `P:swidge` (branch first), `P:_spendOwner`, `src/confidential-spend.js:buildSpendRequest` | request bodies asserted exactly for EVM, Solana and Tron owners |
| Targets DESTINATION_CHAIN (withdraw: `toChain`, `toToken`, `recipient`) and CONFIDENTIAL_INTENTS (private swap) | done | `buildSpendRequest` | withdraw and private swap, dry and live; `toToken` by asset id or on `toChain` |
| Private send to another owner (S5: docs and owner id validation on top) | refused in S3; done in S5 (see below) | `buildSpendRequest` (`ValueError`) | "a private swap to another owner" |
| INTENTS target (S4) | not built; refused with `toIntentsBalance` in S4 (see below) | | |
| Session token as Bearer; dry quote always allowed for the preview | done | `P:_requestQuote` (session path also for `depositType` CONFIDENTIAL_INTENTS), `P:_quoteSpend` | Bearer with a session, none without; read-only owner quotes |
| Echo checks as for other quotes | done | unchanged `verifyQuoteResponse` (`depositType`, `refundType`, `refundTo`, `recipientType` were already echoed fields) | QUOTE_MISMATCH for each of the four |
| `swidge`: fresh balance read first, short balance a typed error before the live quote | done | `readBalancesWithSession`, `checkPrivateBalance` | INSUFFICIENT_TOKEN_BALANCE (short, and token not held) with only tokens and balances requested |
| One live quote, deposit address marked used, then generate-intent with the deposit address and partner key | done | `P:_spend`, `generateSpendIntent`, `OneClickClient.generateIntent` | exact request bodies and headers (`X-API-Key`, no Bearer); one call on HTTP 500 |
| Payload verifier, every rule of plan 2.4 rule 2 | done | `src/confidential-intent.js:verifyConfidentialIntent` | 5 passing variants, 30 failing fixtures plus standard and no-correlation cases; `sign` never called |
| Sign the exact string with `account.sign`, submit-intent once | done | `submitSpendIntent`, `OneClickClient.submitIntent` | signature recovered or verified per owner over the exact string; spacing and key order kept |
| Result: id = deposit address, no hash, `transactions: []`, `intentHash`, `correlationId`; status works as today | done | `P:_spend` (`hashType: 'intent'`, `depositSubmitted: true`) | full result asserted; status by a NEAR deposit address |
| Errors: no new class; new reasons; submit timeout gives INTENT_OUTCOME_UNKNOWN with id and cause; never retried | done | `src/errors.js`, `mapSubmitError` | timeout, 500, 503, 400, malformed, network error; one submit call each |
| 1Click "signature verification failed", "invalid nonce", "timestamp validation failed" | done | `mapSubmitError` (4xx with those messages) | 401, 400, 400, 422 |
| Token and signature never in errors, results, `JSON.stringify(protocol)` or logs | done | client `secrets` on submit-intent; no token or signature on any result | exact serialisation; echoed signature `[redacted]`; scrubbed transport cause |
| Types, exports, API-SPEC (spend, verifier, why only decoded payloads, M8), README with withdraw and private swap examples, CHANGELOG, AGENTS | done | `types/`, `index.js`, API-SPEC 11.1, 11.10, 11.11, 7.14, README "Spend", `examples/withdraw.js`, `examples/private-swap.js` | check:types; readme-examples > spend |
| Packed Bare flow with a spend on fake API calls | done | `tests/bare/packed-flow.js` | `npm run test:bare-packed` |

Plan points that were unclear or in conflict, and the safer reading taken:

- Balance shortfall: the brief lists `CONFIDENTIAL_BALANCE_INSUFFICIENT` as an example reason, while plan 2.2 and `CLAUDE.md` (balance safety) say `SwidgeError` `INSUFFICIENT_TOKEN_BALANCE`. Taken: the plan's base reason. `swidge`'s base contract declares it, so a caller written against `SwidgeProtocol` handles it; a new `ConfidentialSwapError` reason would hide a balance error behind a provider error. Rationale in API-SPEC 12.
- `INTENT_OUTCOME_UNKNOWN`: the brief lists it with the `ConfidentialSwapErrorReason` examples; plan 2.2 puts it on `NearIntentsErrorReason` as a `ProviderError` with `id`, `depositAddress`, `correlationId`. Taken: the plan (the twin of `DEPOSIT_OUTCOME_UNKNOWN`). The reason string is the same either way.
- Verifier refusal: plan 2.2 says `QuoteVerificationError` `INTENT_MISMATCH`; the brief says typed `ConfidentialSwapError` reasons. Taken: the brief, as one reason `CONFIDENTIAL_INTENT_REJECTED` with the failed rule in the message and the generation's `correlationId`. One reason per rule was not added: a caller cannot act differently per rule (each means "do not sign, report it").
- After the signature, only a 4xx with one of the three 1Click messages counts as "not executed" (`CONFIDENTIAL_SIGNATURE_REJECTED`). Every other failure, other 4xx included, is `INTENT_OUTCOME_UNKNOWN`: whether 1Click can execute an intent it answered with another 4xx is not documented, and calling it failed could lead to a second spend.
- A thrown value that is not a 1Click client error is re-thrown unchanged (E2/E3): the client wraps every transport failure, so anything else is a bug.
- Private send to another owner id (brief: S5 adds only docs and owner id validation): without that validation a typo sends funds to the wrong owner, so a private swap's `recipient` must be unset or the owner id in S3 (`ValueError` otherwise). The code path is the same; S5 lifts the refusal after the validation.
- Withdraw target: `toChain` and `recipient` are required (no default to the account's own address): moving funds out of the private balance to a public address should be explicit.
- `fromToken` must be a 1Click asset id as the balance reports it (plan 1.2). `fromChain`, `refundAddress`, `toTokenAmount` and `useMaxAmount` are refused (`ValueError`): the source and refunds are the balance, exact-out is S4, and a max. spend is not in the plan.
- Treasury: plan 2.4 names the exact treasury; near.com accepts any 64-hex treasury. Taken: the exact treasury (stricter).
- Top-level payload fields: the plan lists the allowed fields of the transfer only. Taken: the payload must have exactly `deadline`, `intents`, `nonce`, `signer_id`, `verifying_contract` (stricter), and the intent's `standard` must be the owner's.
- Deadline: checked twice, by the verifier (after now, not after the quote deadline) and by a second quote freshness check (deadline and `maxQuoteAgeMs`) right before the signature, since generate-intent takes time.
- Deposit address of a spend quote: validated as a NEAR account id (it is the `receiver_id` of an intents transfer). A spend quote with a deposit memo is refused (`QuoteVerificationError` `INVALID_RESPONSE`): the meaning of a memo for a signed transfer is not documented.
- Network fee: a spend has none for the account. `networkFeeMode` is `'sponsored'` and the quote's `networkFeeEstimate` is `UNSUPPORTED`; a `maxNetworkFeeBps` cap passes (no fee), `maxProtocolFeeBps` applies.
- Bearer on the live spend quote: the token of the fresh balance read, so with `cacheSession: false` the quote still carries the new token (never stored). generate-intent and submit-intent get `X-API-Key` only (research2 1.4).
- `correlationId` on the result: the submission's, else the generation's, else the quote's (the one support needs for an executed intent).
- Duplicate JSON keys in the payload: `JSON.parse` keeps the last, like serde for maps; duplicated struct fields make the intents contract reject the intent. No extra parser was added.
- The nonce's inner layout is not checked, only its 32 bytes (plan rule 2).
- File names: plan 2.1 names `intent-verification.js` and `intent-flow.js`; the brief names `src/confidential-intent.js` for the verifier. Taken: `src/confidential-intent.js` and `src/confidential-spend.js` (flow, checks, request builder).

Unverified until a live test (in the s6 harness numbering: L4 withdraw, the first signed spend, then L5 private swap):

- Q1: the `verifying_contract` of a generated confidential intent; both `intents.near` and `intents.far` are accepted until the first signed spend, live test L4, logs it.
- The exact generate-intent payload for a CONFIDENTIAL_INTENTS source: the shape comes from the near.com bundle only (research2 1.4), including field order, the `memo` field and the treasury token id. L4 records the first payload into `tests/fixtures/confidential/`.
- The format of a spend quote's deposit address (assumed a NEAR account id) and whether a spend quote ever has a deposit memo.
- Q2: whether a spend quote needs the Bearer (sent whenever a session exists).
- 1Click's submit-intent errors: status codes and wording for a refused signature, nonce or timestamp, and for any other refusal.
- That `GET /v0/status?depositAddress=` tracks a spend to completion, and what `swapDetails` show for it.
- tip191 and raw_ed25519 intents end to end (L6, L7); only erc191 is in the first live run.
- App fees on spend quotes: still sent and echo-checked; if 1Click drops them for confidential swaps the quote fails closed with `QUOTE_MISMATCH` (as for shields).
- The confidential fee: read from the quote (`withdrawFee` and the amounts); its schedule (Q4) is not published.

## NEAR Confidential Balance slices 4, 5 and 6 (branch shield/s4, 2026-12-16)

Brief: Tyler's slices 4 to 6 brief, with `../shielding-build-plan.md` sections 1 to 4 and 6, `../shielding-decisions.md`, `../shielding-research2.md` (F3 to F5), and the open points of slice 3. Branch from shield/s3; main untouched. Skill results: `REVIEW-WDK.md`, "NEAR Confidential Balance slices 4, 5 and 6".

| Requirement | Status | Where | Tests (`confidential-spend.test.js` unless named) |
|---|---|---|---|
| S4 exact-out spend (`EXACT_OUTPUT`), only if the verifier still binds the signed amount to `amountIn` and the receiver to the deposit address | done | `src/confidential-spend.js:checkSpendOptions`, `buildSpendRequest` (swap type), `P:_planSpend`, `P:_spend` (`requirePrivateBalance` before, `checkQuotedInputCovered` after the quote); verifier unchanged | exact-out quote and withdraw (signed amount = quoted input); an intent for the requested output instead of `amountIn` refused, nothing signed; balance below the quoted input after the quote; none held before |
| S4 max. spend | done (`swidge` only) | `P:_spend` (whole balance from the fresh read, exact-in) | whole balance spent; none held; `quoteSwidge` refuses it |
| S4 min. output guard for withdraws and private swaps (and sends) | done (was already in the spend path; now tested for each) | `P:_checkMinAmountOut` in `_quoteSpend` and `_spend` before generate-intent | private swap quote and swidge stopped before the intent; a guard the quote meets passes |
| S4 unshield to the public Intents balance: not built | done (refused) | `src/confidential-spend.js:refuseIntentsBalance` called first in `quoteSwidge` and `swidge`; README "Not supported", API-SPEC 11.14 | `toIntentsBalance` on spend and plain quote/swidge: `ValueError`, zero requests; `false` ignored |
| S5 private send: owner id validation before any request | done | `src/confidential-signers.js:parseOwnerId` (0x + 40 hex with EIP-55 when mixed case; 64 lowercase hex), `checkSpendOptions` | Tron base58, Solana base58, wrong EIP-55, upper-case 64 hex, NEAR name, 39 hex: zero requests, on `quoteSwidge` and `swidge`; EIP-55 test vector accepted and sent in lower case |
| S5 self send only with another asset; same asset in and out for a transfer | done | `balanceRecipient` | self send of the same asset refused (no-op); another owner with another asset refused |
| S5 same verifier and signing path as S3 | done | unchanged `generateSpendIntent`, `submitSpendIntent` | EVM to Solana, Solana to EVM, Tron to Solana, EVM to Tron: signatures verified independently; receiver = recipient instead of deposit address refused |
| S5 docs: shield amounts and timing public, only as private as 1Click, recipient must control the id | done | README "Private send", API-SPEC 11.13, `examples/private-send.js` | readme-examples > private send |
| S6 bridge style A and B, default recommendation, extras of B, fees only "the quote shows them" | done | README "Bridge style", API-SPEC 11.15, `examples/bridge.js` | readme-examples > bridge style (option A; option B step 1 and step 2) |
| Types, exports, API-SPEC, README, CHANGELOG, AGENTS, packed Bare flow with a private send quote | done | `types/src/near-intents-swidge-protocol.d.ts` (`toIntentsBalance`, texts, `@throws`); no new export (no new public type); `tests/bare/packed-flow.js` | check:types; test:bare-packed |

Plan points that were unclear, and the safer reading taken:

- Which option refuses `INTENTS` (brief: "make the option throw"): no option existed, so the new boolean `toIntentsBalance` documents the move and throws `ValueError` before any request, on every `quoteSwidge` and `swidge` (not only spends). The brief names "1Click's Agent API"; research2 says the refusal is in the NEAR Intents Agent API, a different product, and that 1Click's support for the route is open (Q5). The docs say exactly that.
- Max. amount on `quoteSwidge`: a max. spend needs the balance, and a spend preview needs no session and reads no balance (and with `cacheSession: false` reading it would sign). Taken: refused on `quoteSwidge` with `ValueError`, supported on `swidge` only. No `getMaxSwidgeAmount` for the balance: `getConfidentialBalances()` already gives the amount.
- Exact-out balance check: the input is unknown before the live quote. Taken: the balance must hold some of `fromToken` before the quote (no deposit address for an empty balance) and at least the quoted `amountIn` after it, before generate-intent; the read is not repeated.
- Mixed amount options on a spend (found by the module skill): `useMaxAmount` with `toTokenAmount` made the held input amount the exact-out output. Taken: more than one amount option throws `ValueError` before any request (a value check documented by `@throws`, C005). The non-spend path is unchanged (it resolves the mix as before; outside this brief).
- "Self send is allowed only when the recipient equals the owner id and the same asset (reject a no-op)": read as "a recipient equal to the owner id is a private swap; with the same asset it is a no-op and is refused".
- "Same asset in and out when the quote is a transfer": a send to another owner must keep the token; a swap into another owner's balance is refused (unverified flow; near.com classifies same asset as a transfer).
- Owner id case: owner ids are lowercase. Taken: lowercase accepted; for 0x ids, all upper case is accepted (EIP-55 treats single case as unchecked) and mixed case must pass EIP-55; 64-hex ids must be lowercase. The id is sent in lowercase. An EVM and a Tron owner id have the same form; the module cannot tell them apart and does not check that the id ever signed in.
- Shield into another owner's balance: still refused (S2); the brief scopes S5 to spends.
- Bridge option B example withdraws USDT held as `nep141:eth-0xdac...omft.near` (the asset a shield of Ethereum USDT with the same token keeps). Fees: no figures, "the quote shows them".
- Existing tests: 5 slice 3 tests encoded the refusals S4 and S5 lift (`toTokenAmount`, `useMaxAmount` on `swidge`, the FLEX_INPUT message, a private swap to another owner). They were changed to the new behaviour; none was deleted without a replacement.

Unverified until a live test:

- That 1Click generates the transfer of `amountIn` for an `EXACT_OUTPUT` spend quote, and refunds the unused input into the balance (`refundType` `CONFIDENTIAL_INTENTS`).
- That 1Click accepts `CONFIDENTIAL_INTENTS` to `CONFIDENTIAL_INTENTS` with another owner id (L6), and what generate-intent returns for it (assumed the same `imt:` transfer to the deposit address).
- That a Solana or Tron owner id as recipient works (only the formats are checked).
- That the balance credited by a shield of Ethereum USDT is `nep141:eth-0xdac...omft.near` (bridge option B example).
- Q5: whether `CONFIDENTIAL_INTENTS` to `INTENTS` stays for 1Click partners.

## NEAR Confidential Balance red-team fixes (branch shield/s5, 2026-12-16)

Brief: Tyler's s5 brief, from `../shielding-redteam.md` (F1 to F12, ranked fix list, live-only items). Branch from shield/s4; main untouched. Probe payloads of `redteam1216/probes/probe.mjs` became fixtures (`tests/fixtures/confidential/hostile-payloads.json`) and public API tests. Every fix has tests that fail without it (checked by disabling the fix). Skill results: `REVIEW-WDK.md`, "NEAR Confidential Balance red-team fixes".

| Finding | Status | Commit | Where | Tests |
|---|---|---|---|---|
| F1 duplicate JSON keys pass the intent check (high) | fixed | `c17a5bc` | `src/confidential-intent.js:scanPayload` (raw-text scanner, keys per object at any depth) | `confidential-spend.test.js` > the payload verifier: repeated `intents`, `intent`, `receiver_id` (also with an escaped quote), `signer_id`, `tokens`, the token key of the amount; `JSON.parse` of each reads the honest transfer; nothing signed |
| F2 private send to an owner id nobody can sign for (high) | fixed (local checks); the "has this id ever authenticated" check waits for 1Click | `9d7fb4c` | `src/confidential-signers.js:isBurnOwnerId`, `hasOwnerIdChecksum`; `src/confidential-spend.js:checkSendRecipient`; new option `allowUnchecksummedRecipient` | private send: 8 burn ids refused (also with the option), 4 unchecksummed ids refused and sent with the option, own lowercase id allowed for a private swap |
| F3 session token sent to another `baseUrl` (medium) | fixed | `ed50e64` | `src/one-click-client.js:sessionScope` (base url + SHA-256 key fingerprint, private), `src/confidential-session.js` (account, then scope) | `confidential-balance.test.js`: 5 sign-in/read mismatches give `CONFIDENTIAL_SESSION_REQUIRED` with zero requests; same scope shared; no key or fingerprint in output; `confidential-shield.test.js`: 4 quotes without Bearer, two scopes kept apart |
| F4 signed intent lives until the quote deadline (medium) | fixed; default waits for live test L4 | `248c853` | `confidential-intent.js` (deadline cap), `confidentialBalance.maxIntentLifetimeMs` (default 600000, range 1 to 3600000 in the constructor) | quote deadline and 10 min + 1 ms refused; exactly 10 minutes and a configured cap accepted; constructor range. Update after mainnet T4: default and max now 345600000 (96 h), see "Intent deadline fix" |
| F5 `intents.far` accepted (medium) | not pinned (as briefed); configurable; pin waits for the first signed spend, live test L4 | `c01f8a2` | `DEFAULT_VERIFYING_CONTRACTS` (one line), `confidentialBalance.verifyingContracts` | a pin to either contract refuses the other and signs the pinned one; constructor refuses an empty list |
| F6 signature rejection trusts message text (medium) | fixed; the real submit-intent codes wait for a live test | `2acced8` | `src/confidential-spend.js:mapSubmitError` (HTTP 400 or 401 and an exact documented message) | 5 exact pairs give `CONFIDENTIAL_SIGNATURE_REJECTED` with the new text; 422, 403, 404, a gateway echo, another case, a trailing space give `INTENT_OUTCOME_UNKNOWN` |
| F7 loose deadline parsing (low) | fixed | `7ed1170` | `confidential-intent.js:parseDeadline` (strict RFC 3339 UTC) | 12 loose forms refused (RFC 1123, offsets, no zone, hour 24, ...); 4 strict forms signed; a sub-millisecond fraction rounds up |
| F8 nonce layout not checked (low) | fixed (magic and version); the nonce's own deadline is not checked | `86b09fa` | `confidential-intent.js:isVersionedNonce`, `intents-nonce.js` exports | all-zero, bytes 0 to 31, version 1, wrong magic refused |
| F9 free-text memo signed (low) | fixed; whether 1Click ever sends a memo waits for a live test | `86b09fa` | `confidential-intent.js:checkTransfer` | a free-text memo and a single space refused; an empty memo signed |
| F10 trailing bytes and `\u` escapes signed (low) | fixed | `7ed1170` | `confidential-intent.js:decodePayload`, `scanPayload` | leading and trailing whitespace, escapes in a value and a key refused; `JSON.parse` reads the honest transfer |
| F11 session expiry from the server number (low) | fixed | `93bb541` | `src/one-click-client.js:authenticate` (60 to 86400 s) | 59, 86401, `1e400`, a string refused, no session kept; 60 and 86400 accepted |
| F12 concurrent spends (low) | fixed (fail fast) | `96a66be` | `src/confidential-spend.js:withSpendLock`, `P:_spend`, `P:_runSpend`; reason `SPEND_IN_PROGRESS` | same owner refused with zero requests (also another account object), released after success and failure, another owner not blocked |

Docs: `1e92aad`. Follow-up commits from the WDK skill passes (`b765028`, `d57c082`, `9c9bb25`, `570c4c7`, `343519c`, `b1c2a6a`, `fb3b2f2`, `b1c4467`, `913be47`, then the REVIEW-WDK commit): JSDoc, tests and small refactors. Behaviour changes in them: the not-an-owner-id check of a spend recipient moved from `checkSpendOptions` into `checkSendRecipient` (still before any request, now after the owner check); `dropSession` split from `dropAllSessions`; the F5 runtime check of contract names removed (C005, see the readings below). No rule was loosened otherwise.

Plan points that were unclear, and the safer reading taken:

- F1 scanner: `JSON.parse` still checks the syntax first; the scanner then reads the raw text for keys and escapes. A repeated key is refused even when both copies are equal. Keys are compared after decoding, so a key and its escaped form also count as repeated (escapes are refused anyway since F10).
- F2 checksum: an id with no letters has no checksum either, so it needs the option too. The owner's own id is exempt (a private swap). `getConfidentialAccountId()` keeps returning lowercase (public API unchanged), so a recipient who shares that value needs the option or must give the EIP-55 form; docs say so. Accepting a Tron `T...` address (it has a base58check checksum) as a recipient would remove that friction for Tron owners; not done here (it changes the refused-format rule of S5), left for Tyler. Done in s6 (see below). Burn patterns: a `0x` id below `0x10000` (zero, precompiles, `0x...dEaD`), `0xdead` plus zeros, one repeated hex digit; Solana: all-zero and one repeated digit (the brief named only all-zero; a repeated digit is not a usable key either).
- F3 fingerprint: SHA-256 of a module prefix plus the key, not an HMAC with a per-process random key: the fingerprint never leaves the process, the key is high entropy, and the balance tests mock `randomBytes`. Only the 401 of a scope drops that scope; dispose and `clearConfidentialSession()` drop every scope.
- F4: the cap is checked after the quote deadline rule, so a deadline past both reports the quote deadline. Range 1 to 3600000 ms, like `sessionDeadlineMs`.
- F5: `verifyingContracts` is typed as a list of the two known contracts, so for typed callers the setting can narrow but never widen the check. A runtime check of the names was added first and then removed in the skill run: the type already guarantees it, and WDK C005 forbids re-validating a typed parameter (the repo's recorded decision). An empty list, which the type allows, throws `ValueError`. A plain JS caller who writes another contract name only loosens their own setting.
- F6: "documented" read as the 1Click docs (three lowercase messages, `../shielding-research2.md` 1.3 and 1.4) plus the OpenAPI spec (`Signature verification failed`, HTTP 401 of auth; HTTP 400 "Invalid signature or intent data" of submit-intent). Statuses limited to 400 and 401; any other 4xx is unknown. The CONFIDENTIAL_SIGNATURE_REJECTED message now also tells the caller to check the status first, because a refused intent stays signed until its deadline.
- F7: a fraction of 1 to 9 digits is allowed (Rust chrono writes up to 9); leap second 60 is refused. The old error text ("the deadline is not a valid date") is kept.
- F8: only the magic and version are checked (as briefed). The red-team suggestion to also compare the nonce's own deadline with the payload deadline is not done: the nonce layout belongs to 1Click and the contract, and a mismatch is refused on chain. Waits for live test L4 (the first real generated nonce). Update after mainnet T4: done; the nonce deadline must not be after the payload deadline (T4's equals it).
- F10: whitespace before the opening brace is refused too (the brief named trailing bytes; the same reasoning applies).
- F11: the brief's range (1 minute to 24 hours) was used, not the red-team's "clamp to `sessionDeadlineMs`" (the sign-in payload deadline is a different quantity from the token lifetime).
- F12: fail fast was picked (as briefed), keyed by owner id rather than the account object, so two account objects or two families with the same 20 bytes share one lock. Per process only.

Existing tests changed because a new rule contradicts them (none deleted):

- F2: two private send cases (Solana to EVM, EVM to Tron) now pass the EIP-55 form of the recipient.
- F3: three tests that signed in without the API key or base url they then used now sign in with the same configuration.
- F4: the generated intent fixtures (`spendPayload`, packed Bare flow) now have a deadline 5 minutes ahead instead of the quote deadline; the "deadline equal to the quote deadline" case sets a 1-hour cap; the spacing test uses the 5-minute deadline.
- F6: the `timestamp validation failed` with HTTP 422 case moved to the unknown cases; the refusal message tests expect the new text.
- F8: the intent nonce fixture (`DUMMY_INTENT_NONCE`, packed Bare flow) is now a versioned nonce.
- F9: the "transfer with a memo" case now signs an empty memo.
- F11: the non-positive lifetime case expects the new range message.

Waits for a live test (never against mainnet funds for F1):

- F1: whether the deployed intents contract and the private shard refuse duplicate keys (the module now refuses them first either way).
- F2: whether 1Click can tell if an owner id has ever authenticated (would let the module warn on a never-used id).
- F3: whether 1Click binds the session token to the partner API key.
- F4 (L4): 1Click's real generated intent deadline, and whether a refused or timed-out signed intent can still execute later. The 10-minute default may need to change. Update after mainnet T4: the deadline is the requested one plus 72 hours, the default is now 96 hours; whether a refused intent can still execute later stays open (question for 1Click).
- F5 (L4, the first signed spend): which verifying contract 1Click uses for confidential spends; then pin `DEFAULT_VERIFYING_CONTRACTS`.
- F6: the exact HTTP statuses and messages of submit-intent for a bad signature, a used nonce and an expired deadline.
- F8: the layout of a real generated nonce (salt, deadline field).
- F9: whether 1Click ever sends a memo on a spend intent, and whether it uses it.

## NEAR Confidential Balance s6: ready for the mainnet tests (branch shield/s6, 2026-12-16)

Brief: `../shielding-s6-brief.md`. Branch from shield/s5; main untouched. Skill results: `REVIEW-WDK.md`, "NEAR Confidential Balance s6".

| Brief step | Status | Where | Tests |
|---|---|---|---|
| 1 Private send to a Tron `T...` address | done | `src/confidential-signers.js:parseOwnerId` (a valid `isTronAddress` is read as its `0x` owner id, the same derivation as the Tron owner's `getOwner`), `hasOwnerIdChecksum` (a `T...` address counts as checksummed, base58check); `src/confidential-spend.js:checkSendRecipient` (message); JSDoc, `types/`, README "Private send", API-SPEC 11.13, CHANGELOG, AGENTS | `confidential-spend.test.js` > private send: quote and swidge to `TRON.address` send `TRON.accountId` without `allowUnchecksummedRecipient`; a Tron owner's own `T...` address is its own id (same asset refused as a no-op); the Tron zero address is a burn id (quote and swidge, zero requests); a `T...` address with a wrong checksum is not an owner id (replaces the old "Tron base58 address" refusal case) |
| 2 Mainnet harness L1 to L9 | done, outside the repo | `../mainnet-harness/shield/` (not committed here): `run.mjs`, `cases/L1` to `L9`, `config.json`, `install.mjs` (npm pack, tarball install), `lib/` (gates, guards, results), README "NEAR Confidential Balance tests" | `../mainnet-harness/shield/selftest/` |
| 3 Harness self test without network | written in s6, first run in s7 (passes, see s7 below) | `../mainnet-harness/shield/selftest/shield.test.mjs`, fakes adapted from `tests/bare/packed-flow.js` | every L test dry and live against fakes, stop rule, gates, secret scan |
| 4 Live-only checklist | done | below | |

L numbering: the brief's order is used (L1 sign-in, L2 dry shield quote, L3 shield, L4 withdraw, L5 private swap, L6 exact-out, L7 private send, L8 `createShieldDeposit`, L9 Tron or Solana sign-in). `../shielding-build-plan.md` section 5 numbers the same tests differently (its L2 shield is L3 here, its L3 private swap is L5, its L4 withdraw is L4 here and stays the gate, its L5 Tron `createShieldDeposit` is L8 here on Arbitrum, its L6 and L7 are L7 and L9, its L8 Core run and L9 BTC dry quotes have no L test here). s7 corrections: the plan's L5 Tron `createShieldDeposit`, L6 Solana send and withdraw, L8 Core run and L9 BTC dry quotes are now the optional harness tests L10 to L13 (the plan's L6 is not the harness L7, which sends to an EVM owner); the full mapping is in the harness README, "How this differs from plan section 5". Refs in this file to the verifying contract pin say L4, the first signed spend (fixed in s7 where they said L3).

### Live-only checklist, mapped to the L tests

Tick each item from the results files Tyler sends back (`../mainnet-harness/shield/results/`). "Observed" names the results field.

- [ ] L1: erc191 sign-in works with our partner key; empty balance; `X-API-Key` on the auth and balance requests is harmless (slice 1 open points). Observed: `session.secondsToExpiry`, `balance.entries`.
- [ ] L2, L3: Q2, does a shield quote need the session (Bearer)? Observed: `Q2 shield quote without a session` (L2), `Q2 live shield quote carried the session` (L3).
- [ ] L3, L8: first real shield quotes and credits (slice 2 open points); Q6 for USDT0 on Arbitrum. Observed: `balance asset id after a USDT0 shield`, `matches config tokens.balanceUsdt`, credited amount.
- [ ] L4 (the gate): a withdraw completes; `GET /v0/status?depositAddress=` tracks a spend to completion (slice 3). Observed: `finalStatus`, payout tx hash.
- [ ] L4: F5 and Q1, which verifying contract 1Click uses. Then pin `DEFAULT_VERIFYING_CONTRACTS` (code change). Observed: `intent.verifyingContract (Q1, F5)`.
- [x] L4: F4, 1Click's real intent deadline; decide whether the 10-minute `maxIntentLifetimeMs` default stays. Observed: `intent.deadline (F4)`, `intent.secondsToDeadline (F4)`. Answered by mainnet T4 (2026-12-17, correlation id 9fd2fcdd-e105-4173-93c7-782c3ccbfc0c, `../triage-T4-intent-deadline.md`): requested deadline 30 minutes, quote deadline = intent deadline = nonce deadline = 2026-12-20T18:41:45.868Z, 260999 s after the check; the module refused it before signing (10-minute cap). The quote deadline is the requested one plus exactly 72 hours, to the millisecond (inferred from the timestamps; `quoteRequest.deadline` was not stored in the fixture). The default did not stay: `maxIntentLifetimeMs` default and max are now 345600000 (96 h), the nonce deadline check is added, and both submit errors carry `intentDeadline` (see "Intent deadline fix" below). The live retest of T4 is still open.
- [ ] L4: F8, the layout of a real generated nonce. Observed: `intent.nonceHeader (F8)` (magic, version, salt). T4 decoded it with a scratch script: magic 5628f6c6, version 0, salt e110f317, deadline field equal to the payload deadline, bytes 17 to 31 random (the "start time" slot is not a time). Stays open until a signed spend records it.
- [ ] L4 to L7: F9, does 1Click send a memo on a spend intent. Observed: `intent.memo (F9)` (any memo is refused before signing, so a memo shows as a failed test).
- [ ] L4: the generate-intent payload shape for a CONFIDENTIAL_INTENTS source (slice 3: field order, treasury token id). Observed: `intent.topLevelKeys`, `intent.kind`, `intent.tokens`.
- [ ] L4: the spend deposit address is a NEAR account id, with no memo (slice 3). Observed: `spend deposit address (a NEAR account id?)`.
- [ ] L4 to L7: Q2 for spends, the Bearer on the live spend quote is accepted. Observed: `Q2 live spend quote carried the session`.
- [ ] L4 to L7: F6, submit-intent statuses and messages. Observed: `submitIntent.httpStatus (F6)`, `submitIntent.message (F6)`. Only a failure shows the refusal codes; the L tests never send a bad signature on purpose, so the codes for a bad signature, a used nonce and an expired deadline stay open unless a test fails that way.
- [ ] L5: a private swap inside the balance (C_I to C_I, same owner).
- [ ] L6: an exact-out spend signs `amountIn` and refunds the unused input into the balance (slice 4). Observed: `exact-out: balance went down by`, `exact-out: quoted input (signed)`, `exact-out: unused input refunded into the balance`.
- [ ] L7: C_I to C_I to another owner id is accepted, and generate-intent returns the same `imt:` transfer to the deposit address (slice 4). With `secondOwnerId` unset the recipient is an EVM owner. A Solana owner id or a Tron `T...` address as recipient is covered only if Tyler sets `secondOwnerId` to one (then the harness cannot read that balance itself).
- [ ] L8: `createShieldDeposit` paid by another account credits the owner.
- [ ] L9: raw_ed25519 (Solana) or tip191 (Tron) sign-in and balance read. Spends by these owners are not in the L tests.
- [ ] Optional L10 (plan L5): `createShieldDeposit` from Tron, paid by Tron account 0, credits the owner; the asset id a Tron USDT shield credits. Observed: `balance asset id credited`. Read the L10 dry run first: 1Click's 100 USD minimum for a Tron origin may refuse 5 USDT.
- [ ] Optional L11 (plan L6): a private send to a Solana owner id arrives, and a `raw_ed25519` max. withdraw to Solana completes. Observed: `Solana owner balance of the token before the withdraw`, the second `intent.*` set.
- [ ] Optional L12 (plan L8): a private swap on a protocol WDK Core built (review evidence for M18 on mainnet). Observed: `Core path`.
- [ ] Optional L13 (plan L9, Q3, dry only): the 1Click answer to a BTC shield quote into `nbtc.bridge.near` and `btc.omft.near`, and whether its signature verifies. Observed: `BTC to <asset>: HTTP status`, `quote signature`.
- [ ] Not in L1 to L13: F1 (does the contract or the private shard refuse duplicate keys: testnet only, never mainnet funds), F2 (can 1Click tell whether an owner id ever signed in: a question for 1Click), F3 (is the session token bound to the partner key: needs a second key), F4 second half (can a refused or timed-out intent still execute later: needs a deliberate failure), Q3 BTC beyond a dry quote (a live BTC shield stays blocked by the signature issue), Q5 C_I to INTENTS, app fees on confidential quotes (the harness sends none), the credited asset of an Ethereum USDT shield (bridge option B example), the 401 wording for a revoked token.

### Run notes

- The harness loads the module from the packed tarball: `install.mjs` runs `npm pack` in this repo (the tarball goes to `../mainnet-harness/shield/pkg`, so this tree stays clean) and installs it there; every results file names the tarball, its sha256 and the commit. The self test can also use the packed install `npm run test:bare-packed` leaves in `tmp/` (git-ignored).
- Live runs are gated three ways: `--live` plus `NEAR_INTENTS_MAINNET_TEST=1`, prerequisites in `results/state.json` (`PREREQUISITES` in `shield/lib/gates.mjs`: L2 to L6 in a chain, L7 and L8 after L4, L9 after L1 only, optional L10 after L4, L11 after L7, L12 after L5, L13 none; fixed in s7, it said "nothing after L4 runs until L4 passed", which L9 does not follow), and caps from `config.json` (code ceilings 10 per test and 50 in total; shipped config 16.5 for L1 to L9, 24 with the optional tests, of 25).

## NEAR Confidential Balance s7: docs match the code, harness gaps (branch shield/s7, 2026-12-16)

Brief: Tyler's s7 brief, from `../docs-vs-code.md` (the docs vs code report of shield/s6). Branch from shield/s6; main untouched. Skill results: `REVIEW-WDK.md`, "NEAR Confidential Balance s7".

| Report item | Status | Change |
|---|---|---|
| W1 API-SPEC 3.2 spend `ValueError` row said exact-out spends are refused (C72) | fixed (doc) | Row now matches the d.ts `@throws`: more than one amount option, `useMaxAmount` on `quoteSwidge`, `FLEX_INPUT` or a swap type that does not match the amount option. API-SPEC 3.3 row: `swidge` accepts `useMaxAmount`. |
| W2 verifying contract pin "after live test L3" | fixed (doc) | API-SPEC (the 11.3 settings table and 11.9), CHANGELOG, AGENTS and this file: it waits for the first signed spend, live test L4. |
| W3 "no `transactions`" (C63) | fixed (doc) | README Spend and API-SPEC 3.3: `transactions: []`. |
| W4 three signature messages (C67) | fixed (doc) | README lists the four the code accepts. |
| W5 EIP-55 sentence (C80) | fixed (doc) | README Known limitations: private send recipients are the exception. |
| W6 option list (C13) | fixed (doc) | README: `toConfidentialBalance`, `fromConfidentialBalance`, `allowUnchecksummedRecipient`, `toIntentsBalance`. |
| W7 CHANGELOG "`EXACT_INPUT` only" (C73) | fixed (doc) | Points to the next entry (exact-out and max.). |
| W8 harness prerequisites (C103) | fixed (harness README, this file) | The real `PREREQUISITES`: L9 needs only L1. |
| W9 "no memo" (C59) | fixed (doc) | README and AGENTS: an empty memo is accepted. |
| C106, M1 to M4 harness vs plan section 5 | added, outside the repo | Optional L10 (Tron-paid `createShieldDeposit`), L11 (Solana owner: private send in, `raw_ed25519` max. withdraw to Solana), L12 (private swap through WDK Core, `registerProtocol` and `getSwidgeProtocol`), L13 (BTC shield dry quotes, never live). Same gates, caps, stop rule and secret scan; `optional` command; prerequisites L10 after L4, L11 after L7, L12 after L5. Harness README maps every plan item and says where and why the order and amounts differ. |
| C14, C30, C44, C55 undocumented | documented | README config row `confidentialBalance` with ranges and defaults (API-SPEC 4 defaults added), balances keep only `source: 'private'` entries (README; API-SPEC 11.2 had it), `useMaxAmount` on a shield (README, API-SPEC 5.3 and 11.8, JSDoc and d.ts of `toConfidentialBalance`), the token list read before the balance read when it is not cached (README step 1, API-SPEC 11.10 step 2). |
| C97 `--config`, `--results` | documented | Harness README. |
| C84 reasons reachable | verified, no test added | Traced one by one: every one of the 21 `NearIntentsErrorReason` values already has a public-API test that asserts class, reason and message (table below), and every throw site of a reason is executed by the suite (none is in the coverage report's uncovered lines). A catalogue test with one more scenario per reason was written, then removed after the wdk-review-tests pass (R3: "merge test cases that cover the same scenario"; it repeated these tests with weaker assertions). Reasons no public call can reach: none. |

Reason to test (file > test):

| Reason | Test |
|---|---|
| `CHAIN_ID_READ_FAILED` | discovery > should throw a CHAIN_ID_READ_FAILED error when the EVM account's provider fails to return its chain id; quote-swidge (line 1665) |
| `BALANCE_READ_FAILED` | swidge > should throw ProviderError for a raw error of a token balance read |
| `NETWORK_FEE_ESTIMATE_FAILED` | swidge > should throw ProviderError for a raw error of a fee estimate |
| `DEPOSIT_SEND_FAILED` | swidge > should throw SwidgeError DEPOSIT_SEND_FAILED with the swidge id for a TransferError of the deposit send |
| `DEPOSIT_OUTCOME_UNKNOWN` | swidge > should throw ProviderError DEPOSIT_OUTCOME_UNKNOWN with the swidge id for %s of the deposit send |
| `MISSING_TX_HASH` | swidge > should not report a deposit the wallet returned no hash for |
| `NOT_A_CHAIN_TX_HASH` | swidge > should not report the UserOperation hash of an ERC-4337 account that pays the fee in the source token; should not report the relay transfer id of a Tron gas-free account |
| `QUOTE_PROVIDER_ERROR` | quote-swidge > should wrap %s in a provider error |
| `UNSUPPORTED_CHAIN` | discovery > should throw an UNSUPPORTED_CHAIN error for %s |
| `UNSUPPORTED_TOKEN` | discovery > should throw an UNSUPPORTED_TOKEN error for %s |
| `POLICY_VIOLATION` | quote-swidge > should throw a swidge error if a wallet policy denies the estimate |
| `ACCOUNT_DISPOSED` | quote-swidge > should throw a swidge error if the account has been disposed |
| `QUOTE_ALREADY_USED` | swidge > should throw QuoteAlreadyUsedError when a quote comes back with a used deposit address; confidential-spend > should throw a QuoteAlreadyUsedError for a deposit address this process already used, before the intent |
| `QUOTE_EXPIRED` | swidge > should throw QuoteExpiredError QUOTE_EXPIRED for a quote at its deadline; confidential-spend > should throw a QuoteExpiredError 'QUOTE_EXPIRED' for a live quote past its deadline |
| `QUOTE_STALE` | swidge > should throw QuoteExpiredError QUOTE_STALE for a quote signed more than maxQuoteAgeMs ago |
| `NOT_FOUND` | discovery > should throw an error for HTTP %i without retrying (404) |
| `RATE_LIMITED` | discovery > should throw an error for HTTP %i once the retries are used up (429) |
| `INVALID_RESPONSE` | discovery > should throw an INVALID_RESPONSE error for a body that is not valid JSON; confidential-spend > should throw a QuoteVerificationError 'INVALID_RESPONSE' for a quote with a deposit memo |
| `INTENT_SIGN_FAILED` | confidential-balance > should throw a ProviderError INTENT_SIGN_FAILED if the wallet fails to sign; confidential-spend > should throw a ProviderError 'INTENT_SIGN_FAILED' if the wallet fails to sign, and submit nothing |
| `INTENT_OUTCOME_UNKNOWN` | confidential-spend > should throw a ProviderError 'INTENT_OUTCOME_UNKNOWN' with the id and the original as cause on a timeout, without a retry |
| `SPEND_IN_PROGRESS` | confidential-spend > should throw a SwidgeError 'SPEND_IN_PROGRESS' for a second spend of the same owner, with zero requests |
| `NONCE_SALT_READ_FAILED` | confidential-balance > nonce salt > should throw a ProviderError NONCE_SALT_READ_FAILED for %s, before anything is signed; should keep the network error as the cause of NONCE_SALT_READ_FAILED; confidential-spend > should throw a ProviderError 'NONCE_SALT_READ_FAILED' if the salt of intents.near cannot be read for the sign-in, with 'cacheSession' false, and sign and quote nothing |
| M19 packed Bare run | verified | `npm run test:bare-packed` passes on Bare 1.40.0 (quote, swidge, status, session, balance, shield quote, spend and private send quote from the packed Bare entry). |
| M24 `.env.example` | verified | Lists `NEAR_INTENTS_API_KEY` (empty) and `APP_NAME` (placeholder `your-app-name`, which the module treats as unset): the two variables the examples and tests read (`process.env` grep of `examples/`, `tests/`, `scripts/`, `src/`). No JWT or private key pattern in the tracked files. |
| Code found wrong | none | Every WRONG item was a stale doc; no behaviour changed. |
| Harness self test and guard test | run, pass | `node --test shield/selftest/`: 22 of 22 (4 new for L10 to L13, plus new gate, config and CLI checks). `guard.test.js` (older harness) did not run before (no `@jest/globals` next to it): the harness now has a `package.json` (type module, no dependencies) whose `test:guard` runs the module repo's jest with `modulePaths` pointing at its `node_modules`; 20 of 20 pass. |

Still UNVERIFIED in the report and not changed here: C23 and C77 (Solana and Tron owner ids, a Tron `T...` recipient) are covered by `confidential-balance.test.js` and `confidential-spend.test.js`, not by the offline probe; the live cause of C46 (Bitcoin signatures) is the known 1Click issue.

## Nonce salt fix (branch fix/nonce-salt, 2026-12-17)

Live bug from the mainnet run T1 (`../triage-T1-auth401.md`): every NEAR Confidential Balance sign-in failed with 1Click HTTP 401 `signature verification failed`, because the nonce carried the hardcoded salt `e110f317` and intents.near had rotated its salt (`current_salt` `252812b3`, `is_valid_salt("e110f317")` false). Spends were not affected (1Click builds their nonce).

| Item | Status | Evidence | Test |
|---|---|---|---|
| Read the salt from intents.near | done | `src/intents-nonce.js` `fetchCurrentSalt` (NEAR RPC `query` `call_function` `current_salt` on `intents.near`, finality final, answer decoded from bytes to a JSON string, `/^[0-9a-f]{8}$/`), `getCurrentSalt` (5 minute cache per fetch function and url); `src/confidential-balance.js` `openConfidentialSession` reads it before signing | confidential-balance > nonce salt (all) |
| `confidentialBalance.nearRpcUrl` | done (default changed by fix/salt-rpc, below) | was default `https://rpc.mainnet.near.org`; https only, no credentials (`parseServiceUrl`, shared with `baseUrl`) | confidential-balance > should throw a ValueError if nearRpcUrl is ... |
| `nonceSalt` override | done | set, the RPC is not called and nothing is cached | confidential-balance > should use the 'nonceSalt' and 'sessionDeadlineMs' configuration, without reading the salt; should read no salt for a refused sign-in with a configured salt |
| Fail closed, no fallback | done | `ProviderError` `NONCE_SALT_READ_FAILED` before `account.sign` on network error, timeout, non-2xx, non-JSON or a bad salt | confidential-balance > should throw a ProviderError NONCE_SALT_READ_FAILED for %s (12 shapes), timeout, cause; confidential-spend (swidge with `cacheSession` false) |
| At most one RPC call per sign-in | superseded by fix/salt-rpc (below): up to 2 calls per url on transient failures | was one request, never retried; cached for 5 minutes; a failed read is not cached; a refused sign-in drops the salt | confidential-balance > should reuse the salt for 5 minutes ...; should read the salt again once ...; should read the salt again on the sign-in after a refused one; should keep the cached salt when the sign-in fails for another reason |
| Auth hint | done | `src/errors.js` `mapAuthRejection`: `signature verification failed` and `invalid salt` add the stale salt / unknown or locked signer hint | confidential-balance > should throw a ConfidentialSwapError CONFIDENTIAL_AUTH_REJECTED for %s |
| Fake sign-in behaves like the contract | done | `tests/support.js` `contractAuth` (signature per standard, signer, intents.near, versioned nonce with the current salt, else 401) and the fake NEAR RPC; same checks in `tests/bare/packed-flow.js` | confidential-balance > should fail a sign-in with the stale salt e110f317, as intents.near does, with a valid signature |

Existing tests changed by the fix: the sign-in fixtures of `confidential-balance.test.js` and `core-confidential.test.js` (new nonce, re-signed with the same keys), every test that counted fetch calls around a sign-in (one more call, the salt read), the shield and README tests (canned wallet signatures replaced by real signatures of the throwaway EVM key), the spend fixtures' nonce header (the current salt; spends do not check it), and the `nonceSalt` validation message (example `0a0b0c0d`).

Open for Tyler: the docs page that says "production salt e110f317" (llms-full.txt) is stale; report it to the docs team. An opt-in live check (`simulate_intents` with throwaway keys for erc191, raw_ed25519 and tip191) is not added here (no live calls from this repo); run it in the harness before T10 and T21.

## NEAR RPC fallback for the salt read (branch fix/salt-rpc, 2026-12-17)

Live failure from the mainnet run T12 (2026-12-17 21:05 UTC): `ProviderError` `NONCE_SALT_READ_FAILED` (HTTP 429) from the default NEAR RPC `https://rpc.mainnet.near.org`, which NEAR deprecated for production and rate limits heavily. Every integrator on the default would hit it. `https://rpc.fastnear.com` answered the same view call with 200. We could not check NEAR's current list of recommended public RPCs (no web search here); the docs say so.

| Item | Status | Evidence | Test |
|---|---|---|---|
| Ordered default list | done | `src/intents-nonce.js` `DEFAULT_NEAR_RPC_URLS` = fastnear, then rpc.mainnet.near.org; `nearRpcUrlsOf` | confidential-balance > nonce salt > should read the salt from the second default NEAR RPC when the first answers HTTP 429 twice |
| `nearRpcUrl` as a list | done | a string or 1 to 5 https urls without credentials (`validateConfidentialBalanceConfig`); types `string \| string[]` | confidential-balance > should throw a ValueError if nearRpcUrl is an empty list / lists 6 urls / lists an http url / lists a url with credentials; `tests/types/usage.ts` |
| Retry and fall back only on transient failures | done | `fetchCurrentSalt`: HTTP 429, 5xx, timeout, network error: one retry after `retryDelayMs` (cap 1 s), then the next url | should read the salt from the same NEAR RPC after an HTTP 429 and a wait of 'retryDelayMs'; should try the second default NEAR RPC after %s twice on the first; ... without a retry, when the first does not answer ...; packed Bare flow (429 on fastnear) |
| Bounded time | done | each url gets `timeoutMs / urls` for its attempts and wait | should end the read within 'timeoutMs', the wait before a retry included; should throw ... when no NEAR RPC answers within 'timeoutMs' |
| Fail closed on a malformed answer | done | not JSON, no salt, another HTTP status: stop at once, no retry, no other url, no fallback salt | should throw ... for %s from the first NEAR RPC, with no retry nor other url (13 shapes); should neither retry nor try another NEAR RPC after a malformed answer ... |
| Error lists urls, no secrets | done | message `<origin>: <outcome>, then <outcome>; ...`, origin only | should throw ... naming every NEAR RPC tried ...; should name only the origin of a NEAR RPC url ... |
| Cache per fetch and url list | done | key `JSON.stringify(urls)` in the per-fetch `WeakMap`; dropped on a refused sign-in as before | should keep the salt cache per NEAR RPC url list ...; should keep the salt cache per fetch function ...; should read the salt again on the sign-in after a refused one |

Not verified: the red run of the new tests against the old `src/` (the git stash and checkout needed for it were not approved in this session). By reading: the old code posts to rpc.mainnet.near.org first, never retries and has no list option, so every new fallback, retry, list and message test fails on it.

## One owner per wallet (branch feat/canonical-owner, 2026-12-17)

Brief `../canonical-owner-brief.md`, approved by Tyler. Design: `DESIGN-OWNER.md`, API-SPEC 11.1.1, REVIEW-WDK "Design note for reviewers: one owner per wallet".

| Item | Status | Evidence | Test |
|---|---|---|---|
| 1 Owner rule, override, WDK fit | done | `src/confidential-owner.js` `resolveConfidentialOwner`: EVM account 0, else Solana account 0, else Tron account 0; `owner: { family, index, blockchain }`; public reference `confidentialBalance.owner` because core gives a protocol only its own account (M8) | confidential-owner > resolveConfidentialOwner > default rule (5 wallet mixes), override (family, index, blockchain, missing family) |
| 2 Shields land in the owner's balance; spends only from the owner | done | `_shieldRecipient`, `_spendOwner` and `authenticateConfidentialBalance` check `_foreignOwner()` before any request | should shield from a Solana account into the EVM owner balance (quoteSwidge, createShieldDeposit, no account, smart account); should refuse a spend from %s before any request; private send; sign-in |
| 3 Owner id and balance on every instance | done | `_ownerId`, `_balanceRequest`, `ownerSessionAccount` (owner-id index in `confidential-session.js`, same scope only) | getConfidentialAccountId on 5 bindings; should read the owner's balance with the owner's session, signing nothing; session required naming the owner; other base url; disposed owner; cleared owner; settlement of another account's shield |
| 4 Refuse owners that cannot sign | done, revised 2026-12-18 | one rule `ownerRefusal` for both paths (see "Owner lock and gasless owners" below): ERC-4337, Tron gas-free, unknown gasless refused; Solana gasless and EVM 7702 gasless allowed; Bitcoin-only: `CONFIDENTIAL_OWNER_UNSUPPORTED`, no fallback to another family | should refuse an ERC-4337 smart account / Tron gas-free as the owner; gasless and smart accounts: one owner rule on both paths; Bitcoin-only wallet; ERC-4337 account at the owner address is not the owner |
| 5 Migration | docs only | a private send from the old owner already does it with every check; no helper (README Choosing the owner, API-SPEC 11.1.1) | |
| 6 Docs | done | README "Choosing the owner" (rule, override, wallet table, setup example `examples/private-balance.js`, behaviour table, seed recovery, migration, limits, wording), errors table; API-SPEC 2, 3.2, 3.3, 4, 6.2, 6.4, 8.4, 11.1.1, 11.3; CHANGELOG; AGENTS; REVIEW-WDK | readme-examples > choosing the owner (3 tests through real WDK core) |
| 7 Tests fail before | done | `tests/confidential-owner.test.js` failed to load on the old source (no `resolveConfidentialOwner` export); seed stability: same owner from two wallets of one seed, same id on every instance | npm test, lint, check:types clean |

Open for Tyler: the default owner depends on the wallets an app registers (adding an EVM wallet to a Solana-only wallet changes the default; the docs tell apps to store the reference). (Resolved 2026-12-18: the per-instance and canonical rules for gasless accounts were different; now one rule.) Not run: live tests (none needed for this change, and none approved).

## Owner lock, status on non-owner instances, gasless owners (branch feat/canonical-owner, 2026-12-18)

Brief: Tyler's message of 2026-12-17 (module change approved; lock approved; gasless left to us).

| Item | Status | Evidence | Test |
|---|---|---|---|
| 0 Merge main (shielding-rc6, c41b7aa) | done | conflicts in AGENTS, REVIEW-WDK, `tests/types/usage.ts`; main's status rule kept, the branch rule "shields and spends have no 1Click status" dropped (it was only in AGENTS and the usage comment) | full CI on the merge commit |
| 0 Status on a non-owner instance | done | `getSwidgeStatus` `_statusSession`: the owner's cached session through the owner-id index, same scope, none with `cacheSession: false`; never signs; a 401 drops the owner's session; the error names the owner account | confidential-owner > status from another account (6 tests, 4 failed before) |
| 1a Owner record and stored check | done | `ownerRecordOf`, `storedOwner` (`CONFIDENTIAL_OWNER_MISMATCH`), record validation in `checkResolveOptions` | confidential-owner > owner lock > owner record (round trip, stored kept after an EVM wallet is added, other seed refused, missing family, now a smart account, 5 malformed records, conflicting and matching `owner`) |
| 1b Discovery | done | `src/confidential-owner-lock.js`: candidates (choice, EVM 0, Solana 0, Tron 0, once per id, refused accounts skipped), one sign-in and balance read each, funded first, `otherBalances`, rule if none; `discover: false`; `config` required | owner lock > discovery (funded non-default, several funded, none funded, discover false, no config, one candidate per family, smart EVM skipped, smart EVM still refused with no funds, choice first, choice by blockchain, refused sign-in not retried, cacheSession false, owner left signed in) |
| 1c Docs | done | README "Locking the owner" and example (`createPrivateWallet` with `savedRecord`, `mergeIntoOwner`); DESIGN-OWNER; API-SPEC 6.2, 6.4, 8.4, 11.1.1, 11.1.2, 11.3; CHANGELOG; AGENTS; REVIEW-WDK | readme-examples > choosing the owner (discovery, stored record, merge by private send from Tron, move from Solana) |
| 2 Gasless and smart owners | done | one rule `ownerRefusal` for both paths; published tarballs read (DESIGN-OWNER table with file:line); EVM 7702 gasless told apart by `delegationAddress` | gasless and smart accounts: one owner rule on both paths (18 failed before) |
| 3 Tests fail before | done | status 4, gasless 18 (run against the previous `src/` exported to an ignored scratch copy), lock 32 (run before the code existed) | `npm run test:coverage`, lint, check:types, test:bare, test:bare-packed |

Open for Tyler: no gasless owner has signed in on mainnet; discovery looks at account index 0 only (plus the `owner` choice); discovery prompts once per candidate on a hardware wallet (hence `discover: false`).

## Rejected spends, tracking, support path (branch fix/tracking-errors, 2026-12-18)

Brief: Tyler's message of 2026-12-18 (module change approved). Supersedes F6 above (exact-message rejection) and the T7 rule "keep `INTENT_OUTCOME_UNKNOWN` for a 400".

| Item | Status | Evidence | Test |
|---|---|---|---|
| 1 Rejected spends | done | `mapSubmitError`: 400, 401, 422 to `CONFIDENTIAL_SUBMIT_REJECTED` (`outcome: 'rejected'`), everything else `INTENT_OUTCOME_UNKNOWN` (`outcome: 'unknown'`); `CONFIDENTIAL_SIGNATURE_REJECTED` folded in (CHANGELOG); settlement wait `NOT_EXECUTED` after one read, `unexpectedAfterRejection` on a change | confidential-spend > the submission; > waitForConfidentialSettlement of a spend > of a failed submission; readme-examples > spend |
| 2 Tracking audit | done | GET retries on 408, 429 (Retry-After), 5xx, timeout, network error already in the client (status and balance tests); new: the wait's `signal` reaches reads in flight and the retry backoff (`linkSignals`), a `cacheSession: false` wait signs once (`openReadSession`); expiry mid-wait is a typed error, never a signature; 404 grace for public ids, none for confidential; malformed bodies fail closed; all seven OpenAPI statuses mapped (API-SPEC 3.5 table) | swidge-status > abort, FAILED, timeout, REFUNDED; confidential-shield > confirming the shield (abort in flight and in backoff, expiry mid-wait, one session with `cacheSession: false`) |
| 3 Support path | done | `https://near.com/support` (near.com "Contact support"; the docs have none, they point integrators to `https://t.me/near_intents`); `support` and `supportText()` on every uncertain outcome; README "When something is uncertain"; API-SPEC 6.6 | swidge > wallet errors; swidge-status > FAILED and timeout; confidential-spend > support path; public-helpers > support URL |
| Tests fail before | done | the new tests run against the previous `src/` (scratch copy in the ignored `tmp/`): every new rule test fails | full CI |

Open for Tyler: (a) `state` is an alias of `status` on settlement outcomes because the brief named `state`; keep both or drop one. (b) HTTP 401 of submit-intent counts as rejected (OpenAPI: "API key or JWT token is invalid", a refusal before the intent is read); say if it should stay unknown. (c) `https://near.com/support` is a topic picker, not a ticket form; an integrator may want its own support URL (a config option is a small change). (d) 1Click has no refund transaction field: a `refunded` status reports the amount and reason only. (e) A status whose quote names another deposit address than the one asked for is not refused yet (a fail-closed check would need fixture changes across the tests).

## Intent deadline fix (branch fix/nonce-salt, 2026-12-17)

Live bug from the mainnet run T4 (`../triage-T4-intent-deadline.md`, brief `../intent-deadline-fix-brief.md`): every NEAR Confidential Balance spend failed before signing with `CONFIDENTIAL_INTENT_REJECTED`, because 1Click dates the spend intent at the quote deadline, which for a CONFIDENTIAL_INTENTS deposit is the requested deadline plus 72 hours, and the 10-minute `maxIntentLifetimeMs` cap (max 1 hour) refused it. Nothing was signed. Decisions by Tyler, items 1 to 6 of the brief.

| Item | Status | Evidence | Test |
|---|---|---|---|
| 1 Cap to 96 h | done | `src/confidential-intent.js` `DEFAULT_MAX_INTENT_LIFETIME_MS` and `MAX_INTENT_LIFETIME_MS` = 345600000; the quote deadline rule is unchanged and runs first; JSDoc, `types/`, constructor message | confidential-spend > should withdraw: read the balance, quote, then generate, verify, sign and submit the intent once each (on the fake's T4 shape, like every spend test); should refuse a deadline 1 ms / 1 ns more than 96 hours from now, before a later quote deadline; should sign an intent with a deadline exactly 96 hours from now (default, 9-digit fraction, and an explicit 'maxIntentLifetimeMs' of 345600000); should refuse an intent dated at the quote deadline with a 'maxIntentLifetimeMs' of 600000; confidential-balance > should throw a ValueError if maxIntentLifetimeMs is above 96 hours |
| 2 Freshness is `maxQuoteAgeMs` | done, no code change | the default is 120000 (2 minutes), already under the 2 hour ceiling, so it stays; still a positive integer, checked after the live quote and again after generate-intent, before the signature (`_checkQuoteFreshness`). JSDoc, `types/`, README and API-SPEC say it, not the intent deadline, protects the price, and what 1Click can do with a signed intent until its deadline | confidential-spend > should throw a QuoteExpiredError 'QUOTE_STALE' if the quote grew older than the default / a shorter 'maxQuoteAgeMs' while the intent was generated; ... before the intent for a spend quote signed more than 'maxQuoteAgeMs' ago |
| 3 Nonce deadline (red-team F8) | done | `verifyConfidentialIntent`: the nonce's u64 deadline (ns) must not be after the payload deadline, compared to the nanosecond (`parseDeadlineNs`, `formatNs`) | confidential-spend > the payload verifier: a nonce deadline 1 ms, 1 ns after, the largest nonce deadline, 1 ns after a 9-digit payload deadline (refused); 1 ns and 1 hour before, equal to a 9-digit deadline (signed); equal to the payload deadline is every default spend |
| 4 `intentDeadline` on submit errors | done | `verifyConfidentialIntent` returns `{ payload, deadline }`; `generateSpendIntent` returns `deadline`; `mapSubmitError` puts `intentDeadline` on `CONFIDENTIAL_SIGNATURE_REJECTED` and `INTENT_OUTCOME_UNKNOWN` and names it in both messages; `IntentErrorDetails.intentDeadline: string` in `src/errors.js` and `types/` | confidential-spend > the submission (every case checks `intentDeadline` and the message); should carry the payload deadline as 'intentDeadline' on a '%s' error, as the payload writes it |
| 5 Docs | done | `deadlineMs` note (1Click adds 72 h for a spend) in README and API-SPEC (not in the typedef JSDoc: WDK jsdocs R32 keeps behaviour off typedefs); README Spend and limitations; API-SPEC 11.3, 11.10, 11.11; AGENTS; CHANGELOG (Fixed); L4 above; REVIEW-WDK "Mainnet finding: spend intent deadline" | |
| 6 Fake 1Click like T4 | done | `tests/support.js`: a live CONFIDENTIAL_INTENTS quote gets the requested deadline plus 72 h (`CONFIDENTIAL_DEADLINE_EXTENSION_MS`, `DUMMY_SPEND_QUOTE_DEADLINE`); `spendPayload` dates the intent at the quote deadline and writes the payload deadline into the nonce (`intentNonce`); the same in `tests/bare/packed-flow.js` | every spend test runs on the T4 shape; 102 spend and balance tests failed on the old source with it |

Existing tests changed by the fix: the spend result `expiry` (the quote deadline is now NOW + 72 h 30 min), the deadline rows of the accept and refuse tables (the 10-minute cases moved to the 96-hour boundary with a later quote deadline), the old ns-fraction test (now at 96 h + 1 ns), and the submission messages. The T4 payload itself is not in `tests/fixtures/confidential/` (the fixture file is on the M5); the fake reproduces its deadlines and nonce layout.

Open for Tyler: the live retest of T4; T8 (expired-deadline refusal) cannot run against a 72 hour deadline; the optional in-memory "unresolved intent" guard (triage section 3); the question to 1Click on why 72 hours and whether a refused intent can still execute.

## Out of scope for code

| Item | Reason |
|---|---|
| P7 repo move and publish | Tyler: not until approval. |
| ACT1 defuse-protocol repo and npm access | Deferred until approval. |
| ACT2 exact Defuse entity name for NOTICE | Resolved in phase 6: "Defuse Labs" (Tyler 2026-12-08), in NOTICE, every header, README, AGENTS.md and `package.json`. |
| ACT3 listing PR to tetherto/wdk-docs | After publish, with Tyler's approval. |
| Q1-Q8 | Tether call 12-16. Q5 (`tether-wdk` in the referral), Q6 (confidential default), Q7 (backend vs local key, gasless use) and Q8 (pay helper) may change code. |

## Behaviour not verified against the live API

Not covered by the unit tests. Live checks are kept outside this repository (phase 13).

| Id | Behaviour | What the code assumes |
|---|---|---|
| U1 | A keyed `basic` quote echoes `confidentiality: 'basic'` | **VERIFIED 2026-12-08** (keyed dry quotes, `X-API-Key`): 201 with `quoteRequest.confidentiality: "basic"` for EXACT_INPUT, EXACT_OUTPUT and FLEX_INPUT; production signatures verify; the real `quoteSwidge` (signature + strict S1 echo) passed end to end. A keyed request without `confidentiality` echoes `public`, so the module's explicit field is required. Fixtures `tests/fixtures/live-keyed-*.json`, `live-keyless-public.json`. |
| U2 | FLEX_INPUT + confidential `basic` | **VERIFIED 2026-12-08**: 1Click accepts it (201, echo `basic`, fixture `live-keyed-basic-flex.json`); the real `quoteSwidge` passed for keyed flex + confidential. FLEX_INPUT stays confidential by default on authenticated paths. The `CONFIDENTIAL_FLEX_INPUT_UNSUPPORTED` mapping is kept only as a defensive fallback. |
| U3 | FLEX_INPUT amountIn rule | **VERIFIED 2026-12-08**: `amountIn` 5000000 equals the requested 5000000; `minAmountIn` 4950000 (1% slippage) <= `amountIn` (fixture `live-keyed-basic-flex.json`). |
| U4 | ERC-4337 / Tron gas-free deposits | 1Click detects the deposit without a submit; `reportDepositTransaction` with the on-chain hash is accepted. The 4337 receipt shape (`receipt.transactionHash`) is also unverified. |
| U5 | Max send on a real wallet | The fee estimate of a full-balance send (half-balance fallback) leaves only dust after the 1.5x reserve; one requote on drift. Any route to BTC is blocked by W2 until 1Click fixes BTC signatures. |
| U6 | Refund transaction in the status | The status has no refund tx field; the module labels by chain side. Where 1Click lists the refund tx is unknown. |
| U7 | Keyless fees | Not documented by the module since phase 13 (Tyler): the quote lists every fee. |
| U8 | Custom fetch / baseUrl without a key | Phase 8: a custom `fetch` alone is keyless (default `public`, cap 475), tested through a fetch wrapper (v1-features > a custom fetch alone is not an authenticated path (D8a)). A `baseUrl` without a key still counts as authenticated, so the default is `basic`, which gets the 401 and `ConfidentialSwapError`; app fees get the 500 bps limit. Fails closed; documented in README (phase 10): a plain forwarder without a key should not set `baseUrl`, or should set `confidential: false`. |
| U9 | First transfer to a new Tron / TON deposit address | The wallet estimate may miss activation / jetton wallet deployment; README known limitation. Real gap unmeasured. |

Also verified live before phase 4: keyless tokens, quote, status and deposit/submit (12-07); TON quotes without memo, depositMode SIMPLE (12-08); keyless confidential quotes answer 401 (12-08); six production quote signatures verify (fixtures). Phase 8 (12-08): SOL, TON and ETH-native origin quotes verify (fixtures).

## Other open points

- D8a default (basic on an authenticated path, public keyless; a custom `fetch` alone is keyless since phase 8) needs Tyler's confirmation.
- **Open item for 1Click (W2):** quote signatures do not verify when Bitcoin is on either side (keyless and keyed, every request variant tried), nor for the legacy `(DEPRECATED)` HOT-bridge natives. Bitcoin is blocked as a source and as a destination until 1Click fixes the signature or documents what it signs for BTC; the module refuses before sending, so no funds move. Fixtures: `tests/fixtures/live-keyless-btc*.json`, `live-keyed-btc.json`, `live-keyless-dest-btc.json`, `live-keyless-bsc-deprecated.json`, `live-keyless-pol-deprecated.json`, with correlation ids.
- W1 (app fee echo): the module's echo validation is unchanged (keyless accepts the requested fee or half of it). Not documented since phase 13 (Tyler: barebones fee docs).
- Phase 6 (Tyler 2026-12-08): security reports go to the NEAR Intents bug bounty on HackenProof (SECURITY.md, README "Support"); support is the NEAR Intents Telegram community and GitHub issues (README "Support"). Copyright holder is "Defuse Labs" (ACT2). Fee descriptions are one plain line since phase 13. Tests in `v1-features > app fee cap > affiliate fee description` and `near-intents-swidge-protocol > sends app fees ... (A4)`.
