/**
 * Encodes a deposit address and optional memo into a swidge id.
 *
 * @internal
 * @param {string} depositAddress - The 1Click deposit address.
 * @param {string} [depositMemo] - The deposit memo, if the quote has one.
 * @returns {string} The swidge id: the deposit address, or '<address>#<memo>' with a memo.
 */
export function encodeSwidgeId(depositAddress: string, depositMemo?: string): string;
/**
 * Decodes a swidge id into deposit address and memo.
 *
 * @internal
 * @param {unknown} id - The swidge id: the deposit address, or '<address>#<memo>'.
 * @returns {{ depositAddress: string, depositMemo?: string }} The deposit address and, if the id has one, the memo.
 * @throws {ValueError} If the id is not a non-empty string.
 * @throws {ValueError} If the id has a memo separator with an empty address or memo.
 */
export function decodeSwidgeId(id: unknown): {
    depositAddress: string;
    depositMemo?: string;
};
/**
 * Default max. age of a quote when its deposit is sent: 2 minutes.
 *
 * @internal
 */
export const DEFAULT_MAX_QUOTE_AGE_MS: 120000;
/**
 * Default gas reserve of native max sends, as a multiple of the fee estimate.
 *
 * @internal
 */
export const DEFAULT_MAX_AMOUNT_FEE_MULTIPLIER: 1.5;
/**
 * WDK swidge protocol for NEAR Intents (1Click API). Swaps and bridges between any pair of
 * assets 1Click supports: the module requests a quote, sends the quoted input to a one-time
 * deposit address with the bound account, and reports the deposit to 1Click. Settlement
 * happens off-device; follow it with {@link getSwidgeStatus}.
 *
 * Source chains: the EVM chains 1Click lists, Bitcoin, Solana, TON, Tron and Aptos.
 * Destination chains: every chain 1Click lists.
 */
