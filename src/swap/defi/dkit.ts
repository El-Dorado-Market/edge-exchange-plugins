import { gt, toFixed } from 'biggystring'
import {
  asArray,
  asBoolean,
  asNumber,
  asObject,
  asOptional,
  asString
} from 'cleaners'
import {
  EdgeCorePluginOptions,
  EdgeCurrencyWallet,
  EdgeFetchFunction,
  EdgeLog,
  EdgeSpendInfo,
  EdgeSwapInfo,
  EdgeSwapPlugin,
  EdgeSwapQuote,
  EdgeSwapRequest,
  EdgeTransaction,
  SwapCurrencyError
} from 'edge-core-js/types'

import { makeSwapPluginQuote } from '../../util/swapHelpers'
import {
  convertRequest,
  getAddress,
  promiseWithTimeout
} from '../../util/utils'
import { EdgeSwapRequestPlugin } from '../types'
import { getEvmApprovalData } from './defiUtils'
import { getGasLimit } from './thorchain/thorchainCommon'

// DKit API Types with cleaners

const asDkitQuoteRoute = asObject({
  sellAsset: asString,
  buyAsset: asString,
  sellAmount: asString,
  expectedBuyAmount: asString,
  expectedBuyAmountMaxSlippage: asString,
  inboundAddress: asOptional(asString),
  destinationAddress: asString,
  memo: asOptional(asString),
  expiration: asOptional(asString),
  totalSlippageBps: asNumber,
  estimatedTime: asObject({
    inbound: asNumber,
    swap: asNumber,
    outbound: asNumber,
    total: asNumber
  }),
  fees: asArray(
    asObject({
      type: asString,
      amount: asString,
      asset: asString,
      chain: asString,
      protocol: asString
    })
  ),
  legs: asArray(
    asObject({
      provider: asString,
      sellAsset: asString,
      sellAmount: asString,
      buyAsset: asString,
      buyAmount: asString,
      buyAmountMaxSlippage: asString,
      fees: asArray(
        asObject({
          type: asString,
          amount: asString,
          asset: asString,
          chain: asString,
          protocol: asString
        })
      )
    })
  ),
  providers: asArray(asString),
  warnings: asArray(asString),
  meta: asObject({
    priceImpact: asNumber,
    assets: asArray(
      asObject({
        asset: asString,
        price: asNumber,
        image: asString
      })
    ),
    affiliate: asString,
    affiliateFee: asNumber,
    tags: asArray(asString),
    txType: asOptional(asString)
  })
})

const asDkitQuoteParams = asObject({
  sellAsset: asString,
  buyAsset: asString,
  sellAmount: asString,
  slippage: asNumber,
  sourceAddress: asString,
  destinationAddress: asString,
  includeTx: asOptional(asBoolean, true)
})

const asDkitQuoteResponse = asObject({
  quoteId: asString,
  routes: asArray(asDkitQuoteRoute)
})

const asDkitErrorResponse = asObject({
  error: asString,
  message: asOptional(asString),
  code: asOptional(asNumber)
})

interface ChainResult {
  publicAddress: string
  memo: string
  unsignedTx?: string
  approvalData?: EdgeTransaction
}

interface GetResultProps {
  tx?: {
    to?: string
    data?: string
  }
  bestRoute: {
    inboundAddress?: string
    memo?: string
  }
  fromTokenId: string | null
  fromCurrencyCode: string
  fromWallet: EdgeCurrencyWallet
  nativeAmount: string
}

// ============================================================================
// CONFIGURATION
// ============================================================================

const swapInfo: EdgeSwapInfo = {
  pluginId: 'dkit',
  isDex: true,
  displayName: 'DKit',
  supportEmail: 'support@edge.app'
}

const DKIT_DEFAULT_SLIPPAGE = 0.5 // 0.5%
const DKIT_DEFAULT_EXPIRATION_MS = 1000 * 60 // 1 minute
const DKIT_BASE_URL = 'https://api.dkit.xyz/v1'

const asInitOptions = asObject({
  apiKey: asOptional(asString),
  defaultSlippage: asOptional(asNumber, DKIT_DEFAULT_SLIPPAGE)
})

