import { describe, expect, it } from 'vitest'
import { parseMintInput } from '../app/utils/parseMintInput.ts'

const MINT = 'h649hRTwuLGWh68BzEq8EZqburVdLoiX8ckRcV3pump'
const POOL = 'Fe7bpDYCs74GqiCUF14HwgUMToPKV1d9mDYVX5BTohFr'

describe('search input', () => {
  it('takes the address out of the links people paste', () => {
    expect(parseMintInput(`  ${MINT}  `)).toBe(MINT)
    expect(parseMintInput(`https://pump.fun/coin/${MINT}`)).toBe(MINT)
    expect(parseMintInput(`https://solscan.io/token/${MINT}?cluster=mainnet`)).toBe(MINT)
    // these two carry the pool address; the server maps it to the token (/resolve)
    expect(parseMintInput(`https://www.geckoterminal.com/solana/pools/${POOL}`)).toBe(POOL)
    // DexScreener lower-cases Solana addresses: passed on as-is for the server's case-insensitive search
    expect(parseMintInput(`https://dexscreener.com/solana/${POOL.toLowerCase()}`)).toBe(POOL.toLowerCase())
    expect(parseMintInput(`https://dexscreener.com/solana/${POOL}`)).toBe(POOL)
  })

  it('rejects text without an address', () => {
    expect(parseMintInput('hello')).toBe(null)
    expect(parseMintInput('https://dexscreener.com/solana')).toBe(null)
  })
})