export default class NearIntentsSwidgeProtocol extends SwidgeProtocol {
    /**
     * Creates a new NEAR Intents swidge protocol without binding it to a wallet account. Only
     * discovery and quotes with explicit 'fromChain', 'recipient' and 'refundAddress' work.
     *
     * @overload
     * @param {undefined} [account] - The wallet account to use to interact with the protocol.
     * @param {NearIntentsSwidgeProtocolConfig} [config] - The NEAR Intents protocol configuration.
     */
    constructor(account?: undefined, config?: NearIntentsSwidgeProtocolConfig);
    /**
     * Creates a new read-only NEAR Intents swidge protocol (quotes, status, discovery).
     *
     * @overload
     * @param {IWalletAccountReadOnly} account - The wallet account to use to interact with the protocol.
     * @param {NearIntentsSwidgeProtocolConfig} [config] - The NEAR Intents protocol configuration.
     */
    constructor(account: IWalletAccountReadOnly, config?: NearIntentsSwidgeProtocolConfig);
    /**
     * Creates a new NEAR Intents swidge protocol.
     *
     * @overload
     * @param {IWalletAccount} account - The wallet account to use to interact with the protocol.
     * @param {NearIntentsSwidgeProtocolConfig} [config] - The NEAR Intents protocol configuration.
     */
    constructor(account: IWalletAccount, config?: NearIntentsSwidgeProtocolConfig);
    /**
     * The 1Click API client.
     *
     * @protected
     * @type {OneClickClient}
     */
    protected _client: OneClickClient;
    /**
     * The 1Click referral tag sent with every quote ('tether-wdk' or '<appname>-tether-wdk').
     *
     * @protected
     * @type {string}
     */
    protected _referral: string;
    /**
     * True if the integrator configured an authenticated path to 1Click (an API key, a proxy
     * base url or a quote provider). A custom fetch alone is not one. Sets the confidentiality
     * default, the app fee limit and the app fee echo rule.
     *
     * @private
     * @type {boolean}
     */
    private _authenticated;
    /**
     * The validated app fees: at most 475 bps in total in pure keyless mode (1Click adds 25 bps,
     * 500 bps total cap), at most 500 bps on an authenticated path. Undefined if none are configured.
     *
     * @protected
     * @type {AppFee[] | undefined}
     */
    protected _appFees: AppFee[] | undefined;
    /**
     * The 1Click quote signing public key ('ed25519:<base58>') quotes are verified against.
     *
     * @protected
     * @type {string}
     */
    protected _quoteSigningPublicKey: string;
    /**
     * The token cache scope (the fetch function in use).
     *
     * @private
     * @type {object}
     */
    private _cacheScope;
    /**
     * The source chain detected from an EVM account's provider, cached per instance.
     *
     * @private
     * @type {string | undefined}
     */
    private _detectedChain;
    /**
     * Quotes the estimated costs and output of a swidge operation. Returns a non-binding quote; the
     * actual execution is performed by {@link swidge}.
     *
     * Uses a dry 1Click quote: no deposit address is created. The quote's signature and echoed
     * request are verified. The network fee is estimated with the account (if it can). A quote
     * does not need a balance: if the estimate fails (e.g. the wallet cannot simulate a transfer it
     * cannot pay), the quote is returned without the network fee and 'networkFeeEstimate' says why.
     *
     * @param {NearIntentsSwidgeOptions} options - The swidge options.
     * @returns {Promise<NearIntentsSwidgeQuote>} The quoted swidge details.
     * @throws {ReadOnlyAccountRequiredError} If no account is bound and the 'refundAddress' option is missing.
     * @throws {ReadOnlyAccountRequiredError} If 'useMaxAmount' is set and no account is bound.
     * @throws {ReadOnlyAccountRequiredError} If 'useMaxAmount' is set and the account cannot read balances or estimate fees.
     * @throws {ValueError} If the swidge options are not valid (including recipient and refund address formats).
     * @throws {OneClickRequestError} If 1Click rejects the request (unsupported pair, amount too low, invalid recipient).
     * @throws {InvalidTokenError} If the from or to token is not supported by 1Click on its chain.
     * @throws {QuoteVerificationError} If the quote's signature is invalid or the quote does not match the request.
     * @throws {ProviderError} If the 1Click API (or the quote provider) fails.
     * @throws {ProviderError} If 'useMaxAmount' is set and the wallet fails to read the balance (reason BALANCE_READ_FAILED) or to estimate the gas reserve (NETWORK_FEE_ESTIMATE_FAILED); the wallet's error is the 'cause'.
     * @throws {SwidgeError} If the swidge fails with an error: the quoted minimum output is below 'minAmountOut' (reason COULD_NOT_MET_THRESHOLD), the max. amount is zero or the balance does not cover the gas reserve (INSUFFICIENT_BALANCE, INSUFFICIENT_TOKEN_BALANCE), a wallet policy denies the fee estimate (POLICY_VIOLATION), the account has been disposed (ACCOUNT_DISPOSED), or the wallet fails to estimate the gas reserve with a transaction or transfer error (NETWORK_FEE_ESTIMATE_FAILED). The wallet's error is the 'cause'.
     */
    quoteSwidge(options: NearIntentsSwidgeOptions): Promise<NearIntentsSwidgeQuote>;
    /**
     * Executes a swidge operation.
     *
     * Requests a live 1Click quote, verifies it (signature, echoed request, amounts, deposit
     * address, age), checks the balance covers the quoted input and the gas, sends exactly the
     * quoted input amount to the quote's deposit address, then reports the deposit to 1Click.
     * Resolves when the deposit is broadcast, not when the swap settles; follow it with
     * {@link getSwidgeStatus} or {@link waitForCompletion}.
     *
     * @param {NearIntentsSwidgeOptions} options - The swidge options.
     * @param {SwidgeProtocolConfig} [config] - Optional fee caps for this call (maxNetworkFeeBps, maxProtocolFeeBps).
     * @returns {Promise<NearIntentsSwidgeResult>} The swidge execution result.
     * @throws {AccountRequiredError} If no account able to send transactions is bound.
     * @throws {DisposalError} If the account has been disposed: checked before any quote when the account exposes 'disposed', otherwise the wallet's error is passed through unchanged.
     * @throws {ValueError} If the swidge options are not valid.
     * @throws {ValueError} If the deposit needs a memo the account cannot attach.
     * @throws {OneClickRequestError} If 1Click rejects the request (unsupported pair, amount too low, invalid recipient).
     * @throws {InvalidTokenError} If the from or to token is not supported by 1Click on its chain.
     * @throws {QuoteVerificationError} If the quote's signature is invalid, the quote does not match the request, or the deposit address is not valid.
     * @throws {QuoteExpiredError} If the quote is past its deadline or older than 'maxQuoteAgeMs'; request a new quote.
     * @throws {QuoteAlreadyUsedError} If this instance already sent a deposit to the quote's deposit address.
     * @throws {ProviderError} If the 1Click API (or the quote provider) fails.
     * @throws {SwidgeError} If the swidge fails with an error: the quoted minimum output is below 'minAmountOut' (COULD_NOT_MET_THRESHOLD), the token balance does not cover the input (INSUFFICIENT_TOKEN_BALANCE), the native balance does not cover the input and gas (INSUFFICIENT_BALANCE), a wallet policy denies a wallet call (POLICY_VIOLATION), or the wallet fails a fee estimate or the deposit send with a transaction or transfer error (NETWORK_FEE_ESTIMATE_FAILED, DEPOSIT_SEND_FAILED). The balance is checked before the live quote, so an account that cannot pay gets no deposit address; the check is skipped if the account cannot read balances. The wallet's error is the 'cause'; after the deposit send, 'id' and 'depositAddress' are set.
     * @throws {ProviderError} If the wallet fails to read a balance (reason BALANCE_READ_FAILED), to estimate the deposit's network fee (NETWORK_FEE_ESTIMATE_FAILED) or to send the deposit (DEPOSIT_SEND_FAILED) with an error that is not a WDK error; the original error is the 'cause'. WDK errors of the wallet that the base swidge contract declares pass through unchanged.
     * @throws {MaximumFeeExceededError} Only when a fee cap is set ('maxNetworkFeeBps' or 'maxProtocolFeeBps', per call or in the configuration): if the capped fee exceeds it.
     * @throws {MaximumFeeExceededError} Only when a fee cap is set: if a capped fee in another token than the input cannot be priced (1Click has no USD price for it).
     */
    swidge(options: NearIntentsSwidgeOptions, config?: SwidgeProtocolConfig): Promise<NearIntentsSwidgeResult>;
    /**
     * Computes the max. amount of a token the bound account can swidge: the balance minus the
     * network fee estimate times 'maxAmountFeeMultiplier' (default 1.5), never negative, when the
     * fee is paid from that token (native gas on a native send, or a gasless account paying its
     * fee in the same token); otherwise the full balance (token deposits with native gas,
     * sponsored accounts, gasless fees paid in another token). Works with read-only accounts. Pass
     * the result as 'fromTokenAmount', or use the 'useMaxAmount' swidge option to also requote when
     * the balance or gas changes before the deposit.
     *
     * @param {MaxSwidgeAmountOptions} options - The source token, and optionally the source chain and fee multiplier.
     * @returns {Promise<bigint>} The max. amount, in base units.
     * @throws {ReadOnlyAccountRequiredError} If no account is bound.
     * @throws {ReadOnlyAccountRequiredError} If the account cannot read balances or estimate fees.
     * @throws {ValueError} If the options are not valid.
     * @throws {ValueError} If the source chain cannot be determined.
     * @throws {InvalidTokenError} If the token is not supported by 1Click on the source chain.
     * @throws {ProviderError} If the 1Click token list cannot be fetched, or the wallet fails to read the balance (BALANCE_READ_FAILED) or to estimate the gas reserve (NETWORK_FEE_ESTIMATE_FAILED) with an error that is not a WDK error ('cause' holds it).
     * @throws {SwidgeError} If the balance does not cover the gas reserve (INSUFFICIENT_BALANCE), a wallet policy denies a wallet call (POLICY_VIOLATION), the account has been disposed (ACCOUNT_DISPOSED), or the wallet fails the estimate with a transaction or transfer error (NETWORK_FEE_ESTIMATE_FAILED). The wallet's error is the 'cause'.
     */
    getMaxSwidgeAmount(options: MaxSwidgeAmountOptions): Promise<bigint>;
    /**
     * Reports a deposit's on-chain transaction hash to 1Click (POST /v0/deposit/submit). swidge
     * does this itself; use it when swidge could not, e.g. for ERC-4337 or Tron gas-free accounts
     * whose wallet returns an operation id instead of the on-chain hash ('hashType'). Optional:
     * 1Click also detects deposits on its own.
     *
     * @param {string} id - The swidge id returned by swidge: the deposit address, or '<address>#<memo>' when the quote had a memo.
     * @param {string} txHash - The on-chain hash of the deposit transaction.
     * @returns {Promise<void>} Resolves once 1Click accepted the report.
     * @throws {ValueError} If the id is not valid.
     * @throws {ValueError} If the transaction hash is not a non-empty string.
     * @throws {OneClickRequestError} If 1Click rejects the report.
     * @throws {ProviderError} If the 1Click API fails.
     */
    reportDepositTransaction(id: string, txHash: string): Promise<void>;
    /**
     * Polls the status of a swidge until it is final ('completed', 'refunded', 'failed',
     * 'expired') or, by default, 'action-required'. A 404 counts as pending during
     * 'notFoundGraceMs' (1Click may not have seen the deposit yet). Transient API failures
     * (network errors, timeouts, HTTP 429 and 5xx) are polled through until 'timeoutMs'.
     *
     * @param {string} id - The swidge id returned by swidge: the deposit address, or '<address>#<memo>' when the quote had a memo.
     * @param {WaitForCompletionOptions} [options] - The polling options.
     * @returns {Promise<NearIntentsSwidgeStatusResult>} The last polled status: a final one, or 'action-required' when 'returnOnActionRequired' is true.
     * @throws {ValueError} If the id is not valid.
     * @throws {ValueError} If an option is not valid.
     * @throws {TimeoutError} If the swidge is not final after 'timeoutMs'.
     * @throws {NoSuchElementError} If 1Click still does not know the id after 'notFoundGraceMs'.
     * @throws {ProviderError} If the 1Click API fails with a non-transient error.
     * @throws {WaitAbortedError} If the 'signal' option aborts the wait; the signal's reason is the 'cause'.
     */
    waitForCompletion(id: string, options?: WaitForCompletionOptions): Promise<NearIntentsSwidgeStatusResult>;
    /**
     * Retrieves the current status of an in-flight swidge.
     *
     * PENDING_DEPOSIT, KNOWN_DEPOSIT_TX and PROCESSING map to 'pending'. PENDING_DEPOSIT past the
     * quote deadline maps to 'expired', with 'derived: true': 'expired' is not a 1Click status, the
     * module derives it from the deadline ('rawStatus' stays PENDING_DEPOSIT). INCOMPLETE_DEPOSIT
     * maps to 'action-required' with the shortfall and deadline; SUCCESS to 'completed'; REFUNDED
     * to 'refunded'; FAILED to 'failed'; unknown statuses to 'pending'.
     *
     * @param {string} id - The swidge id returned by swidge: the deposit address, or '<address>#<memo>' when the quote had a memo.
     * @param {SwidgeStatusOptions} [options] - Optional source and destination chain hints, used to label transactions.
     * @returns {Promise<NearIntentsSwidgeStatusResult>} The current swidge status.
     * @throws {ValueError} If the id is not valid.
     * @throws {NoSuchElementError} If 1Click knows no swidge with the given id.
     * @throws {ProviderError} If the 1Click API fails to return the status.
     */
    getSwidgeStatus(id: string, options?: SwidgeStatusOptions): Promise<NearIntentsSwidgeStatusResult>;
    /**
     * Retrieves the chains supported by the provider for swidge operations.
     *
     * The chains are read from the live 1Click token list. Every listed chain is a valid
     * destination; 'sourceSupported' marks the chains this module can deposit from (EVM, Bitcoin,
     * Solana, TON, Tron, Aptos).
     *
     * @returns {Promise<NearIntentsSupportedChain[]>} The supported chains.
     * @throws {ProviderError} If the 1Click API fails to return the token list.
     */
    getSupportedChains(): Promise<NearIntentsSupportedChain[]>;
    /**
     * Retrieves the tokens supported for swidge operations. With 'toChain', returns the tokens
     * that can be received on that chain; with only 'fromChain' (or 'fromToken'), the tokens
     * that can be sent from that chain; otherwise every token. 1Click routes any listed token
     * to any other, so route-scoped results are not narrowed further.
     *
     * @param {SwidgeSupportedTokensOptions} [options] - Optional filters.
     * @returns {Promise<NearIntentsSupportedToken[]>} The supported tokens. 'token' is the 1Click asset id, accepted by quoteSwidge and swidge.
     * @throws {ProviderError} If the 1Click API fails to return the token list.
     * @throws {ProviderError} If a chain filter is unknown, 'fromChain' is not a supported source chain, or the source chain cannot be determined (reason UNSUPPORTED_CHAIN; the ValueError is the 'cause').
     * @throws {ProviderError} If 'fromToken' is not supported on the source chain (reason UNSUPPORTED_TOKEN; the InvalidTokenError or ValueError is the 'cause').
     */
    getSupportedTokens(options?: SwidgeSupportedTokensOptions): Promise<NearIntentsSupportedToken[]>;
    /**
     * @private
     * @returns {Promise<TokenSnapshot>} The token list snapshot.
     */
    private _getSnapshot;
    /**
     * Maps a chain reference to a 1Click chain id listed in the token list.
     *
     * @private
     * @param {TokenSnapshot} snapshot - The token list snapshot.
     * @param {unknown} chain - The chain reference.
     * @param {string} name - The option name, for errors.
     * @returns {string} The 1Click chain id.
     * @throws {ValueError} If the chain is unknown or not listed by 1Click.
     */
    private _resolveListedChain;
    /**
     * Determines the source chain (A6): the 'fromChain' option, else the 'fromChain'
     * configuration, else the account's chain family (BTC, Solana, TON, Tron, Aptos accounts),
     * else the chain id of an EVM account's provider. Validated against the account family.
     *
     * @private
     * @param {TokenSnapshot} snapshot - The token list snapshot.
     * @param {unknown} fromChainOption - The per-call 'fromChain' option.
     * @returns {Promise<string>} The 1Click source chain id.
     * @throws {ValueError} If the source chain cannot be determined, is unknown, or is not a supported source chain.
     * @throws {ProviderError} If an EVM account's provider fails to return its chain id (reason CHAIN_ID_READ_FAILED).
     */
    private _resolveSourceChain;
    /**
     * @private
     * @param {unknown} slippage - The slippage, as a decimal.
     * @param {string} name - The option name.
     * @returns {number} The slippage in basis points.
     * @throws {ValueError} If the slippage is not a number in [0, 1).
     */
    private _toSlippageBps;
    /**
     * Builds the POST /v0/quote request (A2).
     *
     * @private
     * @param {NearIntentsSwidgeOptions} options - The swidge options.
     * @param {boolean} dry - True for a dry quote (no deposit address).
     * @returns {Promise<{ request: Object, context: QuoteContext }>} The request and its context.
     */
    private _buildQuoteRequest;
    /**
     * Resolves the 1Click swap type (D8): EXACT_INPUT / EXACT_OUTPUT follow from the amount
     * option; FLEX_INPUT is opt-in, per call or by configuration (exact-in amounts only).
     *
     * @private
     * @param {unknown} requested - The 'swapType' option.
     * @param {boolean} hasIn - True if 'fromTokenAmount' is set.
     * @returns {'EXACT_INPUT' | 'EXACT_OUTPUT' | 'FLEX_INPUT'} The swap type.
     * @throws {ValueError} If the swap type is not supported or does not match the amount option.
     */
    private _resolveSwapType;
    /**
     * Refuses native deposits from accounts that can only send tokens (TON gasless, Tron
     * gas-free), before any quote is requested.
     *
     * @private
     * @param {OneClickToken} originToken - The source token.
     * @throws {ValueError} If the account cannot send the native token.
     */
    private _checkAccountCanDeposit;
    /**
     * Resolves the destination token. When the caller names the same token for both sides on
     * different chains (as the base `bridge()` does) and that reference is not valid on the
     * destination chain, the same asset on the destination chain is used.
     *
     * @private
     * @param {TokenSnapshot} snapshot - The token list snapshot.
     * @param {NearIntentsSwidgeOptions} options - The swidge options.
     * @param {OneClickToken} originToken - The resolved source token.
     * @param {string} sourceChain - The 1Click source chain id.
     * @param {string} destinationChain - The 1Click destination chain id.
     * @returns {OneClickToken} The destination token.
     * @throws {InvalidTokenError} If the token is not supported on the destination chain.
     */
    private _resolveDestinationToken;
    /**
     * Requests a quote from the quote provider (if configured) or the 1Click API, and checks
     * the response shape and the echoed referral (D4).
     *
     * @private
     * @param {Object} request - The quote request.
     * @param {QuoteContext} context - The quote context.
     * @returns {Promise<any>} The quote response.
     */
    private _requestQuote;
    /**
     * Explains a known cause of a failed quote signature, if there is one: Bitcoin on either
     * side (W2) or a '(DEPRECATED)' 1Click asset (phase 9 sweep, 2026-12-08).
     *
     * @private
     * @param {any} request - The quote request.
     * @param {Partial<QuoteContext>} [context] - The quote context.
     * @returns {string} The hint, starting with a space, or ''.
     */
    private _signatureFailureHint;
    /**
     * Builds a verification error about a quote response.
     *
     * @private
     * @param {string} problem - What is wrong.
     * @param {string} reason - The error reason.
     * @param {any} response - The quote response.
     * @param {string} [hint] - An optional explanation, starting with a space, put at the end.
     * @returns {QuoteVerificationError} The error.
     */
    private _quoteError;
    /**
     * Verifies a quote against the request that produced it (S1, S2): the 1Click signature, the
     * echoed request fields, and the quoted amounts.
     *
     * @private
     * @param {any} request - The quote request.
     * @param {any} response - The quote response.
     * @param {Partial<QuoteContext>} [context] - The quote context (for a hint on signature failures).
     * @throws {QuoteVerificationError} If the signature is invalid or anything does not match.
     */
    private _verifyQuote;
    /**
     * Checks the app fees 1Click returned in the quote against the requested ones. The
     * recipients must match exactly and in the same order. Each returned fee must equal the
     * requested fee or, keyless only, half of it (rounded down or up).
     *
     * @private
     * @param {AppFee[] | undefined} requested - The requested app fees.
     * @param {unknown} echoed - The app fees in the quote's echoed request.
     * @returns {boolean} True if the echo is acceptable.
     */
    private _appFeesEchoMatches;
    /**
     * Returns the app fees 1Click echoed in a quote, as plain { recipient, fee } objects.
     *
     * @private
     * @param {any} response - The verified quote response.
     * @returns {AppFee[]} The echoed app fees (empty if none).
     */
    private _echoedAppFees;
    /**
     * Resolves the amount options: with 'useMaxAmount', replaces it by 'fromTokenAmount' set to
     * the max. amount (M3).
     *
     * @private
     * @param {NearIntentsSwidgeOptions} options - The swidge options.
     * @returns {Promise<NearIntentsSwidgeOptions>} The options with an explicit amount.
     * @throws {ValueError} If 'useMaxAmount' is combined with an amount.
     * @throws {SwidgeError} If the max. amount is zero.
     */
    private _resolveAmountOptions;
    /**
     * Requests and verifies a live quote, then runs every check that does not need the network
     * besides the account: deposit address, memo support, deadline and age, reuse, min. output,
     * fee estimate, fee caps and balances. Nothing is sent.
     *
     * @private
     * @param {NearIntentsSwidgeOptions} options - The swidge options, with an explicit amount.
     * @param {{ maxNetworkFeeBps?: number, maxProtocolFeeBps?: number }} caps - The fee caps.
     * @returns {Promise<{ context: QuoteContext, response: any, depositAddress: string, depositMemo?: string, amountIn: bigint, networkFee?: bigint, fees: SwidgeFee[], receivedAt: number, shortfall?: SwidgeError }>}
     *   The deposit, and the balance error if the balances do not cover it.
     */
    private _prepareDeposit;
    /**
     * Refuses quotes past their deadline or older than 'maxQuoteAgeMs' (M5). The age counts from
     * when the module received the quote, and from the quote's signed timestamp (a quote
     * provider could hand out an old quote).
     *
     * @private
     * @param {any} response - The quote response.
     * @param {number} receivedAt - When the module received the quote (ms since epoch).
     * @throws {QuoteExpiredError} If the quote is expired or stale.
     */
    private _checkQuoteFreshness;
    /**
     * @private
     * @param {string} depositAddress - The deposit address.
     * @param {any} response - The quote response.
     * @returns {QuoteAlreadyUsedError} The error.
     */
    private _alreadyUsedError;
    /**
     * Tells whether the account pays the deposit's network fee in the source chain's native
     * token. Gasless and smart accounts (D18) pay it in a token or through a sponsor.
     *
     * @protected
     * @param {QuoteContext | { sourceChain: string, originToken: OneClickToken }} context - The quote context.
     * @returns {boolean} True if the fee is paid in the native token.
     */
    protected _paysNetworkFeeInNative(context: QuoteContext | {
        sourceChain: string;
        originToken: OneClickToken;
    }): boolean;
    /**
     * Works out where the deposit's network fee is paid from (D18).
     *
     * @private
     * @param {{ originToken: OneClickToken }} context - The quote context.
     * @returns {{ profile: import('./account-types.js').AccountFeeProfile, inSource: boolean, feeToken?: string }}
     *   The account's fee profile; 'inSource' if the fee comes out of the source token's balance;
     *   'feeToken' the contract address of a separate fee token ('token' mode), if known.
     */
    private _feeSource;
    /**
     * Checks that the balances cover the deposit (M2, D18):
     * - native gas: a native deposit needs balance >= amount + fee; a token deposit needs token
     *   balance >= amount and native balance >= fee;
     * - fee paid in a token (gasless): if it is the source token, token balance >= amount + fee;
     *   otherwise source balance >= amount and fee token balance >= fee;
     * - sponsored: source balance >= amount; no gas needed.
     * Checks the account cannot run (no balance methods, unknown fee token) are skipped. Account
     * errors pass through.
     *
     * @private
     * @param {QuoteContext} context - The quote context.
     * @param {bigint} amountIn - The deposit amount.
     * @param {bigint | undefined} networkFee - The fee estimate, if known.
     * @returns {Promise<SwidgeError | undefined>} The balance error, if the balances do not cover the deposit.
     */
    private _checkBalances;
    /**
     * @private
     * @param {any} account - The account.
     * @param {string | undefined} token - A token contract address, or undefined for the native token.
     * @param {string[]} [contract] - The errors the calling public method declares (default: those of swidge).
     * @returns {Promise<bigint | undefined>} The balance, or undefined if the account cannot read it.
     */
    private _readBalance;
    /**
     * Reads the paymaster token balance of a gasless account.
     *
     * @private
     * @param {any} account - A gasless account with getPaymasterTokenBalance().
     * @returns {Promise<bigint>} The paymaster token balance.
     */
    private _readPaymasterBalance;
    /**
     * Maps an error of the wallet account to the contract of the calling public method
     * (`wdk-review-errors` E1, E2):
     * - a policy violation (`@tetherto/wdk-policies`) becomes a SwidgeError 'POLICY_VIOLATION';
     * - a WDK error the contract declares is returned unchanged;
     * - an error that says the balance is short becomes a SwidgeError 'INSUFFICIENT_BALANCE' or
     *   'INSUFFICIENT_TOKEN_BALANCE';
     * - an undeclared DisposalError becomes a SwidgeError 'ACCOUNT_DISPOSED';
     * - an undeclared TransactionError or TransferError becomes a SwidgeError with the given reason;
     * - any other error becomes a ProviderError with the given reason.
     * The original error is the 'cause' of every new error.
     *
     * @private
     * @param {unknown} error - The wallet's error.
     * @param {Object} options - The mapping options.
     * @param {string[]} options.contract - The error class names the calling public method declares.
     * @param {string} options.reason - The reason of a failed operation ('BALANCE_READ_FAILED', 'NETWORK_FEE_ESTIMATE_FAILED', 'DEPOSIT_SEND_FAILED').
     * @param {boolean} options.native - True if the source token is the native token.
     * @param {string} options.action - What the wallet was asked to do, for the message (e.g. 'read the native balance').
     * @param {string} [options.suffix] - The end of the message (default: ' Nothing was sent.').
     * @returns {unknown} The error to throw.
     */
    private _walletError;
    /**
     * Checks, before a live quote creates a deposit address, that the source balance can cover
     * the input: balance >= amount for exact-in and flex-input swaps, balance > 0 for exact-out
     * swaps (the input is known only from the quote). The gas is checked after the quote, with the
     * fee estimate of the real deposit. Skipped if the account cannot read the balance.
     *
     * @private
     * @param {QuoteContext} context - The quote context.
     * @returns {Promise<SwidgeError | undefined>} The balance error (INSUFFICIENT_TOKEN_BALANCE, or INSUFFICIENT_BALANCE for native), if the balance cannot cover the input.
     */
    private _precheckBalance;
    /**
     * Types a failed deposit send with {@link _walletError}, then adds the swidge 'id' and
     * 'depositAddress' to the error (a declared WDK error of the wallet keeps its instance). A
     * send may have been broadcast before it failed (e.g. a timeout), so the message says to
     * check the status before requesting a new quote; the deposit address stays marked used.
     *
     * @private
     * @param {unknown} error - The error of the send.
     * @param {QuoteContext} context - The quote context.
     * @param {string} id - The swidge id.
     * @param {string} depositAddress - The deposit address.
     * @returns {unknown} The error to throw.
     */
    private _wrapSendError;
    /**
     * @private
     * @param {{ sourceChain: string, snapshot?: TokenSnapshot }} context - The quote context.
     * @param {string} address - A token contract address on the source chain.
     * @returns {OneClickToken | undefined} The 1Click token, if listed.
     */
    private _findSourceToken;
    /**
     * @private
     * @param {{ sourceChain: string, snapshot?: TokenSnapshot }} context - The quote context.
     * @param {string} address - A token contract address on the source chain.
     * @returns {string} The token's symbol, or its address.
     */
    private _tokenSymbol;
    /**
     * Computes the max. input amount (M3).
     *
     * @private
     * @param {{ sourceChain: string, originToken: OneClickToken, snapshot: TokenSnapshot }} context - The source chain and token.
     * @param {bigint} [knownFee] - A fee estimate of the real deposit; the reserve covers the larger of it and a fresh estimate.
     * @param {number} [multiplier] - The fee multiplier (default: the configuration, else 1.5).
     * @param {string[]} [contract] - The errors the calling public method declares (default: those of swidge).
     * @returns {Promise<bigint>} The max. amount.
     * @throws {ReadOnlyAccountRequiredError} If the account cannot read balances or estimate fees.
     */
    private _computeMaxAmount;
    /**
     * Checks that the account can attach a deposit memo (D11, S6). Only native TON sends can carry
     * one (as a text comment, the 'body' of wdk-wallet-ton's sendTransaction).
     *
     * @private
     * @param {QuoteContext} context - The quote context.
     * @param {string} memo - The deposit memo.
     * @throws {ValueError} If the memo cannot be attached.
     */
    private _checkMemoSupport;
    /**
     * Maps a 1Click rejection of a confidential quote to a {@link ConfidentialSwapError} (D8):
     * HTTP 401/403 (or an authentication message) about confidential quotes means a partner key
     * is needed. 1Click accepted FLEX_INPUT + confidential 'basic' in keyed dry quotes on
     * 2026-12-08, so FLEX_INPUT stays confidential by default on authenticated paths; the
     * FLEX_INPUT branch below is only a defensive fallback in case 1Click later rejects that
     * combination (a 4xx naming confidentiality or flex). The request is never retried as public.
     *
     * @private
     * @param {unknown} error - The error of the API or the quote provider.
     * @param {any} request - The quote request.
     * @returns {ConfidentialSwapError | undefined} The mapped error, or undefined if unrelated.
     */
    private _mapConfidentialRejection;
    /**
     * Maps a 1Click quote rejection (HTTP 400) to a clear message (E1).
     *
     * @private
     * @param {OneClickRequestError} error - The rejection.
     * @param {any} request - The quote request.
     * @param {QuoteContext} context - The quote context.
     * @returns {OneClickRequestError} The error with a clear message.
     */
    private _mapQuoteRejection;
    /**
     * @private
     * @param {NearIntentsSwidgeOptions} options - The swidge options.
     * @param {any} response - The quote response.
     * @throws {SwidgeError} If the quoted minimum output is below 'minAmountOut'.
     */
    private _checkMinAmountOut;
    /**
     * Estimates the network fee of the deposit with the account, if it can quote transactions.
     * Errors from the account (including policy and disposal errors) pass through unchanged.
     *
     * @private
     * @param {{ originToken: OneClickToken }} context - The quote context.
     * @param {string} to - The deposit (or placeholder) address.
     * @param {bigint} amount - The deposit amount.
     * @param {string} [memo] - The deposit memo (native TON only, sent as a text comment).
     * @returns {Promise<bigint | undefined>} The fee, in the source chain's native base units.
     */
    private _estimateNetworkFee;
    /**
     * Sends the deposit: a native send for native tokens, a token transfer otherwise. Errors
     * from the account (including policy and disposal errors) pass through unchanged.
     *
     * A deposit memo is attached as the TON text comment ('body'); any other memo was refused
     * before (D11).
     *
     * @private
     * @param {QuoteContext} context - The quote context.
     * @param {any} response - The verified quote response.
     * @param {string} depositAddress - The deposit address.
     * @param {string | undefined} depositMemo - The deposit memo.
     * @param {bigint} amount - The deposit amount (always the quoted amountIn).
     * @returns {Promise<{ hash?: string, fee?: bigint }>} The wallet's result.
     */
    private _sendDeposit;
    /**
     * Builds the itemised fees: the deposit's network fee estimate, the 1Click withdrawal fee
     * and each app fee as requested.
     *
     * @private
     * @param {QuoteContext} context - The quote context.
     * @param {any} response - The quote response.
     * @param {bigint | undefined} networkFee - The network fee estimate.
     * @returns {SwidgeFee[]} The fees.
     */
    private _buildFees;
    /**
     * Checks the optional fee caps (D15). Fees in another token than the input are converted
     * with the 1Click USD prices; if a price is missing, the cap fails closed.
     *
     * @private
     * @param {{ maxNetworkFeeBps?: number, maxProtocolFeeBps?: number }} caps - The caps.
     * @param {SwidgeFee[]} fees - The fees.
     * @param {QuoteContext} context - The quote context.
     * @param {bigint} amountIn - The input amount.
     * @throws {MaximumFeeExceededError} If a fee exceeds its cap, or cannot be checked.
     */
    private _checkFeeCaps;
    /**
     * @private
     * @param {SwidgeFee} fee - The fee.
     * @param {QuoteContext} context - The quote context.
     * @param {bigint} amountIn - The input amount.
     * @returns {number | undefined} The fee in bps of the input, or undefined if it cannot be priced.
     */
    private _feeBps;
    /**
     * Resolves the chains to label status transactions with: the hints, else the chains of the
     * quoted assets (best effort, from the cached token list).
     *
     * @private
     * @param {SwidgeStatusOptions} options - The status options.
     * @param {any} quoteRequest - The echoed quote request.
     * @returns {Promise<{ from?: string | number, to?: string | number }>} The chains.
     */
    private _statusChains;
}
export type IWalletAccount = import("@tetherto/wdk-wallet").IWalletAccount;
export type IWalletAccountReadOnly = import("@tetherto/wdk-wallet").IWalletAccountReadOnly;
export type SwidgeOptions = import("@tetherto/wdk-wallet/protocols").SwidgeOptions;
export type SwidgeFee = import("@tetherto/wdk-wallet/protocols").SwidgeFee;
export type SwidgeQuote = import("@tetherto/wdk-wallet/protocols").SwidgeQuote;
export type SwidgeResult = import("@tetherto/wdk-wallet/protocols").SwidgeResult;
export type SwidgeStatus = import("@tetherto/wdk-wallet/protocols").SwidgeStatus;
export type SwidgeTransaction = import("@tetherto/wdk-wallet/protocols").SwidgeTransaction;
export type SwidgeProtocolConfig = import("@tetherto/wdk-wallet/protocols").SwidgeProtocolConfig;
export type SwidgeStatusOptions = import("@tetherto/wdk-wallet/protocols").SwidgeStatusOptions;
export type SwidgeStatusResult = import("@tetherto/wdk-wallet/protocols").SwidgeStatusResult;
export type SwidgeSupportedChain = import("@tetherto/wdk-wallet/protocols").SwidgeSupportedChain;
export type SwidgeSupportedToken = import("@tetherto/wdk-wallet/protocols").SwidgeSupportedToken;
export type SwidgeSupportedTokensOptions = import("@tetherto/wdk-wallet/protocols").SwidgeSupportedTokensOptions;
export type OneClickToken = import("./one-click-client.js").OneClickToken;
export type TokenSnapshot = import("./token-registry.js").TokenSnapshot;
export type AppFee = import("./referral.js").AppFee;
export type AccountFeeProfile = import("./account-types.js").AccountFeeProfile;
/**
 * A function that fetches a 1Click quote on the integrator's backend. It receives the
 * complete POST /v0/quote request body built by the module (with the referral already set) and
 * must return the 1Click quote response unchanged.
 */
