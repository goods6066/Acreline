// The browser side of the account API: one place for the fetch, the JSON and the
// error message the server chose, so the pages stay about layout.

export type SessionUser = { id: number; email: string }
export type DealKind = 'preview' | 'calculator' | 'live'
export type DealFormat = 'usd' | 'usd2' | 'pct' | 'ratio' | 'int'
export type DealNumber = { label: string; value: number; format: DealFormat }

export type SavedDeal = {
  id: number
  key: string
  kind: DealKind
  title: string
  subtitle: string
  numbers: DealNumber[]
  savedAt: string
}

export type DealDraft = {
  key: string
  kind: DealKind
  title: string
  subtitle?: string
  numbers: DealNumber[]
}

// One real record from the county layer. Every field can be null except the
// ones the page needs to name the record at all. A null amount is not zero: it
// means the county record does not carry one, and the card shows nothing.
export type LiveDeal = {
  id: number
  key: string
  title: string
  cityLine: string
  city: string
  state: string
  zip: string | null
  parcel: string
  saleDate: string
  deedType: string | null
  propertyType: string | null
  saleAmount: number | null
  pricePerSqft: number | null
  certifiedTaxTotal: number | null
  beds: number | null
  baths: number | null
  livingArea: number | null
  numbers: DealNumber[]
  sourceUrl: string
  readOn: string
}

export type LiveFeed = {
  source: {
    id: string
    name: string
    publisher: string
    pageUrl: string
    update: string
    disclaimer: string
  }
  deals: LiveDeal[]
  total: number
  latestSaleDate: string | null
  lastRun: {
    id: number
    started_at: string
    finished_at: string | null
    pages: number
    fetched: number
    written: number
    error: string | null
  } | null
  error?: string
}

export class ApiError extends Error {
  status: number

  constructor(status: number, message: string) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(path, {
    credentials: 'same-origin',
    ...init,
    headers: { ...(init.body ? { 'Content-Type': 'application/json' } : {}), ...(init.headers ?? {}) },
  })
  const body = (await response.json().catch(() => ({}))) as { error?: string }
  if (!response.ok) throw new ApiError(response.status, body.error ?? 'Something went wrong.')
  return body as T
}

export const getSession = () => request<{ user: SessionUser | null }>('/api/auth/me').then((body) => body.user)

export const signIn = (email: string, password: string) =>
  request<{ user: SessionUser }>('/api/auth/signin', { method: 'POST', body: JSON.stringify({ email, password }) })

export const signUp = (email: string, password: string) =>
  request<{ user: SessionUser }>('/api/auth/signup', { method: 'POST', body: JSON.stringify({ email, password }) })

export const signOut = () => request<{ ok: true }>('/api/auth/signout', { method: 'POST' })

export const deleteAccount = () => request<{ ok: true }>('/api/auth/user', { method: 'DELETE' })

export const listSavedDeals = () => request<{ deals: SavedDeal[] }>('/api/deals').then((body) => body.deals)

export const saveDeal = (deal: DealDraft) =>
  request<{ deal: SavedDeal }>('/api/deals', { method: 'POST', body: JSON.stringify(deal) }).then((body) => body.deal)

export const unsaveDeal = (id: number) => request<{ ok: true }>(`/api/deals/${id}`, { method: 'DELETE' })

export const listLiveDeals = () => request<LiveFeed>('/api/live-deals')

export const getLiveDeal = (id: number) =>
  request<{ deal: LiveDeal }>(`/api/live-deals/${id}`).then((body) => body.deal)
