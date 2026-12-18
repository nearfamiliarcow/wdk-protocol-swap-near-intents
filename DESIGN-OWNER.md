# Design: one canonical owner of the NEAR Confidential Balance

Not published (`.npmignore`). Approved by Tyler on 2026-12-17.

## Problem

The owner of a NEAR Confidential Balance used to be the account a protocol instance is bound to. WDK registers a protocol per chain, so a wallet on EVM and Solana had two private balances, and a shield from the Solana account went into a Solana-owned balance. The goal is one private balance per user, owned by one canonical key, used from every chain of the wallet.

## What WDK allows

- WDK core builds every protocol as `new Protocol(account, ...config)` (`@tetherto/wdk` `src/wdk.js`, `_buildProtocol`). The protocol gets its own account and its config. It cannot reach the WDK instance, the wallet managers or sibling accounts.
- WDK rule M8: signing and submission go only through the constructor's account. There is no seed or key input and no second signer.

So a protocol bound to the Solana account cannot ask core for the EVM account, and it must not sign with it. Option "resolve the owner account through WDK core" is therefore not possible from inside the protocol.

## Choice

Two parts:

1. **`resolveConfidentialOwner(wdk, { blockchains, owner })`**, a module function the app calls once, after it registers its wallets. It uses WDK's public `getAccount(blockchain, index)` and `getAddress()`. It signs nothing and reads no key. It applies the fixed rule and returns a public, JSON-safe owner reference: `{ accountId, family, index, blockchain }`.
   - Default rule: EVM account 0 if the wallet has an EVM wallet, else Solana account 0, else Tron account 0.
   - Override `owner: { family, index = 0, blockchain }`.
   - Refused as owner, with no silent fallback to another family: accounts whose reported address is not the key they sign with (ERC-4337 or Safe smart accounts, Tron gas-free accounts, gasless accounts of unknown packages; see "Gasless and smart accounts"), and wallets with no signing standard (Bitcoin, TON including TON gasless, Aptos, unknown). If the EVM wallet of a wallet is a smart account, the rule throws and asks for the plain EVM wallet of the same seed as `owner`. It does not fall back to Solana, which would change the owner silently when the EVM wallet changes.
   - Two plain wallets of the chosen family with different ids (custom derivation paths) are ambiguous: the rule throws and asks for `owner.blockchain`.