export type QuoteProvider = (request: any) => Promise<any>;
/**
 * The configuration of the NEAR Intents swidge protocol.
 */
export type NearIntentsSwidgeProtocolConfig = {
    /**
     * - 1Click partner key (JWT), sent as X-API-Key. Expected for production; without it quotes are keyless and public only. A key used in a client app can be extracted from it: prefer 'baseUrl' or 'quoteProvider' there.
     */
    apiKey?: string;
    /**
     * - The 1Click API base url, e.g. the integrator's own proxy that adds the key (default: 'https://1click.chaindefuser.com').
     */
    baseUrl?: string;
    /**
     * - A custom fetch implementation, used for every 1Click request.
     */
    fetch?: typeof fetch;
    /**
     * - Fetches quotes on the integrator's backend. Takes precedence over baseUrl and apiKey for quotes; status, tokens and deposit-submit requests still go to the 1Click API.
     */
    quoteProvider?: QuoteProvider;
    /**
     * - The integrator's app name; sets the 1Click referral to '<appname>-tether-wdk' (default referral: 'tether-wdk').
     */
    appName?: string;
    /**
     * - App fees (integer bps). Total at most 475 bps keyless (a custom 'fetch' alone is keyless) and 500 bps with an authenticated path ('apiKey', 'baseUrl', 'quoteProvider').
     */
    appFees?: AppFee[];
    /**
     * - The source chain: a WDK blockchain name ('arbitrum'), a 1Click chain id ('arb') or an EVM chain id (42161). Detected from the account when omitted.
     */
    fromChain?: string | number;
    /**
     * - The default slippage tolerance as a decimal (default: 0.01 for 1%).
     */
    defaultSlippage?: number;
    /**
     * - How long a quote's deposit address stays valid, in ms (default: 30 minutes, 2 hours for BTC-family source chains).
     */
    deadlineMs?: number;
    /**
     * - How long 1Click waits for solver quotes, in ms (default: the API default).
     */
    quoteWaitingTimeMs?: number;
    /**
     * - Request confidential ('basic') handling of swaps. Default: true when an authenticated path is configured ('apiKey', 'baseUrl' or 'quoteProvider'; a custom 'fetch' alone does not count), false in keyless mode (1Click requires authentication for confidential quotes). Confidentiality covers the swap settlement, not the origin deposit or the destination payout, which stay public.
     */
    confidential?: boolean;
    /**
     * - The swap type of exact-in swaps (default: 'EXACT_INPUT'). 'FLEX_INPUT' accepts any deposit from 'minAmountIn' (the amount minus slippage) up. Exact-out swaps ('toTokenAmount') are always 'EXACT_OUTPUT'.
     */
    swapType?: "EXACT_INPUT" | "FLEX_INPUT";
    /**
     * - The timeout of every 1Click request, in ms (default: 15000).
     */
    timeoutMs?: number;
    /**
     * - The max. number of retries of failed GET requests (default: 2). Quotes and deposit-submits are never retried.
     */
    retries?: number;
    /**
     * - The base delay of the retry backoff, in ms (default: 300).
     */
    retryDelayMs?: number;
    /**
     * - The time to live of the cached 1Click token list, in ms (default: 10 minutes).
     */
    tokenCacheTtlMs?: number;
    /**
     * - Default max. network fee, in bps of the input amount (no default cap).
     */
    maxNetworkFeeBps?: number | bigint;
    /**
     * - Default max. protocol fee, in bps of the input amount (no default cap).
     */
    maxProtocolFeeBps?: number | bigint;
    /**
     * - The 1Click quote signing public key ('ed25519:<base58>'), to follow a key rotation without a release (default: the key built into the 1Click SDK).
     */
    quoteSigningPublicKey?: string;
    /**
     * - The max. age of a quote when its deposit is sent, in ms (default: 120000). Older quotes are refused with QuoteExpiredError.
     */
    maxQuoteAgeMs?: number;
    /**
     * - Native max sends keep this multiple of the network fee estimate for gas (default: 1.5, min. 1, max. 100).
     */
    maxAmountFeeMultiplier?: number;
};
/**
 * The 1Click swap type: 'EXACT_INPUT' (exact input amount), 'EXACT_OUTPUT' (exact output
 * amount) or 'FLEX_INPUT' (any deposit from 'minAmountIn' up is swapped).
 */
