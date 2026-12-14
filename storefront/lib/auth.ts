// Kliendipoolne auth (ainult brauser). LEID 1 (2026-12-14): KÕIK kõned lähevad nüüd
// SAMA-ORIGIN Next.js API-route'idele (/api/account/*), MITTE enam otse NEXT_PUBLIC_MEDUSA_URL
// (= medusa:9000 konteineri-sisehost) peale. Varem: brauser → medusa:9000 → mixed-content +
// lahendamatu host → register/login/konto/tellimused KATKI staging'us. localStorage-JWT mudel
// SÄILIB: token hoitakse endiselt localStorage'is, edastatakse Authorization-päises meie proxy'le,
// mis forwardib server-side'i kaudu Medusa'sse.

export type Customer = {
  id: string
  email: string
  first_name: string | null
  last_name: string | null
  phone: string | null
  has_account: boolean
  addresses: Array<{
    id: string
    first_name: string
    last_name: string
    address_1: string
    address_2: string | null
    city: string
    postal_code: string
    country_code: string
    phone: string | null
    is_default_shipping: boolean
  }>
}

const JSON_HEADERS = { "Content-Type": "application/json" }

export function getToken(): string | null {
  if (typeof window === "undefined") return null
  return localStorage.getItem("xlm_auth_token")
}

export function setToken(token: string) {
  localStorage.setItem("xlm_auth_token", token)
}

export function clearToken() {
  localStorage.removeItem("xlm_auth_token")
}

export async function register(email: string, password: string): Promise<{ token: string }> {
  const res = await fetch(`/api/account/register`, {
    method: "POST",
    headers: JSON_HEADERS,
    body: JSON.stringify({ email, password }),
  })
  if (!res.ok) {
    const data = await res.json().catch(() => ({}))
    throw new Error(data.message || "Registration failed")
  }
  return res.json()
}

export async function createCustomerProfile(
  token: string,
  data: { email: string; first_name: string; last_name: string }
): Promise<Customer> {
  const res = await fetch(`/api/account/profile`, {
    method: "POST",
    headers: { ...JSON_HEADERS, Authorization: `Bearer ${token}` },
    body: JSON.stringify(data),
  })
  if (!res.ok) {
    const d = await res.json().catch(() => ({}))
    throw new Error(d.message || "Failed to create profile")
  }
  const result = await res.json()
  return result.customer
}

export async function login(email: string, password: string): Promise<{ token: string }> {
  const res = await fetch(`/api/account/login`, {
    method: "POST",
    headers: JSON_HEADERS,
    body: JSON.stringify({ email, password }),
  })
  if (!res.ok) {
    const data = await res.json().catch(() => ({}))
    throw new Error(data.message || "Invalid email or password")
  }
  return res.json()
}

export async function getCustomer(token: string): Promise<Customer | null> {
  const res = await fetch(`/api/account/me`, {
    headers: { Authorization: `Bearer ${token}` },
  })
  if (!res.ok) return null
  const data = await res.json()
  return data.customer || null
}

export async function getOrders(token: string) {
  const res = await fetch(`/api/account/orders`, {
    headers: { Authorization: `Bearer ${token}` },
  })
  if (!res.ok) return []
  const data = await res.json()
  return data.orders || []
}

// Parooli-taastamine (LEID 2). requestPasswordReset tagastab ALATI edukalt (no-leak) —
// server ei paljasta, kas konto on olemas.
export async function requestPasswordReset(email: string, locale: string): Promise<void> {
  await fetch(`/api/account/reset`, {
    method: "POST",
    headers: JSON_HEADERS,
    body: JSON.stringify({ email, locale }),
  }).catch(() => {})
}

export async function confirmPasswordReset(token: string, password: string): Promise<void> {
  const res = await fetch(`/api/account/reset/confirm`, {
    method: "POST",
    headers: JSON_HEADERS,
    body: JSON.stringify({ token, password }),
  })
  if (!res.ok) {
    const d = await res.json().catch(() => ({}))
    throw new Error(d.message || "Reset link is invalid or expired")
  }
}
