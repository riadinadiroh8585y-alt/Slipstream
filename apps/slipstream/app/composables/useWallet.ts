import { reactive, readonly, shallowRef } from 'vue'
import { getWallets } from '@wallet-standard/app'
import type { Wallet, WalletAccount } from '@wallet-standard/base'
import type { StandardConnectFeature, StandardEventsFeature } from '@wallet-standard/features'
import type { ChallengeDto, SessionDto } from '@slipstream/shared'
import { api } from '~/utils/client.ts'
import { base58Encode, fromBase64, toBase64 } from '~/utils/encoding.ts'
import { useSession } from './useSession.ts'

/**
 * Wallet Standard only: wallets the browser already has. Nothing here creates or stores keys.
 * The wallet signs exactly two things: the login challenge text and live swap transactions.
 */

export type WalletErrorCode =
  | 'unavailable'
  | 'no_account'
  | 'changed'
  | 'bad_signature'
  | 'identity_mismatch'
  | 'cannot_sign'
  | 'reconnect'

export class WalletError extends Error {
  readonly code: WalletErrorCode
  constructor(code: WalletErrorCode) {
    super(code)
    this.name = 'WalletError'
    this.code = code
  }
}

export type LoginStep = 'preparing' | 'approve' | 'completing'

type SignMessageFeature = {
  signMessage: (
    ...inputs: { account: WalletAccount; message: Uint8Array }[]
  ) => Promise<{ signature: Uint8Array; signedMessage: Uint8Array }[]>
}
type SignTransactionFeature = {
  signTransaction: (
    ...inputs: { account: WalletAccount; transaction: Uint8Array; chain?: string }[]
  ) => Promise<{ signedTransaction: Uint8Array }[]>
}

const REQUIRED_FEATURES = ['standard:connect', 'standard:events', 'solana:signMessage'] as const
const STORAGE_KEY = 'slip.wallet'

const wallets = shallowRef<readonly Wallet[]>([])
const picker = reactive({ open: false })

let discovering = false
let pickerResolve: ((connected: boolean) => void) | null = null
let activeWallet: Wallet | undefined
let activeAccount: WalletAccount | undefined
let releaseMonitor: (() => void) | undefined
/** Bumped whenever the active wallet is dropped; in-flight signing checks it before trusting a result. */
let epoch = 0
let lifetime = new AbortController()

function listWallets(): readonly Wallet[] {
  return getWallets()
    .get()
    .filter((wallet) => REQUIRED_FEATURES.every((feature) => feature in wallet.features))
}

function startDiscovery(): void {
  if (discovering || typeof window === 'undefined') return
  discovering = true
  const registry = getWallets()
  const refresh = (): void => {
    wallets.value = listWallets()
  }
  registry.on('register', refresh)
  registry.on('unregister', refresh)
  refresh()
}

const ownsAddress = (account: WalletAccount): boolean =>
  base58Encode(new Uint8Array(account.publicKey)) === account.address

const usable = (account: WalletAccount): boolean =>
  account.chains.some((chain) => chain.startsWith('solana:')) &&
  account.features.includes('solana:signMessage') &&
  ownsAddress(account)

function remember(provider: string, address: string): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ provider, address }))
  } catch {
    // Storage is optional; without it the user reconnects after a reload.
  }
}

function recall(): { provider: string; address: string } | null {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null')
    if (
      saved &&
      typeof saved === 'object' &&
      typeof (saved as { provider?: unknown }).provider === 'string' &&
      typeof (saved as { address?: unknown }).address === 'string'
    ) {
      return saved as { provider: string; address: string }
    }
  } catch {
    // Unreadable or blocked storage is the same as nothing saved.
  }
  return null
}

function forget(): void {
  try {
    localStorage.removeItem(STORAGE_KEY)
  } catch {
    // Nothing to clean up.
  }
}

function release(): void {
  epoch++
  lifetime.abort()
  lifetime = new AbortController()
  releaseMonitor?.()
  releaseMonitor = undefined
  activeWallet = undefined
  activeAccount = undefined
}

/** Rejects as soon as the active wallet changes, so a late signature is never used. */
function guarded<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const cancel = (): void => reject(new WalletError('changed'))
    signal.addEventListener('abort', cancel, { once: true })
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', cancel))
    if (signal.aborted) cancel()
  })
}

function monitor(wallet: Wallet, account: WalletAccount): void {
  release()
  activeWallet = wallet
  activeAccount = account
  const invalidate = (): void => {
    if (activeWallet !== wallet) return
    release()
    // The account the session was opened with is gone from the wallet: end the session too.
    void logout().catch(() => {})
  }
  const offChange = (wallet.features as unknown as StandardEventsFeature)['standard:events'].on(
    'change',
    () => {
      const present = wallet.accounts.some(
        (candidate) => candidate.address === account.address && ownsAddress(candidate),
      )
      if (!present) invalidate()
    },
  )
  const offUnregister = getWallets().on('unregister', (...gone) => {
    if (gone.includes(wallet)) invalidate()
  })
  releaseMonitor = () => {
    offChange()
    offUnregister()
  }
}