export type NearIntentsSwapType = "EXACT_INPUT" | "EXACT_OUTPUT" | "FLEX_INPUT";
/**
 * The NEAR Intents specific swidge options, added to the base swidge options.
 */
export type NearIntentsSwidgeExtraOptions = {
    /**
     * - Overrides the configured or detected source chain.
     */
    fromChain?: string | number;
    /**
     * - 'FLEX_INPUT' requests a flexible-input swap (needs 'fromTokenAmount'; deposits from 'minAmountIn' up are swapped, smaller ones refunded). 'EXACT_INPUT' / 'EXACT_OUTPUT' may be passed if they match the amount option (they override a 'FLEX_INPUT' configuration). 'ANY_INPUT' is not supported.
     */
    swapType?: NearIntentsSwapType;
    /**
     * - Overrides the 'confidential' configuration (and its default) for this call.
     */
    confidential?: boolean;
    /**
     * - Spend the max. amount of 'fromToken' (see getMaxSwidgeAmount) instead of 'fromTokenAmount'. On swidge, if the balance or gas no longer covers the quote, the module requotes once with the new max. and reports it ('requoted').
     */
    useMaxAmount?: boolean;
};
/**
 * The options of {@link NearIntentsSwidgeProtocol#getMaxSwidgeAmount}.
 */
