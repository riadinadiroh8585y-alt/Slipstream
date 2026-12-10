/**
 * CoinGecko attribution, per https://brand.coingecko.com/resources/attribution-guide: official
 * wording, a link to the source, placed close to the data it credits (above or below each data
 * set). It credits the data source only and must never suggest a partnership or endorsement.
 */
const UTM = 'utm_source=slipstream&utm_medium=referral'

export const ATTRIBUTION = {
  text: 'Powered by CoinGecko API',
  onchainText: 'On-chain data provided by GeckoTerminal',
  url: `https://www.coingecko.com/en/api/?${UTM}`,
  onchainUrl: `https://www.geckoterminal.com/?${UTM}`,
  /** Plain-text form for images and posts, where links are not possible. */
  plain: 'Data: CoinGecko API · On-chain data: GeckoTerminal',
} as const
