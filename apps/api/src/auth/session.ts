import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { and, eq, gt, lt, sql } from 'drizzle-orm'
import { ed25519 } from '@noble/curves/ed25519'
import bs58 from 'bs58'
import type { Context, MiddlewareHandler } from 'hono'
import { getConnInfo } from '@hono/node-server/conninfo'
import { getCookie, setCookie } from 'hono/cookie'
import type { SessionDto } from '@eq/shared'
import type { Database } from '../db/index.ts'
import type { Env } from '../env.ts'
import { AppError, badRequest, forbidden, tooMany } from '../errors.ts'

/**
 * Sessions, CSRF and Sign-In With Solana. Adapted from the author's earlier project Autonomous
 * Launchpad (apps/api/src/auth/session.ts). Anyone gets an anonymous session; signing a challenge
 * with a Solana wallet binds it to that wallet (needed for paper accounts and plans). The cookie
 * holds a random id and the database holds only its hash.
 */

export interface SessionInfo {
  id: string
  actorId: string
  wallet: string | null
}

export type AppEnv = { Variables: { session: SessionInfo | null; ip: string } }
type Ctx = Context<AppEnv>

const COOKIE = 'eq_session'
const READ_ONLY_POSTS = ['/simulate']
const SESSION_TTL_MS = 30 * 24 * 60 * 60_000
const WALLET_SESSION_TTL_MS = 12 * 60 * 60_000
const CHALLENGE_TTL_MS = 5 * 60_000

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex')
const token = () => randomBytes(32).toString('hex')
export const csrfFor = (sessionId: string) => sha256(`csrf:${sessionId}`)

const sameText = (a: string, b: string) => {
  const left = Buffer.from(a)
  const right = Buffer.from(b)
  return left.length === right.length && timingSafeEqual(left, right)
}

export class Auth {
  constructor(
    private readonly database: Database,
    private readonly cfg: Env,
  ) {}

  private get db() {
    return this.database.db
  }
  private get t() {
    return this.database.t
  }

  dto(session: SessionInfo): SessionDto {
    return { wallet: session.wallet, csrf: csrfFor(session.id) }
  }

  private writeCookie(c: Ctx, id: string, ttlMs: number): void {
    setCookie(c, COOKIE, id, {
      httpOnly: true,
      sameSite: 'Lax',
      secure: this.cfg.COOKIE_SECURE,
      path: '/',
      maxAge: Math.floor(ttlMs / 1000),
    })
  }

  private async insert(
    actorId: string,
    wallet: string | null,
    ttlMs: number,
  ): Promise<SessionInfo> {
    const id = token()
    const now = Date.now()
    await this.db.insert(this.t.sessions).values({
      idHash: sha256(id),
      actorId,
      wallet,
      createdAt: now,
      expiresAt: now + ttlMs,
    })
    return { id, actorId, wallet }
  }

  /** Reads the session cookie and the client address for every request. */
  load(): MiddlewareHandler<AppEnv> {
    return async (c, next) => {
      c.set('ip', this.clientIp(c))
      c.set('session', null)
      const id = getCookie(c, COOKIE)
      if (id && /^[a-f0-9]{64}$/.test(id)) {
        const s = this.t.sessions
        const [row] = await this.db
          .select()
          .from(s)
          .where(and(eq(s.idHash, sha256(id)), gt(s.expiresAt, Date.now())))
          .limit(1)
        if (row) c.set('session', { id, actorId: row.actorId, wallet: row.wallet })
      }
      await next()
    }
  }

  private clientIp(c: Ctx): string {
    if (this.cfg.TRUST_PROXY) {
      const forwarded = c.req.header('x-forwarded-for')?.split(',')[0]?.trim()
      if (forwarded) return forwarded
    }
    try {
      return getConnInfo(c).remote.address ?? 'unknown'
    } catch {
      return 'unknown'
    }
  }

  /**
   * Every request that changes something must come from an allowed origin, carry a session and
   * echo that session's CSRF token.
   */
  protect(): MiddlewareHandler<AppEnv> {
    return async (c, next) => {
      if (['GET', 'HEAD', 'OPTIONS'].includes(c.req.method)) return next()
      // Read-only computations sent as POST (a JSON body) change nothing: no session or token needed.
      if (READ_ONLY_POSTS.some((suffix) => c.req.path.endsWith(suffix))) return next()
      const origin = c.req.header('origin')
      if (!origin || !this.cfg.allowedOrigins.includes(origin))
        throw forbidden('This origin is not allowed.', 'origin_not_allowed')
      const session = c.get('session')
      if (!session) throw new AppError(401, 'no_session', 'Start a session first.')
      const sent = c.req.header('x-csrf-token') ?? ''
      if (!sameText(sent, csrfFor(session.id)))
        throw forbidden('The request token is missing or stale. Reload the page.', 'csrf')
      return next()
    }
  }