export type MaxSwidgeAmountOptions = {
    /**
     * - The source token ('native', a contract address or a 1Click asset id).
     */
    fromToken: string;
    /**
     * - The source chain (default: the configured 'fromChain', else the chain detected from the account).
     */
    fromChain?: string | number;
    /**
     * - Overrides the 'maxAmountFeeMultiplier' configuration for this call (a number between 1 and 100).
     */
    feeMultiplier?: number;
};
/**
 * The options of {@link NearIntentsSwidgeProtocol#waitForCompletion}.
 */
export type WaitForCompletionOptions = {
    /**
     * - The polling interval, in ms (default: 5000).
     */
    intervalMs?: number;
    /**
     * - Give up after this time, in ms (default: 3600000). Throws TimeoutError.
     */
    timeoutMs?: number;
    /**
     * - Aborts the wait; the signal's reason is thrown.
     */
    signal?: AbortSignal;
    /**
     * - How long a 404 (deposit not yet seen by 1Click) counts as pending, in ms (default: 120000).
     */
    notFoundGraceMs?: number;
    /**
     * - Return on 'action-required' instead of waiting for the deadline (default: true).
     */
    returnOnActionRequired?: boolean;
    /**
     * - Called with every polled status.
     */
    onStatus?: (status: NearIntentsSwidgeStatusResult) => void;
    /**
     * - Source and destination chain hints passed to every getSwidgeStatus call, used to label the status transactions.
     */
    statusOptions?: SwidgeStatusOptions;
};
/**
 * The options of a NEAR Intents swidge: the base swidge options plus the NEAR Intents specific ones.
 */
