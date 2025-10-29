import { makeConfig } from 'cleaner-config'
import {
  asDate,
  asMap,
  asObject,
  asOptional,
  asString,
  asUnknown
} from 'cleaners'
import {
  addEdgeCorePlugins,
  EdgeAccount,
  EdgeContext,
  EdgeCurrencyWallet,
  EdgeSwapQuote,
  EdgeSwapRequest,
  lockEdgeCorePlugins,
  makeEdgeContext,
  makeFakeEdgeWorld
} from 'edge-core-js'
import accountBasedPlugins from 'edge-currency-accountbased'
import currencyPlugins from 'edge-currency-plugins'
import fs from 'fs'

import edgeExchangePlugins from '../src'
import { arrrCurrencyInfo } from './fakeArrrInfo'
import { makeFakePlugin } from './fakeCurrencyPlugin'
import { asTestConfig } from './testconfig'

const DUMP_USER_FILE = './test/fakeUserDump.json'
const config = makeConfig(asTestConfig, './test/testconfig.json')

const asFakeUser = asObject({
  username: asString,
  lastLogin: asOptional(asDate),
  loginId: asString,
  loginKey: asString,
  repos: asMap(asMap(asUnknown)),
  server: asUnknown
})

const asUserDump = asObject({
  loginKey: asString,
  data: asFakeUser
})

interface FetchQuoteParams {
  fromWallet: EdgeCurrencyWallet
  toWallet: EdgeCurrencyWallet
  fromCurrencyCode: string
  toCurrencyCode: string
  exchangeAmount: string
  quoteFor: 'from' | 'to'
}

async function fetchQuote(
  params: FetchQuoteParams & { account: EdgeAccount }
): Promise<EdgeSwapQuote | null> {
  const {
    fromWallet,
    toWallet,
    fromCurrencyCode,
    toCurrencyCode,
    exchangeAmount,
    quoteFor,
    account
  } = params

  console.log(`Request: ${fromCurrencyCode} to ${toCurrencyCode}`)
  console.log(`Amount: ${quoteFor} ${exchangeAmount}`)

  const request: EdgeSwapRequest = {
    fromWallet,
    toWallet,
    fromTokenId: null,
    toTokenId: null,
    nativeAmount: exchangeAmount,
    quoteFor
  }

  //   readonly makeSpend: (spendInfo: EdgeSpendInfo) => Promise<EdgeTransaction>
  //   readonly signTx: (tx: EdgeTransaction) => Promise<EdgeTransaction>

  try {
    const quote = await account.fetchSwapQuote(request)
    console.log('Quote:', quote)

    return quote
  } catch (error: any) {
    console.log('Error:', error.message)
    return null
  }
}
// @typescript-eslint/no-unused-vars
async function testCustomWallets(account: EdgeAccount): Promise<void> {
  try {
    const customBtcMnemonic = 'orchard motor define accuse adjust park scout seed security only loyal bonus'
    const customEthMnemonic = 'orchard motor define accuse adjust park scout seed security only loyal bonus'

    // const customBtcPrivateKey = '' // BTC
    // const customEthPrivateKey = '' // ETH (0x...)

    console.log('Creating custom BTC wallet...')
    const customBtcWalletInfo = await account.createCurrencyWallet(
      'wallet:bitcoin',
      {
        mnemonic: customBtcMnemonic,
        // privateKey: customBtcPrivateKey, // Alternative to mnemonic
        fiatCurrencyCode: 'iso:USD'
      }
    )

    console.log('Creating custom ETH wallet...')
    const customEthWalletInfo = await account.createCurrencyWallet(
      'wallet:ethereum',
      {
        mnemonic: customEthMnemonic,
        // privateKey: customEthPrivateKey, // Alternative to mnemonic
        fiatCurrencyCode: 'iso:USD'
      }
    )

    const customBtcWallet = await account.waitForCurrencyWallet(
      customBtcWalletInfo.id
    )
    const customEthWallet = await account.waitForCurrencyWallet(
      customEthWalletInfo.id
    )

    await customBtcWallet.changePaused(false)
    await customEthWallet.changePaused(false)

    const btcAddress = await customBtcWallet.getReceiveAddress({
      tokenId: null
    })
    const ethAddress = await customEthWallet.getReceiveAddress({
      tokenId: null
    })

    console.log('Custom BTC Address:', btcAddress.publicAddress)
    console.log('Custom ETH Address:', ethAddress.publicAddress)

    console.log('Testing swap between custom wallets...')
    await fetchQuote({
      fromWallet: customBtcWallet,
      fromCurrencyCode: 'BTC',
      toWallet: customEthWallet,
      toCurrencyCode: 'ETH',
        exchangeAmount: '6000', // ~$3 in BTC (6000 satoshi)
      quoteFor: 'from',
      account
    })
    console.log('Custom wallet test completed successfully!')
  } catch (error: any) {
    console.log('Custom wallet test error:', error.message)
    console.log('Stack:', error.stack)
  }
}
// @typescript-eslint/no-unused-vars
// async function testCustomWalletsWithPrivateKeys(
//   account: EdgeAccount
// ): Promise<void> {
//   try {
//     const customBtcPrivateKey =
//       'L4rK1yDtCWekvXuE6oXD9jCYfFNV2cWRpVuPLBcCU2z8TrisoyY1' // Example BTC private key (WIF format)
//     const customEthPrivateKey =
//       '0x0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef' // Example ETH private key (hex format)