  /** The current session, creating an anonymous one on first contact. */
  async ensure(c: Ctx): Promise<SessionInfo> {
    const existing = c.get('session')
    if (existing) return existing
    const session = await this.insert(token().slice(0, 32), null, SESSION_TTL_MS)
    this.writeCookie(c, session.id, SESSION_TTL_MS)
    c.set('session', session)
    return session
  }

  session(c: Ctx): SessionInfo {
    const session = c.get('session')
    if (!session) throw new AppError(401, 'no_session', 'Start a session first.')
    return session
  }

  wallet(c: Ctx): { session: SessionInfo; wallet: string } {
    const session = this.session(c)
    if (!session.wallet) throw new AppError(401, 'wallet_required', 'Connect a wallet to continue.')
    return { session, wallet: session.wallet }
  }

  /** Fixed-window limit per client address and per session, stored in the database. */
  async limit(c: Ctx, name: string, max: number, windowMs: number): Promise<void> {
    const r = this.t.rateLimits
    const windowStart = Math.floor(Date.now() / windowMs) * windowMs
    const keys = [`${name}:ip:${c.get('ip')}`]
    const session = c.get('session')
    if (session) keys.push(`${name}:actor:${session.actorId}`)
    for (const key of keys) {
      const [row] = await this.db
        .insert(r)
        .values({ key, windowStart, count: 1 })
        .onConflictDoUpdate({
          target: [r.key, r.windowStart],
          set: { count: sql`${r.count} + 1` },
        })
        .returning({ count: r.count })
      if (Number(row?.count ?? 0) > max) throw tooMany()
    }
  }

  async challenge(address: string): Promise<{ challenge_id: string; message: string }> {
    let key: Uint8Array
    try {
      key = bs58.decode(address)
    } catch {
      throw badRequest('That is not a Solana address.')
    }
    if (key.length !== 32) throw badRequest('That is not a Solana address.')
    const id = token().slice(0, 32)
    const now = Date.now()
    const origin = new URL(this.cfg.PUBLIC_URL)
    // Plain text the wallet shows to the user; the nonce makes every challenge single-use.
    const message = [
      `${origin.host} wants you to sign in with your Solana account:`,
      address,
      '',
      'Sign in to ExitQueue. This does not send a transaction and costs nothing.',
      '',
      `URI: ${origin.origin}`,
      `Nonce: ${token().slice(0, 24)}`,
      `Issued At: ${new Date(now).toISOString()}`,
      `Expiration Time: ${new Date(now + CHALLENGE_TTL_MS).toISOString()}`,
    ].join('\n')
    await this.db.insert(this.t.authChallenges).values({
      id,
      wallet: address,
      message,
      expiresAt: now + CHALLENGE_TTL_MS,
      usedAt: null,
    })
    return { challenge_id: id, message }
  }

  /** Verifies the signed challenge and replaces the session with one bound to the wallet. */
  async login(c: Ctx, challengeId: string, signatureBase64: string): Promise<SessionInfo> {
    const current = this.session(c)
    const a = this.t.authChallenges
    // Claiming the challenge and checking it is one statement: it can be used exactly once.
    const [claimed] = await this.db
      .update(a)
      .set({ usedAt: Date.now() })
      .where(and(eq(a.id, challengeId), sql`${a.usedAt} is null`, gt(a.expiresAt, Date.now())))
      .returning()
    const refused = new AppError(
      401,
      'login_failed',
      'The sign-in could not be verified. Try again.',
    )
    if (!claimed) throw refused
    let valid = false
    try {
      const signature = Buffer.from(signatureBase64, 'base64')
      valid =
        signature.length === 64 &&
        ed25519.verify(signature, Buffer.from(claimed.message, 'utf8'), bs58.decode(claimed.wallet))
    } catch {
      valid = false
    }
    if (!valid) throw refused
    // A new id on privilege change: the anonymous id never becomes a wallet session.
    const s = this.t.sessions
    await this.db.delete(s).where(eq(s.idHash, sha256(current.id)))
    const session = await this.insert(current.actorId, claimed.wallet, WALLET_SESSION_TTL_MS)
    this.writeCookie(c, session.id, WALLET_SESSION_TTL_MS)
    c.set('session', session)
    return session
  }

  /** Drops the wallet but keeps the anonymous identity. */
  async logout(c: Ctx): Promise<SessionInfo> {
    const current = this.session(c)
    const s = this.t.sessions
    await this.db.delete(s).where(eq(s.idHash, sha256(current.id)))
    const session = await this.insert(current.actorId, null, SESSION_TTL_MS)
    this.writeCookie(c, session.id, SESSION_TTL_MS)
    c.set('session', session)
    return session
  }

  /** Housekeeping on a timer: expired sessions, challenges and rate-limit windows. */
  async sweep(): Promise<void> {
    const now = Date.now()
    await this.db.delete(this.t.sessions).where(lt(this.t.sessions.expiresAt, now))
    await this.db
      .delete(this.t.authChallenges)
      .where(lt(this.t.authChallenges.expiresAt, now - 60 * 60_000))
    await this.db
      .delete(this.t.rateLimits)
      .where(lt(this.t.rateLimits.windowStart, now - 24 * 60 * 60_000))
  }
}