export type NearIntentsSwidgeOptions = SwidgeOptions & NearIntentsSwidgeExtraOptions;
/**
 * The NEAR Intents specific fields of a swidge quote.
 */
export type NearIntentsSwidgeQuoteExtras = {
    /**
     * - The minimum input 1Click accepts (differs from fromTokenAmount for exact-out quotes).
     */
    minAmountIn: bigint;
    /**
     * - The 1Click swap type the quote was made with.
     */
    swapType: NearIntentsSwapType;
    /**
     * - True if the swap is confidential ('basic'); false if public.
     */
    confidential: boolean;
    /**
     * - The 1Click confidentiality mode of the quote.
     */
    confidentiality: "basic" | "public";
    /**
     * - How the account pays the deposit's network fee.
     */
    networkFeeMode: NetworkFeeMode;
    /**
     * - The app fees as 1Click returned them in the quote (empty if none).
     */
    appFeesEchoed: AppFee[];
    /**
     * - Whether 'fees' includes the network fee of the deposit. A quote never needs a balance: when the account cannot estimate the deposit (e.g. an unfunded wallet whose transfer simulation fails), the quote is still returned without the network fee.
     */
    networkFeeEstimate: NetworkFeeEstimate;
    /**
     * - The 1Click correlation id, for support requests.
     */
    correlationId?: string;
};
/**
 * The outcome of the network fee estimate of a quote.
 * - available true: 'fees' has a 'network' entry.
 * - available false: no 'network' entry. 'reason' says why: 'INSUFFICIENT_BALANCE' (the wallet
 *   could not simulate the deposit for lack of balance), 'ESTIMATE_FAILED' (any other estimate
 *   error, e.g. a revert without data or an RPC failure; see 'cause'), 'UNSUPPORTED' (no account
 *   is bound, or the account cannot quote transfers or returned no fee).
 */