2. **`confidentialBalance.owner`** in the protocol config: the reference from step 1. Each instance compares it with its own bound account:
   - **Owner instance** (the bound account's owner id and family match): works as before. It signs sessions and spends.
   - **Other instance** (any other account, a Bitcoin or smart account, or no account): shields deliver into the owner's balance (`toConfidentialBalance` and `createShieldDeposit`; the deposit is a normal chain send from the bound account). `getConfidentialAccountId` returns the owner id. `getConfidentialBalances` and `waitForConfidentialSettlement` read the owner's balance with the owner's session, if the owner instance opened one in this process for the same base url and API key. `getSwidgeStatus` and `waitForCompletion` of a shield or spend send that same session on `GET /v0/status` (1Click shows these statuses only to the owner, API-SPEC 11.16), under the same rule (not with `cacheSession: false`); a status read never signs, and a 401 drops the owner's session. Sign-in, spends, swaps, withdraws and private sends throw `ConfidentialSwapError` `CONFIDENTIAL_NOT_OWNER` before any request, naming the owner account to use.
   - Without `owner`, nothing changes: the bound account is the owner (backward compatible).

## Why

- It is the only option that keeps M8: the owner account signs, and only through its own protocol instance. No instance holds a second signer.
- The owner reference is public data (the owner id is a public address). Putting it in config is safe and survives restarts. With the same seed and the same rule, the same owner id comes back (seed recovery).
- The rule is in one function, run once. The protocol does not guess from its own account, so all instances agree.
- Sessions: the owner's session is found by owner id and session scope (base url plus API key fingerprint). The token still goes only to clients of the scope that opened it. A disposed owner account drops it.

## Gasless and smart accounts (decided 2026-12-18, left to us by Tyler)

Rule: an account can own a private balance only if intents.near would verify its `account.sign` output for the address it reports, i.e. the reported address is the key it signs with. Confidential operations never cost the owner gas: the sign-in and spends are off-chain signatures, and 1Click pays the settlement. So the owner never needs a gas feature, and a gasless wallet loses nothing by owning through its plain key. The rule is one function (`ownerRefusal`, `src/confidential-signers.js`) used by both paths: the per-instance owner (no `owner` set) and `resolveConfidentialOwner` / `confidentialBalance.owner`.

Checked in the published packages (npm tarballs read, not run, 2026-12-18; none of them is installed here):

| Package | `getAddress()` | `sign(message)` | Owner |
|---|---|---|---|
| `@tetherto/wdk-wallet-evm` 1.0.0-beta.29 (installed) | `this._signer.getAddress()` (`src/wallet-account-evm.js:189-191`) | `this._signer.sign(message)`, EIP-191 (`:200-204`) | yes |
| `@tetherto/wdk-wallet-solana-gasless` 1.0.0-beta.10 | `this._signer.getAddress()` (`src/wallet-account-solana-gasless.js:189-191`), the `SeedSignerSolana` of the plain Solana wallet (`:19`, `:102`) | `this._signer.sign(message)` (`:200-204`); the paymaster is only the fee payer (`:385`) | yes |
| `@tetherto/wdk-wallet-evm-7702-gasless` 1.0.0-beta.16 | the EOA, `this._ownerAccount.getAddress()` (`src/wallet-account-evm-7702-gasless.js:205-211`) | `this._ownerAccount.sign(message)`, a plain `WalletAccountEvm` (`:220-224`, `:21`) | yes |
| `@tetherto/wdk-wallet-evm-erc-4337` 1.0.0-beta.30 | the predicted Safe address (`src/wallet-account-evm-erc-4337.js:281-282`) | a Safe message signature, `_signSafeMessage(hashMessage(message))` (`:300-309`) | no |
| `@tetherto/wdk-wallet-tron-gasfree` 1.0.0-beta.16 | the GasFree contract account of the owner (`src/wallet-account-read-only-tron-gasfree.js:119-135`) | `this._signer.sign(message)` with the owner key (`src/wallet-account-tron-gasfree.js:197-201`, owner address `:331-333`) | no |
| `@tetherto/wdk-wallet-ton-gasless` 1.0.0-beta.20 | TON | `this._tonAccount.sign(message)`, plain TON (`src/wallet-account-ton-gasless.js:87-88`) | no (TON has no NEAR standard) |

Detection (`src/account-types.js`, duck typing): 4337 and 7702 both expose `getUserOperationReceipt`; 7702 is told apart by its required `_config.delegationAddress` (`src/wallet-account-read-only-evm-7702-gasless.js:568-569`). A paymaster account of no known package (`getPaymasterTokenBalance` only) is refused: fail closed.

Refusals name the fix: register the plain wallet of the same seed (`@tetherto/wdk-wallet-evm` for a Safe, `@tetherto/wdk-wallet-tron` for gas-free) for the owner, and keep the smart or gas-free account for funding: a shield from it is a normal send to a deposit address.

Behaviour change: before, a Tron gas-free account could own a balance per instance (its GasFree address became an owner id that its signature does not match, so a sign-in would have failed at intents.near), and a 7702 gasless account was refused as if it were 4337. Solana gasless was allowed per instance and refused by `resolveConfidentialOwner`. Now one rule holds on both paths.

## Limits

- The owner never changes on its own, but the default rule depends on the wallets the app registers. An app that adds an EVM wallet to a Solana-only wallet gets a new default owner. Apps should store the reference after the first run, or pin `owner`. The old balance stays with the old owner; move it with a private send.
- The constructor checks the owner id's format and refuses burn ids, but cannot know whether the app controls it. Pass only what `resolveConfidentialOwner` returned.
- Confidential is not anonymous: the owner id is the public address of the owner account, and the legs in (shields) and out (withdraws) are public chain transfers.
