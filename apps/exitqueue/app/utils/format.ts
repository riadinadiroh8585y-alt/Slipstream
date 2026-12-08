/** Number formatting used across the app. Everything is USD and English locale. */

const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 })

export function usd(value: number | null | undefined, opts: { compact?: boolean } = {}): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—'
  const abs = Math.abs(value)
  if (opts.compact && abs >= 10_000) return `${value < 0 ? '−' : ''}$${compact.format(abs)}`
  const digits = abs >= 100 ? 0 : 2
  return `${value < 0 ? '−' : ''}$${abs.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`
}

/** Token prices span many orders of magnitude: keep 4 significant digits. */
export function price(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value) || value <= 0) return '—'
  if (value >= 1) return `$${value.toLocaleString('en-US', { maximumFractionDigits: 4 })}`
  const zeros = Math.max(0, -Math.floor(Math.log10(value)) - 1)
  if (zeros >= 5) {
    const digits = (value * 10 ** (zeros + 4)).toFixed(0)
    return `$0.0{${zeros}}${digits}`
  }
  return `$${value.toPrecision(4)}`
}

export function pct(value: number | null | undefined, opts: { signed?: boolean; digits?: number } = {}): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—'
  const d = opts.digits ?? (Math.abs(value) >= 100 ? 0 : 1)
  const body = Math.abs(value).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d })
  const sign = value < 0 ? '−' : opts.signed && value > 0 ? '+' : ''
  return `${sign}${body}%`
}

/** A loss shown as a negative percentage, e.g. 23.4 → "−23.4%". */
export const loss = (value: number | null | undefined) => (value === null || value === undefined ? '—' : pct(-Math.abs(value)))

export function num(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—'
  return Math.abs(value) >= 10_000 ? compact.format(value) : value.toLocaleString('en-US', { maximumFractionDigits: 2 })
}

export function age(hours: number | null | undefined): string {
  if (hours === null || hours === undefined) return '—'
  if (hours < 1) return `${Math.round(hours * 60)} min`
  if (hours < 48) return `${Math.round(hours)} h`
  return `${Math.round(hours / 24)} d`
}

export function ago(iso: string | null | undefined): string {
  if (!iso) return '—'
  const s = (Date.now() - new Date(iso).getTime()) / 1000
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.round(s / 60)} min ago`
  if (s < 86_400) return `${Math.round(s / 3600)} h ago`
  return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}

export const short = (address: string) => (address.length > 12 ? `${address.slice(0, 4)}…${address.slice(-4)}` : address)

export const solscan = (kind: 'account' | 'tx' | 'token', id: string) => `https://solscan.io/${kind}/${id}`

/** Exit Score band: ≥ 70 easy exit, 40–69 caution, < 40 hard exit. */
export function scoreBand(score: number | null | undefined): { label: string; tone: 'good' | 'warning' | 'critical' | 'none' } {
  if (score === null || score === undefined) return { label: 'Not scored', tone: 'none' }
  if (score >= 70) return { label: 'Easy exit', tone: 'good' }
  if (score >= 40) return { label: 'Caution', tone: 'warning' }
  return { label: 'Hard exit', tone: 'critical' }
}

/** Text colour for a signed change: green up, red down, muted for flat or unknown (shown as 0.0%). */
export const signClass = (value: number | null | undefined): string =>
  value === null || value === undefined || Math.abs(value) < 0.05 ? 'text-muted' : value > 0 ? 'text-good-ink' : 'text-critical-ink'