export type NetworkFeeEstimate = {
    /**
     * - True if the network fee was estimated.
     */
    available: boolean;
    /**
     * - Why no estimate is available.
     */
    reason?: "INSUFFICIENT_BALANCE" | "ESTIMATE_FAILED" | "UNSUPPORTED";
    /**
     * - The wallet error of a failed estimate.
     */
    cause?: Error;
};
/**
 * How the account pays the deposit's network fee: 'native' (the chain's gas token),
 * 'token' (gasless accounts that pay in a token, e.g. an ERC-4337 paymaster token, a Tron
 * gas-free or TON gasless relay fee), or 'sponsored' (a sponsor pays, nothing is deducted).
 */
export type NetworkFeeMode = "native" | "token" | "sponsored";
/**
 * A NEAR Intents swidge quote: the base swidge quote plus the NEAR Intents specific fields.
 */
export type NearIntentsSwidgeQuote = SwidgeQuote & NearIntentsSwidgeQuoteExtras;
/**
 * The NEAR Intents specific fields of a swidge result.
 */
export type NearIntentsSwidgeResultExtras = {
    /**
     * - The 1Click deposit address the funds were sent to.
     */
    depositAddress: string;
    /**
     * - The deposit memo, if any.
     */
    depositMemo?: string;
    /**
     * - The 1Click swap type the quote was made with.
     */
    swapType: NearIntentsSwapType;
    /**
     * - The minimum input 1Click accepts; a smaller deposit is refunded.
     */
    minAmountIn: bigint;
    /**
     * - True if the swap is confidential ('basic'); false if public.
     */
    confidential: boolean;
    /**
     * - The 1Click confidentiality mode of the quote.
     */
    confidentiality: "basic" | "public";
    /**
     * - How the account paid the deposit's network fee.
     */
    networkFeeMode: NetworkFeeMode;
    /**
     * - The app fees as 1Click returned them in the quote (empty if none).
     */
    appFeesEchoed: AppFee[];
    /**
     * - What 'hash' identifies: an on-chain transaction, an ERC-4337 UserOperation, or a Tron gas-free relay transfer. Only on-chain hashes are reported to 1Click and listed in 'transactions'.
     */
    hashType: "transaction" | "user-operation" | "gasfree-transfer";
    /**
     * - True if the deposit hash was reported to 1Click (POST /v0/deposit/submit). False is not fatal: 1Click also detects deposits on its own.
     */
    depositSubmitted: boolean;
    /**
     * - The error of the deposit report, if it failed.
     */
    depositSubmitError?: Error;
    /**
     * - The 1Click correlation id, for support requests.
     */
    correlationId?: string;
    /**
     * - The 1Click quote signature; keep it with the quote for disputes.
     */
    quoteSignature?: string;
    /**
     * - The full 1Click quote response.
     */
    quoteResponse: any;
    /**
     * - Unix timestamp (seconds) of the quote deadline; deposits after it are refunded.
     */
    expiry?: number;
    /**
     * - Estimated duration in seconds after the deposit confirms.
     */
    estimatedDuration?: number;
    /**
     * - True if a max send was requoted because the balance or gas no longer covered the first quote. 'fromTokenAmount' and 'quoteResponse' are those of the new quote.
     */
    requoted: boolean;
    /**
     * - The input amount of the first quote, when requoted.
     */
    initialFromTokenAmount?: bigint;
};
/**
 * A NEAR Intents swidge result: the base swidge result plus the NEAR Intents specific fields.
 */