const EVM_CHAINS: { [key: string]: string } = {
  ethereum: 'ETH',
  avalanche: 'AVAX',
  polygon: 'MATIC',
  binancesmartchain: 'BSC',
  optimism: 'OP',
  arbitrum: 'ARB',
  base: 'BASE'
}

const UTXO_CHAINS: { [key: string]: string } = {
  bitcoin: 'BTC',
  bitcoincash: 'BCH',
  dogecoin: 'DOGE',
  litecoin: 'LTC',
  dash: 'DASH',
  zcash: 'ZEC'
}

const CHAIN_MAP: { [key: string]: string } = {
  // EVM chains
  ...EVM_CHAINS,

  // UTXO chains
  ...UTXO_CHAINS,

  solana: 'SOL',

  // Other chains
  cosmos: 'GAIA',
  thorchainrune: 'THOR',
  xrp: 'XRP',
  polkadot: 'DOT',
  hyperevm: 'HYPE',
  kujira: 'KUJI',
  maya: 'MAYA',
  radix: 'XRD'
}

const isEvmChain = (pluginId: string): boolean => {
  return Object.keys(EVM_CHAINS).includes(pluginId)
}

const isChainSupported = (pluginId: string): boolean => {
  return Object.keys(CHAIN_MAP).includes(pluginId)
}

// DKit API Quote
const dkitApiQuote = async (
  dkitParams: Parameters<typeof asDkitQuoteParams>[0],
  fetch: EdgeFetchFunction,
  apiKey: string
): Promise<ReturnType<typeof asDkitQuoteResponse>> => {
  const cleanParams = asDkitQuoteParams(dkitParams)

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json'
  }

  if (apiKey !== '') {
    headers['x-api-key'] = apiKey
  }

  const response = await promiseWithTimeout(
    fetch(`${DKIT_BASE_URL}/quote`, {
      method: 'POST',
      headers,
      body: JSON.stringify(cleanParams)
    }),
    10000
  )

  const responseText = await response.text()

  if (!response.ok) {
    let errorMessage = `DKit API request failed: HTTP ${response.status}`

    try {
      const errorData = JSON.parse(responseText)
      const cleanError = asDkitErrorResponse(errorData)
      errorMessage = `DKit API error: ${cleanError.error} - ${
        cleanError?.message ?? 'Unknown error'
      }`
    } catch {
      errorMessage = `DKit API request failed: HTTP ${response.status} - ${
        responseText !== '' ? responseText : 'Empty response'
      }`
    }

    throw new Error(errorMessage)
  }

  return asDkitQuoteResponse(JSON.parse(responseText))
}

// Convert Edge currency to DKit asset format
const convertToDKitAsset = (
  pluginId?: string,
  currencyCode?: string,
  tokenId?: string | null
): string => {
  if (pluginId == null || currencyCode == null) {
    throw new Error(
      `Invalid parameters: pluginId=${pluginId ?? 'undefined'}, currencyCode=${
        currencyCode ?? 'undefined'
      }`
    )
  }

  const chainMapping = CHAIN_MAP?.[pluginId]
  if (chainMapping == null) {
    throw new Error(`Unsupported chain: ${pluginId}`)
  }

  // DKit format: CHAIN.CURRENCY or CHAIN.CURRENCY-0xTOKENID
  if (tokenId != null && tokenId !== 'null') {
    const tokenAddress = tokenId.startsWith('0x') ? tokenId : `0x${tokenId}`
    return asString(`${chainMapping}.${currencyCode}-${tokenAddress}`)
  }

  return asString(`${chainMapping}.${currencyCode}`)
}

// Get expiration ms
const getExpirationMs = (expiration: string | number | null = null): Date => {
  const expirationMs =
    expiration != null
      ? parseInt(`${expiration}000`)
      : Date.now() + DKIT_DEFAULT_EXPIRATION_MS

  return new Date(expirationMs)
}

type DKitErrorCode =
  | 'unknownError'
  | 'tradingHalted'
  | 'providerQuoteTimeout'
  | 'tokenNotFound'
  | 'unsupportedChainId'
  | 'invalidSellAmount'
  | 'crossChainNotSupported'
  | 'insufficientLiquidity'
  | 'swapAmountTooSmall'
  | 'quoteNotFound'
  | 'dexAggregationNotSupported'
  | 'httpError'
  | 'missingChainflipBuyAsset'
  | 'missingChainflipBuyChain'
  | 'missingChainflipSellAsset'
  | 'missingChainflipSellChain'

