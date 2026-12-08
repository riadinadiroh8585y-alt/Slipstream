/**
 * Before a wallet-signed transaction goes to Jupiter, check that the wallet only added its
 * signature: the message (accounts, instructions, blockhash) must be byte-for-byte what Jupiter
 * built. Idea from the author's earlier project Autonomous Launchpad (chain/txguard.ts), rewritten
 * dependency-free for the Solana wire format:
 *   shortvec(signature count) ‖ signatures (64 bytes each) ‖ message
 */

function readShortVec(bytes: Uint8Array, offset: number): { value: number; size: number } {
  let value = 0
  let size = 0
  for (;;) {
    const byte = bytes[offset + size]
    if (byte === undefined || size > 2) throw new Error('Malformed transaction.')
    value |= (byte & 0x7f) << (7 * size)
    size++
    if ((byte & 0x80) === 0) return { value, size }
  }
}

/** The message bytes of a serialized transaction (everything after the signatures). */
export function messageOf(tx: Uint8Array): Uint8Array {
  const { value: count, size } = readShortVec(tx, 0)
  const start = size + count * 64
  if (count === 0 || start >= tx.length) throw new Error('Malformed transaction.')
  return tx.subarray(start)
}

const equal = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((v, i) => v === b[i])

/** True when `signedBase64` carries exactly the message of `builtBase64` (only signatures differ). */
export function sameMessage(builtBase64: string, signedBase64: string): boolean {
  try {
    return equal(messageOf(Buffer.from(builtBase64, 'base64')), messageOf(Buffer.from(signedBase64, 'base64')))
  } catch {
    return false
  }
}
