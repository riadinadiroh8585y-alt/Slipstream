const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'

/**
 * True for a base58 string that decodes to exactly 32 bytes, as every Solana address does.
 * Adapted from the author's earlier project Autonomous Launchpad (check/target.ts).
 */
export function isSolanaAddress(input: string): boolean {
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(input)) return false
  let value = 0n
  for (const digit of input) value = value * 58n + BigInt(ALPHABET.indexOf(digit))
  const leadingZeros = /^1*/.exec(input)?.[0].length ?? 0
  const bytes = value === 0n ? 0 : Math.ceil(value.toString(16).length / 2)
  return leadingZeros + bytes === 32
}

export const shortAddress = (address: string) =>
  address.length > 10 ? `${address.slice(0, 4)}…${address.slice(-4)}` : address

export const solscan = {
  account: (address: string) => `https://solscan.io/account/${address}`,
  token: (mint: string) => `https://solscan.io/token/${mint}`,
  tx: (signature: string) => `https://solscan.io/tx/${signature}`,
}

export const geckoterminal = {
  pool: (pool: string) => `https://www.geckoterminal.com/solana/pools/${pool}`,
}

/** pump.fun program; each token's bonding curve is a PDA of ["bonding-curve", mint]. */
export const PUMP_FUN_PROGRAM = '6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P'

/**
 * Address of a pump.fun token's bonding curve, which is the token's first pool (its launch).
 * GeckoTerminal indexes it as a `pump-fun` pool, so its creation time is the launch time even
 * after the token has graduated to PumpSwap.
 */
export async function pumpFunBondingCurve(mint: string): Promise<string> {
  const { address, getAddressEncoder, getProgramDerivedAddress } = await import('@solana/kit')
  const [pda] = await getProgramDerivedAddress({
    programAddress: address(PUMP_FUN_PROGRAM),
    seeds: ['bonding-curve', getAddressEncoder().encode(address(mint))],
  })
  return pda
}
