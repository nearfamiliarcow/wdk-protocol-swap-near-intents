# Mainnet test harness (T6)

These scripts send real funds on mainnet. Do not run them without Tyler's OK (plan D13, T6).

They are not part of `npm test`. Jest ignores this folder, and it is not in the npm package.

## Gates

- `NEAR_INTENTS_MAINNET_TEST` must be exactly `I_UNDERSTAND_THIS_SPENDS_FUNDS`. Otherwise the runner exits before it opens a wallet or calls an API.
- `NEAR_INTENTS_MAINNET_MAX_USD` caps the USD value of all deposits in one run. Default `5`, max `100`. Network fees are not counted.
- `NEAR_INTENTS_MAINNET_CASE_USD` is the size of one test deposit. Default `2`.
- Every deposit goes through an account wrapper. It prices the deposit with the 1Click USD price, reserves it from the cap, and refuses it if the cap would be passed or the price is unknown. Each case can send one deposit only.
- `NEAR_INTENTS_MAINNET_SEED` holds the seed phrase. Set it in your shell for the run only. It is never read from a file. The runner refuses `--env-file` and does not load `.env`. It deletes the variable from `process.env` after reading it.

## Other variables

- `NEAR_INTENTS_API_KEY`: partner key, for the cases that need one (`confidential-basic`, `keyless-vs-keyed`, `flex-input`).
- `APP_NAME`: referral app name. Default `near-intents-t6`, so the referral is `near-intents-t6-tether-wdk`.
- `NEAR_INTENTS_MAINNET_EVM_RECIPIENT`: EVM recipient for swaps that end on an EVM chain. Default: the seed's EVM account 0.
- `NEAR_INTENTS_MAINNET_TON_TOKEN=native`: makes `ton-deposit` send native TON instead of USDT.
- Wallet configuration, one JSON object per wallet package (bigints as `"123n"`):

| Wallet | Package | Variable |
|---|---|---|
| evm | `@tetherto/wdk-wallet-evm` | `NEAR_INTENTS_MAINNET_EVM_WALLET` (default `{"provider":"https://mainnet.base.org"}`) |
| evm-erc-4337 | `@tetherto/wdk-wallet-evm-erc-4337` | `NEAR_INTENTS_MAINNET_ERC4337_WALLET` |
| btc | `@tetherto/wdk-wallet-btc` | `NEAR_INTENTS_MAINNET_BTC_WALLET` |
| solana | `@tetherto/wdk-wallet-solana` | `NEAR_INTENTS_MAINNET_SOLANA_WALLET` |
| ton | `@tetherto/wdk-wallet-ton` | `NEAR_INTENTS_MAINNET_TON_WALLET` |
| ton-gasless | `@tetherto/wdk-wallet-ton-gasless` | `NEAR_INTENTS_MAINNET_TON_GASLESS_WALLET` |
| tron | `@tetherto/wdk-wallet-tron` | `NEAR_INTENTS_MAINNET_TRON_WALLET` |
| tron-gasfree | `@tetherto/wdk-wallet-tron-gasfree` | `NEAR_INTENTS_MAINNET_TRON_GASFREE_WALLET` |
| aptos | `@tetherto/wdk-wallet-aptos` | `NEAR_INTENTS_MAINNET_APTOS_WALLET` |

Wallet packages are not dependencies of the module. Install the ones you need without saving them, then check there is still one copy of `@tetherto/wdk-wallet`:

```bash
npm install --no-save @tetherto/wdk-wallet-evm
npm ls @tetherto/wdk-wallet
```

## Run

```bash
npm run test:mainnet -- --list
NEAR_INTENTS_MAINNET_TEST=I_UNDERSTAND_THIS_SPENDS_FUNDS NEAR_INTENTS_MAINNET_SEED='...' npm run test:mainnet -- usdc-base-arb-exact-in
```

Run one or a few cases at a time. `all` runs every case, but the default cap stops it after two or three.

## Cases

One file per case in `cases/`. The first twelve are the plan's proposed T6 set (TON split into normal and gasless). `flex-input` and `tron-gasfree` check behaviour the unit tests cannot (U1-U9 in `PLAN-AUDIT.md`).

| Case | What | Checks |
|---|---|---|
| `usdc-base-arb-exact-in` | USDC Base -> Arbitrum, exact-in, keyless | keyless public default, submit, status, transactions |
| `usdt-tron-evm` | USDT Tron -> USDT0 Arbitrum | U9 first-transfer fee on Tron |
| `solana-evm` | USDC Solana -> USDC Base | submit, completion |
| `btc-max-send` | BTC max send -> USDC Arbitrum | M3/M4 max send, 2 h deadline |
| `ton-deposit` | USDT (or native TON) -> USDC Arbitrum | D11 no memo, U9 first jetton transfer fee |
| `ton-gasless` | TON gasless USDT -> USDC Arbitrum | D18 fee mode, on-chain hash |
| `aptos-deposit` | USDT Aptos -> USDC Arbitrum | submit, completion |
| `confidential-basic` | keyed basic swap, Base -> Arbitrum | U1 keyed basic echo |
| `exact-out` | pay-in-USDT recipe, exact USDT0 out | EXACT_OUTPUT, M1 |
| `gasless-4337` | ERC-4337 USDC Base -> Arbitrum | U4 UserOperation hash, reportDepositTransaction |
| `short-deposit` | sends 90% of amountIn on purpose | M7 action-required, refund, U6 refund tx listing |
| `keyless-vs-keyed` | dry quotes only, nothing sent | U1, U7 keyless fee, U8 custom fetch without key |
| `flex-input` | FLEX_INPUT with a key | U2 flex + confidential, U3 flex amountIn rule |
| `tron-gasfree` | Tron gas-free USDT -> USDT0 Arbitrum | U4 gas-free id, deposit detection |

## Output

Each case prints the dry quote, the deposit (address, hash, hash type, submit result, correlation id, fees), every status, and the final transactions. The run ends with a Markdown table of deposit addresses and tx hashes (plan R5) and a JSON dump. Copy them into `PLAN-AUDIT.md`.

Exit code: 0 all checks passed, 1 a check failed or a case errored, 2 refused before running.