// DKIT Error Handling - remove it if not needed
const handleDKitError = (log: EdgeLog, error: Error, context: string): void => {
  const errorMessage = error?.message
  log.warn(`DKit ${context} failed: ${errorMessage}`)

  // Check and replace with dkit error keys
  const errorCategories: Record<DKitErrorCode, string> = {
    unknownError: 'Unknown error occurred',
    tradingHalted: 'Trading is currently halted',
    providerQuoteTimeout: 'Provider quote request timed out',
    tokenNotFound: 'Token not found',
    unsupportedChainId: 'Unsupported chain ID',
    invalidSellAmount: 'Invalid sell amount',
    crossChainNotSupported: 'Cross-chain swaps not supported',
    insufficientLiquidity: 'Insufficient liquidity for this swap',
    swapAmountTooSmall: 'Swap amount is too small',
    quoteNotFound: 'No quote available for this swap',
    dexAggregationNotSupported: 'DEX aggregation not supported',
    httpError: 'HTTP request failed',
    missingChainflipBuyAsset: 'Missing Chainflip buy asset',
    missingChainflipBuyChain: 'Missing Chainflip buy chain',
    missingChainflipSellAsset: 'Missing Chainflip sell asset',
    missingChainflipSellChain: 'Missing Chainflip sell chain'
  }

  const matchedCategory =
    Object.keys(errorCategories).find(key => errorMessage.includes(key)) ??
    'unknownError'

  const errorCode = matchedCategory as DKitErrorCode
  const errorMessageReadable = errorCategories[errorCode]

  log.warn(
    `DKit Error Code: ${errorCode} - ${errorMessageReadable} - ${errorMessage}`
  )
}

// Add gas limit for EVM chains
const addGasLimitIfNeeded = (
  spendInfo: EdgeSpendInfo,
  fromTokenId: string | null,
  fromWallet: EdgeCurrencyWallet
): EdgeSpendInfo => {
  const gasLimit = getGasLimit(fromWallet.currencyInfo.pluginId, fromTokenId)

  if (gasLimit != null) {
    return {
      ...spendInfo,
      networkFeeOption: 'custom',
      customNetworkFee: {
        ...spendInfo.customNetworkFee,
        gasLimit
      }
    }
  }

  return spendInfo
}

// Prepare spend info helper
const prepareSpendInfo = (
  fromChainId: string,
  chainResult: ChainResult,
  newRequest: EdgeSwapRequestPlugin,
  swapInfo: EdgeSwapInfo,
  nativeAmount: string,
  toNativeAmount: string,
  fromAddress: string,
  toAddress: string,
  fromTokenId: string | null,
  fromWallet: EdgeCurrencyWallet,
  toWallet: EdgeCurrencyWallet
): EdgeSpendInfo => {
  const spendInfo: EdgeSpendInfo = {
    tokenId: newRequest.fromTokenId,
    spendTargets: [
      {
        nativeAmount,
        publicAddress: chainResult.publicAddress
      }
    ],
    networkFeeOption: 'high',
    assetAction: { assetActionType: 'swap' },
    savedAction: {
      actionType: 'swap',
      swapInfo,
      isEstimate: true,
      toAsset: {
        pluginId: newRequest.toWallet.currencyInfo.pluginId,
        tokenId: newRequest.toTokenId,
        nativeAmount: toNativeAmount
      },
      fromAsset: {
        pluginId: newRequest.fromWallet.currencyInfo.pluginId,
        tokenId: newRequest.fromTokenId,
        nativeAmount
      },
      payoutAddress:
        fromChainId === 'solana'
          ? toAddress
          : newRequest.toWallet.currencyInfo.currencyCode,
      payoutWalletId:
        fromChainId === 'solana' ? toWallet.id : newRequest.toWallet.id,
      refundAddress:
        fromChainId === 'solana'
          ? fromAddress
          : newRequest.fromWallet.currencyInfo.currencyCode
    }
  }

  if (fromChainId === 'solana') {
    spendInfo.memos = []
    spendInfo.otherParams = { unsignedTx: chainResult.unsignedTx }
  } else {
    spendInfo.memos =
      chainResult.memo != null && chainResult.memo !== ''
        ? [{ type: 'text', value: chainResult.memo }]
        : undefined
    spendInfo.otherParams = { outputSort: 'targets' }
  }

  if (isEvmChain(fromChainId)) {
    return addGasLimitIfNeeded(spendInfo, fromTokenId, fromWallet)
  }

  return spendInfo
}