//     console.log('Creating custom BTC wallet with private key...')
//     const customBtcWalletInfo = await account.createCurrencyWallet(
//       'wallet:bitcoin',
//       {
//         privateKey: customBtcPrivateKey,
//         fiatCurrencyCode: 'iso:USD'
//       }
//     )

//     console.log('Creating custom ETH wallet with private key...')
//     const customEthWalletInfo = await account.createCurrencyWallet(
//       'wallet:ethereum',
//       {
//         privateKey: customEthPrivateKey,
//         fiatCurrencyCode: 'iso:USD'
//       }
//     )

//     const customBtcWallet = await account.waitForCurrencyWallet(
//       customBtcWalletInfo.id
//     )
//     const customEthWallet = await account.waitForCurrencyWallet(
//       customEthWalletInfo.id
//     )

//     await customBtcWallet.changePaused(false)
//     await customEthWallet.changePaused(false)

//     const btcAddress = await customBtcWallet.getReceiveAddress({
//       tokenId: null
//     })
//     const ethAddress = await customEthWallet.getReceiveAddress({
//       tokenId: null
//     })

//     console.log('Custom BTC Address:', btcAddress.publicAddress)
//     console.log('Custom ETH Address:', ethAddress.publicAddress)

//     console.log('Testing swap between custom wallets with private keys...')
//     await fetchQuote({
//       fromWallet: customBtcWallet,
//       fromCurrencyCode: 'BTC',
//       toWallet: customEthWallet,
//       toCurrencyCode: 'ETH',
//       exchangeAmount: '100000', // 0.001 BTC in satoshi (small amount for testing)
//       quoteFor: 'from',
//       account
//     })

//     console.log('Custom wallet with private keys test completed successfully!')
//   } catch (error: any) {
//     console.log('Custom wallet with private keys test error:', error.message)
//     console.log('Stack:', error.stack)
//   }
// }

