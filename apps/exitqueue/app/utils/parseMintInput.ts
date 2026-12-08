import { isSolanaAddress } from '@eq/core'

/**
 * Accepts a mint address or a link that contains one (GeckoTerminal, DexScreener, pump.fun,
 * Solscan, Birdeye…). Returns the first base58 run that is a valid Solana address.
 */
export function parseMintInput(input: string): string | null {
  const text = input.trim()
  if (isSolanaAddress(text)) return text
  for (const match of text.matchAll(/[1-9A-HJ-NP-Za-km-z]{32,44}/g)) {
    if (isSolanaAddress(match[0])) return match[0]
  }
  return null
}
