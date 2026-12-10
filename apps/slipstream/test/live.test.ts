import { describe, expect, it } from 'vitest'
import { JupiterClient, toBaseUnits } from '../server/lib/jupiter.ts'
import { messageOf, sameMessage } from '../server/lib/txguard.ts'

/** A fake serialized transaction: shortvec(1) + one 64-byte signature + message bytes. */
function tx(signatureByte: number, message: number[]) {
  return Buffer.from([1, ...new Array(64).fill(signatureByte), ...message]).toString('base64')
}

describe('txguard', () => {
  it('accepts a transaction that only gained a signature', () => {
    expect(sameMessage(tx(0, [1, 2, 3]), tx(7, [1, 2, 3]))).toBe(true)
  })

  it('rejects a changed message or garbage', () => {
    expect(sameMessage(tx(0, [1, 2, 3]), tx(7, [1, 2, 4]))).toBe(false)
    expect(sameMessage(tx(0, [1, 2, 3]), 'AAAA')).toBe(false)
  })

  it('reads the message after the signatures', () => {
    expect([...messageOf(Buffer.from(tx(9, [5, 6]), 'base64'))]).toEqual([5, 6])
  })
})

describe('Jupiter Swap v2 client', () => {
  it('builds the order request and parses the response; the key stays in a header', async () => {
    const seen: { url: string; headers: Record<string, string> }[] = []
    const fetchImpl = (async (url: string, init: RequestInit) => {
      seen.push({ url, headers: init.headers as Record<string, string> })
      return new Response(JSON.stringify({ requestId: 'req1', inAmount: '1000000', outAmount: '4990000000', transaction: 'AQID', router: 'iris' }), { status: 200 })
    }) as unknown as typeof fetch
    const jup = new JupiterClient({ apiKey: 'k', fetchImpl })
    const order = await jup.order({ inputMint: 'A', outputMint: 'B', amount: '1000000', taker: 'W' })
    expect(order).toMatchObject({ requestId: 'req1', outAmount: '4990000000', transaction: 'AQID', router: 'iris' })
    expect(seen[0]!.url).toBe('https://api.jup.ag/swap/v2/order?inputMint=A&outputMint=B&amount=1000000&taker=W')
    expect(seen[0]!.headers['x-api-key']).toBe('k')
  })

  it('a swap with a taker but no transaction is an error', async () => {
    const fetchImpl = (async () => new Response(JSON.stringify({ outAmount: '1', transaction: '', errorMessage: 'Insufficient funds' }), { status: 200 })) as unknown as typeof fetch
    await expect(new JupiterClient({ fetchImpl }).order({ inputMint: 'A', outputMint: 'B', amount: '1', taker: 'W' })).rejects.toThrow('Insufficient funds')
  })

  it('execute posts the signed transaction with its requestId', async () => {
    let sent: unknown
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      sent = JSON.parse(String(init.body))
      return new Response(JSON.stringify({ status: 'Success', signature: 'sig', totalOutputAmount: '42' }), { status: 200 })
    }) as unknown as typeof fetch
    const res = await new JupiterClient({ fetchImpl }).execute('signed', 'req1')
    expect(sent).toEqual({ signedTransaction: 'signed', requestId: 'req1' })
    expect(res).toMatchObject({ status: 'Success', signature: 'sig', totalOutputAmount: '42' })
  })

  it('converts amounts to base units without float drift', () => {
    expect(toBaseUnits(25, 6)).toBe('25000000')
    expect(toBaseUnits(0.1234567891, 9)).toBe('123456789')
    expect(toBaseUnits(1, 12)).toBe('1000000000000')
  })
})
