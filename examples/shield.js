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

const USDT = '0xdAC17F958D2ee523a2206206994597C13D831ec7' // USDT on Ethereum
const TRON_USDT = 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t' // USDT on Tron

// Experimental. Shields USDT from the account's own chain into its NEAR Confidential Balance.
// The deposit is a normal token transfer with the usual balance checks. Needs a partner key.
export async function shieldUsdt (nearIntents, amount) {
  // Sign in first: the quote carries the session, and the balance read needs it.
  await nearIntents.authenticateConfidentialBalance()

  const result = await nearIntents.swidge({ fromToken: USDT, toToken: USDT, fromTokenAmount: amount, toConfidentialBalance: true })
  const { status } = await nearIntents.waitForCompletion(result.id) // 'completed' once credited

  return { status, balances: await nearIntents.getConfidentialBalances() }
}

// Experimental. Another account of your app pays the shield: here its Tron account sends USDT to
// the deposit address. The NEAR Confidential Balance belongs to the account behind nearIntents,
// which signs and sends nothing. Pay the deposit address once.
export async function shieldFromTron (nearIntents, tronAccount, amount) {
  const deposit = await nearIntents.createShieldDeposit({
    fromChain: 'tron',
    fromToken: TRON_USDT,
    toToken: TRON_USDT,
    fromTokenAmount: amount,
    refundAddress: await tronAccount.getAddress()
  })

  await tronAccount.transfer({ token: deposit.fromTokenAddress, recipient: deposit.depositAddress, amount: deposit.amountIn })
  return deposit.id // follow it with nearIntents.getSwidgeStatus(deposit.id)
}