/** Asks the wallet for its accounts. Opens the wallet's own approval prompt when needed. */
async function connect(wallet: Wallet): Promise<readonly WalletAccount[]> {
  if (!listWallets().includes(wallet)) throw new WalletError('unavailable')
  const result = await (wallet.features as unknown as StandardConnectFeature)[
    'standard:connect'
  ].connect()
  const accounts = result.accounts.filter(usable)
  if (!accounts.length) throw new WalletError('no_account')
  return accounts
}

/** challenge -> signMessage -> login. The session cookie then carries the wallet. */
async function login(
  wallet: Wallet,
  account: WalletAccount,
  onStep: (step: LoginStep) => void = () => {},
): Promise<void> {
  const session = useSession()
  monitor(wallet, account)
  const expected = epoch
  const signal = lifetime.signal
  const check = (): void => {
    if (expected !== epoch) throw new WalletError('changed')
  }

  onStep('preparing')
  const challenge = await api<ChallengeDto>('/auth/challenge', {
    method: 'POST',
    body: { address: account.address },
    timeoutMs: 15_000,
  })
  check()

  onStep('approve')
  const message = new TextEncoder().encode(challenge.message)
  const feature = wallet.features['solana:signMessage'] as SignMessageFeature
  const signature = await guarded(
    feature.signMessage({ account, message }).then(([result]) => {
      if (
        !result ||
        result.signature.length !== 64 ||
        result.signedMessage.length !== message.length ||
        result.signedMessage.some((byte, index) => byte !== message[index])
      ) {
        throw new WalletError('bad_signature')
      }
      return result.signature
    }),
    signal,
  )
  check()

  onStep('completing')
  const dto = await api<SessionDto>('/auth/login', {
    method: 'POST',
    body: { challenge_id: challenge.challenge_id, signature: toBase64(signature) },
    timeoutMs: 15_000,
  })
  check()
  if (dto.wallet !== account.address) {
    release()
    throw new WalletError('identity_mismatch')
  }
  session.apply(dto)
  remember(wallet.name, account.address)
}

async function logout(): Promise<void> {
  const session = useSession()
  release()
  forget()
  try {
    session.apply(await api<SessionDto>('/auth/logout', { method: 'POST', timeoutMs: 15_000 }))
  } catch {
    // The request may fail when the token is already stale; the server stays the source of truth.
    await session.refresh().catch(() => {})
  }
}

/**
 * After a reload the session cookie still names the wallet but the in-page handle is gone.
 * Re-attach quietly to the same wallet and account; never to a different one.
 */
async function ensureActive(expected: string): Promise<void> {
  if (
    activeWallet &&
    activeAccount?.address === expected &&
    listWallets().includes(activeWallet) &&
    activeWallet.accounts.some((candidate) => candidate.address === expected)
  ) {
    return
  }
  const saved = recall()
  const candidates = listWallets().filter(
    (wallet) => !saved || saved.address !== expected || wallet.name === saved.provider,
  )
  for (const wallet of candidates) {
    let account = wallet.accounts.find((candidate) => candidate.address === expected)
    if (!account) {
      try {
        const result = await (wallet.features as unknown as StandardConnectFeature)[
          'standard:connect'
        ].connect({ silent: true })
        account = result.accounts.find((candidate) => candidate.address === expected)
      } catch {
        account = undefined
      }
    }
    if (account && usable(account)) {
      monitor(wallet, account)
      return
    }
  }
  throw new WalletError('reconnect')
}

const chainOf = (cluster: string): string =>
  `solana:${cluster === 'mainnet-beta' ? 'mainnet' : cluster}`

/** Signs a base64 transaction with the logged-in wallet and returns it as base64. Never sends it. */
async function signTransaction(txBase64: string, cluster: string): Promise<string> {
  const expected = useSession().wallet.value
  if (!expected) throw new WalletError('reconnect')
  await ensureActive(expected)
  const wallet = activeWallet
  const account = activeAccount
  const started = epoch
  const chain = chainOf(cluster)
  if (
    !wallet ||
    !account ||
    account.address !== expected ||
    !account.chains.includes(chain as `${string}:${string}`) ||
    !account.features.includes('solana:signTransaction') ||
    !('solana:signTransaction' in wallet.features)
  ) {
    throw new WalletError('cannot_sign')
  }
  const feature = wallet.features['solana:signTransaction'] as SignTransactionFeature
  const signed = await guarded(
    feature
      .signTransaction({ account, transaction: fromBase64(txBase64), chain })
      .then(([result]) => {
        if (!result) throw new WalletError('bad_signature')
        return result.signedTransaction
      }),
    lifetime.signal,
  )
  if (started !== epoch) throw new WalletError('changed')
  return toBase64(signed)
}

/** Opens the app-wide wallet dialog. Resolves true once a wallet session exists. */
function requestWallet(): Promise<boolean> {
  if (useSession().wallet.value) return Promise.resolve(true)
  startDiscovery()
  pickerResolve?.(false)
  picker.open = true
  return new Promise<boolean>((resolve) => {
    pickerResolve = resolve
  })
}

function closePicker(connected: boolean): void {
  picker.open = false
  pickerResolve?.(connected)
  pickerResolve = null
}

export const shortAddress = (address: string): string =>
  address.length > 12 ? `${address.slice(0, 4)}…${address.slice(-4)}` : address

export function useWallet() {
  startDiscovery()
  return {
    wallets,
    picker: readonly(picker),
    connect,
    login,
    logout,
    signTransaction,
    requestWallet,
    closePicker,
  }
}