export type NearIntentsSwidgeResult = SwidgeResult & NearIntentsSwidgeResultExtras;
/**
 * The action a swidge in the 'action-required' status needs: the deposit is incomplete.
 */
export type NearIntentsActionRequired = {
    /**
     * - Why action is required: the deposit address received less than the quoted input.
     */
    reason: "INCOMPLETE_DEPOSIT";
    /**
     * - The amount the deposit address must receive.
     */
    requiredAmount: bigint;
    /**
     * - The amount received so far.
     */
    depositedAmount: bigint;
    /**
     * - The missing amount; send it to the deposit address before the deadline, or the deposit is refunded.
     */
    shortfall: bigint;
    /**
     * - Unix timestamp (seconds) of the deadline.
     */
    deadline?: number;
    /**
     * - The 1Click deposit address the shortfall must be sent to.
     */
    depositAddress: string;
    /**
     * - The deposit memo to attach to the shortfall transfer, if any.
     */
    depositMemo?: string;
};
/**
 * The NEAR Intents specific fields of a swidge status.
 */
export type NearIntentsSwidgeStatusExtras = {
    /**
     * - The status as 1Click reported it (e.g. 'PENDING_DEPOSIT', 'SUCCESS'), before mapping to the WDK status.
     */
    rawStatus: string;
    /**
     * - True when 'status' was derived by this module rather than reported by 1Click. Only 'expired' is derived: 1Click has no expired status; the module reports 'expired' when 1Click still says PENDING_DEPOSIT ('rawStatus') after the quote deadline.
     */
    derived?: boolean;
    /**
     * - When 1Click last updated the status.
     */
    updatedAt?: string;
    /**
     * - The 1Click correlation id.
     */
    correlationId?: string;
    /**
     * - The 1Click swap type, if 1Click returned the quote.
     */
    swapType?: NearIntentsSwapType;
    /**
     * - The minimum input of the quote; for FLEX_INPUT, smaller deposits are refunded.
     */
    minAmountIn?: bigint;
    /**
     * - The amount 1Click received at the deposit address, if reported.
     */
    depositedAmount?: bigint;
    /**
     * - The amount refunded to the refund address.
     */
    refundedAmount?: bigint;
    /**
     * - The 1Click refund reason. For a FLEX_INPUT refund of a deposit below 'minAmountIn' without a 1Click reason: 'DEPOSIT_BELOW_MIN_AMOUNT_IN'.
     */
    refundReason?: string;
    /**
     * - Set when the status is 'action-required'.
     */
    actionRequired?: NearIntentsActionRequired;
};
/**
 * A NEAR Intents swidge status: the base swidge status plus the NEAR Intents specific fields.
 */
export type NearIntentsSwidgeStatusResult = SwidgeStatusResult & NearIntentsSwidgeStatusExtras;
/**
 * A chain listed by 1Click. 'sourceSupported' is true if this module can deposit from it.
 */
export type NearIntentsSupportedChain = SwidgeSupportedChain & {
    sourceSupported: boolean;
};
/**
 * A token listed by 1Click, with its 1Click asset id ('assetId') and, when 1Click has one, its
 * USD price ('priceUsd').
 */
export type NearIntentsSupportedToken = SwidgeSupportedToken & {
    assetId: string;
    priceUsd?: number;
};
/**
 * The resolved chains, tokens and settings of a quote request.
 */
export type QuoteContext = {
    /**
     * - The 1Click source chain id.
     */
    sourceChain: string;
    /**
     * - The 1Click destination chain id.
     */
    destinationChain: string;
    /**
     * - The 1Click token sent from the source chain.
     */
    originToken: OneClickToken;
    /**
     * - The 1Click token received on the destination chain.
     */
    destinationToken: OneClickToken;
    /**
     * - The requested amount, in base units: the input for exact-in and flex-input swaps, the output for exact-out swaps.
     */
    amount: bigint;
    /**
     * - The 1Click swap type of the request.
     */
    swapType: NearIntentsSwapType;
    /**
     * - True if the quote requests confidentiality 'basic'.
     */
    confidential: boolean;
    /**
     * - The account address, if an account is bound.
     */
    address: string | undefined;
    /**
     * - The 1Click token list snapshot the tokens were resolved from.
     */
    snapshot: TokenSnapshot;
};
import { SwidgeProtocol } from '@tetherto/wdk-wallet/protocols';
import OneClickClient from './one-click-client.js';
