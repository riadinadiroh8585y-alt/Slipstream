import { isSolanaAddress } from '@slipstream/core'

/**
 * Takes the address out of what people paste: a mint, or a link that carries one (pump.fun,
 * Solscan, GeckoTerminal, DexScreener, Birdeye…). GeckoTerminal and DexScreener links carry the
 * pool address, and DexScreener writes it in lower case; the server's /resolve maps both to the
 * token. Returns null when the text holds nothing address-like.
 */
export function parseMintInput(input: string): string | null {
  const text = input.trim()
  if (isSolanaAddress(text)) return text
  for (const match of text.matchAll(/[1-9A-HJ-NP-Za-km-z]{32,44}/g)) {
    if (isSolanaAddress(match[0]) && /[A-Z]/.test(match[0])) return match[0]
  }
  // A lower-cased address (DexScreener): base58 is case-sensitive, so the server looks it up.
  const lower = text.match(/(?:^|[^0-9A-Za-z])([0-9a-z]{32,44})(?=$|[^0-9A-Za-z])/)
  return lower ? lower[1]! : null
}