// Get approval for EVM chains
const getApproval = async (
  fromTokenId: string | null,
  fromCurrencyCode: string,
  fromWallet: EdgeCurrencyWallet,
  publicAddress: string,
  nativeAmount: string,
  log: EdgeLog
): Promise<EdgeTransaction | undefined> => {
  if (
    fromTokenId == null ||
    fromCurrencyCode === fromWallet.currencyInfo.currencyCode ||
    publicAddress == null
  ) {
    return undefined
  }

  const sourceTokenContractAddress = fromTokenId.startsWith('0x')
    ? fromTokenId
    : `0x${fromTokenId}`

  try {
    const approvalTx = await getEvmApprovalData({
      contractAddress: publicAddress,
      assetAddress: sourceTokenContractAddress,
      nativeAmount
    })

    if (approvalTx != null) {
      const spendInfo: EdgeSpendInfo = {
        tokenId: null,
        memos: [{ type: 'hex', value: approvalTx }],
        spendTargets: [
          {
            nativeAmount: '0',
            publicAddress: sourceTokenContractAddress
          }
        ],
        networkFeeOption: 'high',
        assetAction: { assetActionType: 'tokenApproval' },
        savedAction: {
          actionType: 'tokenApproval',
          tokenApproved: {
            pluginId: fromWallet.currencyInfo.pluginId,
            tokenId: fromTokenId,
            nativeAmount
          },
          tokenContractAddress: sourceTokenContractAddress,
          contractAddress: publicAddress
        }
      }
      return await fromWallet.makeSpend(spendInfo)
    }
  } catch (error) {
    log.warn(`Token approval check failed: ${(error as Error)?.message ?? ''}`)
  }

  return undefined
}

const getResult = async (
  fromChainId: string,
  props: GetResultProps,
  log: EdgeLog
): Promise<ChainResult> => {
  const {
    tx,
    bestRoute,
    fromTokenId,
    fromCurrencyCode,
    fromWallet,
    nativeAmount
  } = props

  const publicAddress =
    tx?.to ?? bestRoute.inboundAddress ?? bestRoute.destinationAddress ?? ''

  if (publicAddress === '') {
    throw new Error(`No valid public address found for ${fromChainId} chain`)
  }
  const memo =
    tx?.data != null ? tx.data.replace(/^0x/, '') : bestRoute.memo ?? ''

  if (EVM_CHAINS[fromChainId] != null) {
    const response: ChainResult = {
      publicAddress,
      memo
    }

    if (
      fromTokenId != null &&
      fromCurrencyCode !== fromWallet.currencyInfo.currencyCode &&
      publicAddress !== ''
    ) {
      response.approvalData = await getApproval(
        fromTokenId,
        fromCurrencyCode,
        fromWallet,
        publicAddress,
        nativeAmount,
        log
      )
    }

    return response
  }

  if (fromChainId === 'solana') {
    if (tx == null || tx.data == null) {
      throw new Error('Solana transaction missing required data')
    }

    return {
      unsignedTx: tx.data,
      memo: bestRoute.memo ?? '',
      publicAddress: bestRoute.inboundAddress ?? ''
    }
  }

  return {
    publicAddress,
    memo
  }
}