async function main(): Promise<void> {
  const { avalanche, ethereum, polygon } = accountBasedPlugins

  const allPlugins = {
    avalanche,
    ethereum,
    polygon,
    ...currencyPlugins,
    ...edgeExchangePlugins,
    piratechain: makeFakePlugin(arrrCurrencyInfo)
  }

  addEdgeCorePlugins(allPlugins)
  lockEdgeCorePlugins()

  const userFile = fs.readFileSync(DUMP_USER_FILE, { encoding: 'utf8' })
  const json = JSON.parse(userFile)
  const dump = asUserDump(json)
  const loginKey = dump.loginKey
  const fakeUsers = [dump.data]

  const {
    YOLO_DUMP,
    YOLO_KEY,
    YOLO_PIN,
    YOLO_PASSWORD,
    YOLO_OTPKEY,
    YOLO_USERNAME
  } = config

  const contextOpts = {
    apiKey: '',
    appId: '',
    plugins: {
      bitcoin: true,
      bitcoincash: true,
      ethereum: config.ETHEREUM_INIT,
      avalanche: config.AVALANCHE_INIT,
      lifi: config.LIFI_INIT,
      polygon: config.POLYGON_INIT,
      piratechain: true,
      rango: config.RANGO_INIT,
      thorchain: config.THORCHAIN_INIT,
      swapkit: config.SWAPKIT_INIT,
      dkit: config.DKIT_INIT
    }
  }

  let account: EdgeAccount | undefined
  let context: EdgeContext
  if (YOLO_DUMP) {
    const world = await makeFakeEdgeWorld(fakeUsers, {})
    context = await world.makeEdgeContext({
      ...contextOpts,
      allowNetworkAccess: true // Enable network access for DKit testing
    })
    account = await context.loginWithKey('bob', loginKey, {
      pauseWallets: true
    })
  } else {
    context = await makeEdgeContext(contextOpts)
    if (YOLO_USERNAME == null) {
      throw new Error('No username')
    }
    if (YOLO_KEY != null) {
      account = await context.loginWithKey(YOLO_USERNAME, YOLO_KEY, {
        pauseWallets: true
      })
    } else if (YOLO_PIN != null) {
      account = await context.loginWithPIN(YOLO_USERNAME, YOLO_PIN, {
        pauseWallets: true
      })
    } else if (YOLO_PASSWORD != null) {
      account = await context.loginWithPassword(YOLO_USERNAME, YOLO_PASSWORD, {
        otpKey: YOLO_OTPKEY,
        pauseWallets: true
      })
    }
    if (account == null) {
      throw new Error('No account')
    }
  }
  await context.changeLogSettings({
    defaultLogLevel: 'info',
    sources: {}
  })

  // Get wallet info
  const btcInfo = await account.getFirstWalletInfo('wallet:bitcoin')
  const bchInfo = await account.getFirstWalletInfo('wallet:bitcoincash')
  const ethInfo = await account.getFirstWalletInfo('wallet:ethereum')
  // const avaxInfo = await account.getFirstWalletInfo('wallet:avalanche')
  // const arrrInfo = await account.getFirstWalletInfo('wallet:piratechain')
  // const maticInfo = await account.getFirstWalletInfo('wallet:polygon')
  // const dogeInfo = await account.getFirstWalletInfo('wallet:dogecoin')
  // const ltcInfo = await account.getFirstWalletInfo('wallet:litecoin')
  // const thorInfo = await account.getFirstWalletInfo('wallet:thorchainrune')

  console.log('=== Wallet Info ===')
  console.log('BTC Info:', btcInfo?.id)
  console.log('ETH Info:', ethInfo?.id)
  // console.log('AVAX Info:', avaxInfo?.id)
  // console.log('MATIC Info:', maticInfo?.id)
  // console.log('DOGE Info:', dogeInfo?.id)
  // console.log('LTC Info:', ltcInfo?.id)
  // console.log('THOR Info:', thorInfo?.id)

  // Create wallets
  const btcWallet = await account.waitForCurrencyWallet(btcInfo?.id ?? '')
  const bchWallet = await account.waitForCurrencyWallet(bchInfo?.id ?? '')
  const ethWallet = await account.waitForCurrencyWallet(ethInfo?.id ?? '')
  // const avaxWallet = await account.waitForCurrencyWallet(avaxInfo?.id ?? '')
  // const arrrWallet = await account.waitForCurrencyWallet(arrrInfo?.id ?? '')
  // const maticWallet = await account.waitForCurrencyWallet(maticInfo?.id ?? '')
  // const dogeWallet = await account.waitForCurrencyWallet(dogeInfo?.id ?? '')
  // const ltcWallet = await account.waitForCurrencyWallet(ltcInfo?.id ?? '')
  // const thorWallet = await account.waitForCurrencyWallet(thorInfo?.id ?? '')

  // Unpause wallets
  await ethWallet.changePaused(false)
  // await avaxWallet.changePaused(false)
  // await maticWallet.changePaused(false)

  console.log('=== Wallets Created ===')
  console.log('ETH Wallet ID:', ethWallet.id)
  // console.log('AVAX Wallet ID:', avaxWallet.id)
  // console.log('MATIC Wallet ID:', maticWallet.id)

  // Test BTC -> BCH (UTXO to UTXO)
  await fetchQuote({
    fromWallet: btcWallet,
    fromCurrencyCode: 'BTC',
    toWallet: bchWallet,
    toCurrencyCode: 'BCH',
    exchangeAmount: '1000000', // 0.01 BTC in satoshi
    quoteFor: 'from',
    account
  })

  // Test BTC -> BCH (UTXO to UTXO) - already tested above

  // Test BTC -> ETH (UTXO to EVM)
  // await fetchQuote({
  //     fromWallet: btcWallet,
  //     fromCurrencyCode: 'BTC',
  //     toWallet: ethWallet,
  //     toCurrencyCode: 'ETH',
  //     exchangeAmount: '1000000', // 0.01 BTC in satoshi
  //     quoteFor: 'from',
  //     account
  // });

  // Test BTC -> AVAX (UTXO to EVM)
  // await fetchQuote({
  //     fromWallet: btcWallet,
  //     fromCurrencyCode: 'BTC',
  //     toWallet: arrrWallet,
  //     toCurrencyCode: 'ARRR',
  //     exchangeAmount: '1000000', // 0.01 BTC in satoshi
  //     quoteFor: 'from',
  //     account
  // });

  // Test BTC -> MATIC (UTXO to EVM)
  // await fetchQuote({
  //     fromWallet: btcWallet,
  //     fromCurrencyCode: 'BTC',
  //     toWallet: maticWallet,
  //     toCurrencyCode: 'MATIC',
  //     exchangeAmount: '1000000', // 0.01 BTC in satoshi
  //     quoteFor: 'from',
  //     account
  // });

  // // Test ETH -> AVAX (EVM to EVM)
  // await fetchQuote({
  //     fromWallet: ethWallet,
  //     fromCurrencyCode: 'ETH',
  //     toWallet: avaxWallet,
  //     toCurrencyCode: 'AVAX',
  //     exchangeAmount: '10000000000000000', // 0.01 ETH in wei
  //     quoteFor: 'from',
  //     account
  // });

  // // Test ETH -> MATIC (EVM to EVM)
  // await fetchQuote({
  //     fromWallet: ethWallet,
  //     fromCurrencyCode: 'ETH',
  //     toWallet: maticWallet,
  //     toCurrencyCode: 'MATIC',
  //     exchangeAmount: '10000000000000000', // 0.01 ETH in wei
  //     quoteFor: 'from',
  //     account
  // });

  // Test AVAX -> MATIC (EVM to EVM)
  // await fetchQuote({
  //     fromWallet: avaxWallet,
  //     fromCurrencyCode: 'AVAX',
  //     toWallet: maticWallet,
  //     toCurrencyCode: 'MATIC',
  //     exchangeAmount: '1000000000000000000', // 1 AVAX in wei
  //     quoteFor: 'from',
  //     account
  // });

  // Additional tests for supported networks only

  //   // Test ETH -> BTC (EVM to UTXO)
  //   await fetchQuote({
  //     fromWallet: ethWallet,
  //     fromCurrencyCode: 'ETH',
  //     toWallet: btcWallet,
  //     toCurrencyCode: 'BTC',
  //     exchangeAmount: '0.01',
  //     quoteFor: 'from'
  //   })

  // Test BTC -> AVAX (UTXO to EVM)
  //   await fetchQuote({
  //     fromWallet: btcWallet,
  //     fromCurrencyCode: 'BTC',
  //     toWallet: avaxWallet,
  //     toCurrencyCode: 'AVAX',
  //     exchangeAmount: '0.01',
  //     quoteFor: 'from'
  //   })

  //   // Test AVAX -> BTC (EVM to UTXO)
  //   await fetchQuote({
  //     fromWallet: avaxWallet,
  //     fromCurrencyCode: 'AVAX',
  //     toWallet: btcWallet,
  //     toCurrencyCode: 'BTC',
  //     exchangeAmount: '0.1',
  //     quoteFor: 'from'
  //   })

  // Test ETH -> MATIC (EVM to EVM)
  //   await fetchQuote({
  //     fromWallet: ethWallet,
  //     fromCurrencyCode: 'ETH',
  //     toWallet: maticWallet,
  //     toCurrencyCode: 'MATIC',
  //     exchangeAmount: '0.01',
  //     quoteFor: 'from'
  //   })

  //   // Test MATIC -> ETH (EVM to EVM)
  //   await fetchQuote({
  //     fromWallet: maticWallet,
  //     fromCurrencyCode: 'MATIC',
  //     toWallet: ethWallet,
  //     toCurrencyCode: 'ETH',
  //     exchangeAmount: '10',
  //     quoteFor: 'from'
  //   })

  // Test DKit - BTC -> ETH (UTXO to EVM)
  console.log('=== Testing DKit BTC -> ETH ===')
  await fetchQuote({
    fromWallet: btcWallet,
    fromCurrencyCode: 'BTC',
    toWallet: ethWallet,
    toCurrencyCode: 'ETH',
    exchangeAmount: '10000', // ~$3 in BTC (10000 satoshi)
    quoteFor: 'from',
    account
  })

  // Test DKit - ETH -> BTC (EVM to UTXO)
  console.log('=== Testing DKit ETH -> BTC ===')
  await fetchQuote({
    fromWallet: ethWallet,
    fromCurrencyCode: 'ETH',
    toWallet: btcWallet,
    toCurrencyCode: 'BTC',
    exchangeAmount: '10000000000000000', // ~$3 in ETH (10000000000000000 wei)
    quoteFor: 'from',
    account
  })

  console.log('=== Testing Custom Wallets ===')
  await testCustomWallets(account)

  // await testCustomWalletsWithPrivateKeys(account)

  console.log('-----------------------------')
  console.log('=== Extended Network Test Complete ===')
  process.exit(0)
}

main().catch(e => {
  console.log('Main error:', e.message)
  console.log('Stack:', e.stack)
  process.exit(-1)
})