export const makeDkitPlugin = (opts: EdgeCorePluginOptions): EdgeSwapPlugin => {
  const {
    log,
    io: { fetch }
  } = opts

  const { apiKey, defaultSlippage } = asInitOptions(opts.initOptions)

  const fetchSwapQuoteInner = async (
    newRequest: EdgeSwapRequestPlugin
  ): Promise<EdgeSwapQuote> => {
    const {
      fromWallet,
      toWallet,
      fromTokenId,
      toTokenId,
      nativeAmount,
      quoteFor
    } = newRequest

    // Get currency codes from wallet info
    const fromCurrencyCode = fromWallet.currencyInfo.currencyCode
    const toCurrencyCode = toWallet.currencyInfo.currencyCode

    // Basic validation
    if (
      fromWallet == null ||
      toWallet == null ||
      fromCurrencyCode == null ||
      toCurrencyCode == null
    ) {
      throw new SwapCurrencyError(swapInfo, newRequest)
    }

    // Chain validation
    if (
      !isChainSupported(fromWallet.currencyInfo.pluginId) ||
      !isChainSupported(toWallet.currencyInfo.pluginId)
    ) {
      throw new SwapCurrencyError(swapInfo, newRequest)
    }

    // Reverse quote is not supported
    if (quoteFor === 'to') {
      throw new SwapCurrencyError(swapInfo, {
        fromWallet,
        toWallet,
        fromTokenId: newRequest.fromTokenId,
        toTokenId: newRequest.toTokenId,
        nativeAmount: newRequest.nativeAmount,
        quoteFor: newRequest.quoteFor
      })
    }

    // Grab addresses
    const fromAddress = await getAddress(fromWallet)
    const toAddress = await getAddress(toWallet)

    const sellAmount = await fromWallet.nativeToDenomination(
      nativeAmount,
      fromCurrencyCode
    )

    // Asset conversion
    const sellAsset = convertToDKitAsset(
      fromWallet.currencyInfo.pluginId,
      fromCurrencyCode,
      fromTokenId
    )
    const buyAsset = convertToDKitAsset(
      toWallet.currencyInfo.pluginId,
      toCurrencyCode,
      toTokenId
    )

    const quoteParams = {
      sellAsset,
      buyAsset,
      sellAmount,
      slippage: defaultSlippage,
      sourceAddress: fromAddress,
      destinationAddress: toAddress,
      includeTx: true
    }

    let dkitQuote: ReturnType<typeof asDkitQuoteResponse>
    try {
      dkitQuote = await dkitApiQuote(quoteParams, fetch, apiKey, log)
    } catch (error) {
      handleDKitError(log, error as Error, 'DKit API Quote Request')
      throw new SwapCurrencyError(swapInfo, newRequest)
    }

    // Select the best route
    const bestRoute = dkitQuote?.routes?.sort((a, b) =>
      gt(a.expectedBuyAmount, b.expectedBuyAmount) ? -1 : 1
    )?.[0]

    if (bestRoute == null) {
      log.warn(`No valid route found for swap from ${sellAsset} to ${buyAsset}`)
      throw new SwapCurrencyError(swapInfo, newRequest)
    }

    const {
      expectedBuyAmount: buyAmount,
      providers,
      tx,
      expiration
    } = bestRoute

    const provider = providers?.[0] ?? 'UNKNOWN'

    // Calculate amounts
    const toNativeAmount = toFixed(
      await toWallet.denominationToNative(buyAmount, toCurrencyCode),
      0,
      0
    )

    const fromChainId = fromWallet?.currencyInfo?.pluginId

    const chainResult = await getResult(
      fromChainId,
      {
        tx,
        bestRoute,
        fromTokenId,
        fromCurrencyCode,
        fromWallet,
        nativeAmount
      },
      log
    )

    const spendInfo = prepareSpendInfo(
      fromChainId,
      chainResult,
      newRequest,
      swapInfo,
      nativeAmount,
      toNativeAmount,
      fromAddress,
      toAddress,
      fromTokenId,
      fromWallet,
      toWallet
    )

    const notes = `Provider: ${provider}\nQuote ID: ${dkitQuote.quoteId}`

    return await makeSwapPluginQuote({
      request: newRequest,
      spendInfo,
      swapInfo,
      fromNativeAmount: nativeAmount,
      minReceiveAmount: toNativeAmount,
      expirationDate: getExpirationMs(expiration),
      preTx: chainResult.approvalData,
      metadataNotes: notes
    })
  }

  const out: EdgeSwapPlugin = {
    swapInfo,
    fetchSwapQuote: async (request: EdgeSwapRequest) => {
      return await fetchSwapQuoteInner(convertRequest(request))
    }
  }

  return out
}
