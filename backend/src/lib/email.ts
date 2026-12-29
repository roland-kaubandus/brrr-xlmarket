import nodemailer from "nodemailer"
import { buildListUnsubscribeHeaders, evaluateEmailGate } from "../modules/newsletter/logic.js"
import { notifyTelegram } from "./telegram.js"
import { computeInvoiceTotals } from "./invoice-totals.js"
import { resolveLocale, resolveBuyer, resolveInvoiceNumber, itemTitle, LABELS } from "./invoice-view.js"
import { buildReturnUrl } from "./return-link.js"
import type { InvoiceLocale } from "./invoice-view.js"
import { decimalMark } from "./locale-profile.js"

const SMTP_HOST = process.env.SMTP_HOST || "127.0.0.1"
const SMTP_PORT = parseInt(process.env.SMTP_PORT || "25", 10)
const SMTP_USER = process.env.SMTP_USER || ""
const SMTP_PASSWORD = process.env.SMTP_PASSWORD || ""

const transporter = nodemailer.createTransport({
  host: SMTP_HOST,
  port: SMTP_PORT,
  secure: false,
  // Internal relay (mail.xlrent.eu) presents a self-signed/mismatched cert on the
  // Docker network path — accept it. Override via SMTP_TLS_REJECT_UNAUTHORIZED=true.
  tls: { rejectUnauthorized: process.env.SMTP_TLS_REJECT_UNAUTHORIZED === "true" },
  ...(SMTP_PASSWORD
    ? {
        auth: {
          user: SMTP_USER || "apikey",
          pass: SMTP_PASSWORD,
        },
      }
    : {}),
})

const EMAIL_FROM = process.env.EMAIL_FROM || "info@xlmarket.ee"
// Saatja kuvatav nimi — env-ist (Tarmo 2026-10-14: "mitte koodis"). Vaikeväärtus = õige bränd-kuju
// (EI "XLMARKET" suurtähtedega). Coolify EMAIL_FROM_NAME kirjutab üle.
const EMAIL_FROM_NAME = process.env.EMAIL_FROM_NAME || "XLmarket.ee"
const EMAIL_REPLY_TO = (process.env.EMAIL_REPLY_TO || "").trim()
const EMAIL_ADMIN = process.env.EMAIL_ADMIN || "tarmo@xlmarket.ee"
const EMAIL_INVOICE = process.env.EMAIL_INVOICE || "tarmo@naissaar.eu"
const STORE_URL = process.env.STORE_URL || "https://xlmarket.ee"

// Staging-ohutus (HARD RULE #7): staging-DB on prod-koopia (päris klientide aadressid).
// EMAIL_ALLOWLIST (komadega eraldatud) → saadame AINULT nendele, kõik muu blokeeritakse + logitakse.
const EMAIL_ALLOWLIST = (process.env.EMAIL_ALLOWLIST || "")
  .split(",")
  .map((s) => s.trim().toLowerCase())
  .filter(Boolean)

// Üks värav kõigile saatmistele (SSoT). Tagastab kas lubada + põhjus (logiks + nähtavus).
// JÄRJEKORD (Tarmo 2026-10-13): JÄME eel-värav ENNE täpset väravat.
// EMAIL_DISABLED blokib KÕIK (ka allowlisti) ja on esimene, sest tema eksimise hind on ODAV
// (kiri jääb saatmata, näed kohe); allowlisti eksimine tähendaks kirja PÄRIS kliendile (staging-DB
// = prod-koopia). Kaks sõltumatut kaitset: jäme (DISABLED) + täpne (allowlist).
// Delegeerib PUHTALE SSoT-otsusele (logic.ts#evaluateEmailGate) — env loetakse siin (call-ajal
// EMAIL_DISABLED, laadimis-ajal EMAIL_ALLOWLIST), otsus on testitav ilma SMTP/env-ita.
function emailGate(to: string): { allow: boolean; reason: string } {
  return evaluateEmailGate({
    to,
    disabled: process.env.EMAIL_DISABLED === "true",
    allowlist: EMAIL_ALLOWLIST,
  })
}

export interface EmailAttachment {
  filename: string
  content: Buffer
  contentType?: string
}

interface SendEmailOptions {
  to: string
  subject: string
  html: string
  bcc?: string | string[]
  attachments?: EmailAttachment[]
  // Turunduskirjad (uudiskiri): üks-kliki loobumise päis (RFC 2369/8058). url = storefront
  // /api/newsletter/unsubscribe?token=...; mailto valikuline fallback. Tehingukirjad jätavad tühjaks.
  listUnsubscribe?: { url: string; mailto?: string }
}

// sendEmail tagastab, kas PÕHISAAJA (`to`) päriselt SMTP-sse anti (`sent`) või värav blokeeris
// (`sent=false`). Kutsujad (nt pooleli-korvi meeldetuletus) tohivad "saadetud"-oleku märkida
// AINULT siis, kui `sent=true` — muidu blokeeritud kiri loetaks ekslikult saadetuks (parandus
// 2026-12-13: markReminderSent EI tohi suureneda blokeeritud saatmisel; kehtib ka prodis, kui
// kill-switch (EMAIL_DISABLED) on cutover-/hädaolukorra ajal sees → korv jääb due'ks, saadab kui
// kill-switch maas). `reason`: send | email-disabled | allowlist-block.
export interface SendEmailResult {
  sent: boolean
  reason: string
}

export async function sendEmail({ to, subject, html, bcc, attachments, listUnsubscribe }: SendEmailOptions): Promise<SendEmailResult> {
  // SSoT-värav: allowlist (staging) → kill-switch → prod. Iga saaja (to JA bcc) läbib värava
  // SÕLTUMATULT (SSoT). BUG-FIX 2026-11-07: `to` blokk EI tohi kaotada bcc-koopiat —
  // nt staging'us ettevõtte-arve läheb kliendile (blokis) + raamatupidamise bcc-koopiale (lubatud);
  // varem `to`-blokk return'is ENNE bcc-töötlust → arve-koopia kadus (D-test ettevõte #31).
  const gate = emailGate(to)
  const toAllowed = gate.allow
  if (!toAllowed) {
    console.log(`[EMAIL] TO-BLOCKED (${gate.reason}) — to=${to} subject="${subject}" (bcc-koopiat kontrollin eraldi)`)
  }
  // BCC-saajad (nt raamatupidamise arve-koopia) läbivad SAMA värava eraldi (SSoT) —
  // mitte-lubatud bcc-aadress jäetakse VÄLJA + logitakse (staging ei leki päris aadressile).
  const bccList: string[] = []
  if (bcc) {
    for (const addr of Array.isArray(bcc) ? bcc : [bcc]) {
      const g = emailGate(addr)
      if (g.allow) bccList.push(addr)
      else console.log(`[EMAIL] BCC-DROP (${g.reason}) — bcc=${addr} subject="${subject}"`)
    }
  }
  // Ükski saaja ei läbinud väravat → mitte midagi ei saadeta (nähtavus logis).
  if (!toAllowed && bccList.length === 0) {
    console.log(`[EMAIL] BLOCKED (kõik saajad väraval blokis) — subject="${subject}"`)
    return { sent: false, reason: gate.reason }
  }
  const att = attachments && attachments.length ? ` +${attachments.length} manus` : ""
  const toField = toAllowed ? to : undefined
  console.log(`[EMAIL] SEND (${gate.reason}) — to=${toField ?? "(blokis, ainult bcc)"}${bccList.length ? ` bcc=${bccList.join(",")}` : ""}${att} subject="${subject}"`)
  const unsubHeaders = listUnsubscribe
    ? buildListUnsubscribeHeaders(listUnsubscribe.url, listUnsubscribe.mailto)
    : {}
  await transporter.sendMail({
    from: `"${EMAIL_FROM_NAME}" <${EMAIL_FROM}>`,
    ...(toField ? { to: toField } : {}),
    ...(bccList.length ? { bcc: bccList } : {}),
    ...(EMAIL_REPLY_TO ? { replyTo: EMAIL_REPLY_TO } : {}),
    subject,
    html,
    ...(Object.keys(unsubHeaders).length ? { headers: unsubHeaders } : {}),
    ...(attachments && attachments.length ? { attachments } : {}),
  })
  // `sent` = kas PÕHISAAJA (`to`) läbis värava. bcc-ainult-saatmine (to blokis) loeb põhisaaja
  // kättesaamatuks → sent=false (nt meeldetuletuse klient ei saanud, ainult raamatupidamise bcc).
  return { sent: toAllowed, reason: gate.reason }
}

function escapeHtml(str: string | undefined | null): string {
  if (!str) return ""
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
}

// Kümnendmärk tuleb locale-profiilist (HR14 Faas 3): ET/ES="," · EN="." — EI hardcode.
// locale vaikimisi "et" (admin-teade = eesti meeskond); kliendi-kirjad annavad resolveLocale(order).
function formatPrice(amount: number, currency = "EUR", locale: string = "et"): string {
  return (amount / 100).toFixed(2).replace(".", decimalMark(locale)) + " " + (currency || "EUR").toUpperCase()
}

// DD.MM.YYYY (Eesti formaat); created_at puudub → tänane (makse kinnitatud = täna).
function fmtDateHtml(iso?: string): string {
  const d = iso ? new Date(iso) : new Date()
  if (isNaN(d.getTime())) return fmtDateHtml()
  const p = (n: number) => String(n).padStart(2, "0")
  return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()}`
}

function emailWrapper(content: string): string {
  return `<!DOCTYPE html>
<html lang="et">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width"></head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; margin: 0; padding: 0; background: #f5f5f5;">
<div style="max-width: 600px; margin: 0 auto; background: #ffffff;">
  <div style="background: #f59e0b; padding: 20px 30px; text-align: center;">
    <span style="font-size: 24px; font-weight: 800; color: white;">XL</span><span style="font-size: 24px; font-weight: 700; color: white;">MARKET</span>
  </div>
  <div style="padding: 30px;">
    ${content}
  </div>
  <div style="padding: 20px 30px; background: #f9fafb; border-top: 1px solid #e5e7eb; text-align: center; font-size: 12px; color: #9ca3af;">
    <p>Roland Kaubandus O&Uuml; | <a href="mailto:info@xlmarket.ee" style="color: #d97706;">info@xlmarket.ee</a></p>
    <p><a href="${STORE_URL}" style="color: #d97706;">xlmarket.ee</a></p>
  </div>
</div>
</body>
</html>`
}

export interface OrderItem {
  title: string
  title_et?: string // ET tootenimi (product.metadata.title_et); arve kuvab tellimuse keeles (vt invoice-view.ts)
  quantity: number
  unit_price: number // BRUTO (tax-inclusive region) — KM sees
  total?: number // rea bruto kokku (Medusa items.*); fallback unit_price*quantity
  currency_code?: string
}

interface InvoiceAddress {
  first_name?: string
  last_name?: string
  company?: string
  address_1?: string
  city?: string
  postal_code?: string
  phone?: string
}

export interface OrderData {
  id: string
  display_id?: number
  created_at?: string
  email: string
  total: number
  subtotal?: number
  shipping_total?: number
  tax_total?: number
  discount_total?: number
  currency_code: string
  items: OrderItem[]
  // Arve-lisad (vt invoice-view.ts). Kõik VALIKULISED — tagasi-ühilduv olemasolevate kutsujatega.
  locale?: "et" | "en" // tellimuse keel (arve lokaliseerimiseks). PRAEGU kassa ei saada → fallback "et".
  invoice_number?: string // eraldi arve-seeria number (#3); puudub → tellimuse nr
  company?: { name?: string; reg?: string; vat?: string } // ettevõtte-ostja (#2)
  metadata?: Record<string, unknown> // locale / company_* / invoice_number fallback-allikas
  payment_collections?: {
    status?: string
  }[]
  shipping_address?: InvoiceAddress
  billing_address?: InvoiceAddress // arve-ostja aadress (eelistatud shipping ees)
}

// KREEDITARVE andmed (Tarmo A3 #4). Peegeldab OrderData-t, AGA väljad = TAGASTATUD kaubad.
// Nested `order` kannab originaaltellimuse (ostja-plokk · keel · originaalarve nr+kuupäev).
export interface CreditNoteItem {
  title: string
  title_et?: string // ET tootenimi (originaalrea product.metadata.title_et)
  quantity: number // TAGASTATUD kogus (osalisel < originaalkogus)
  unit_price: number // BRUTO (originaalrea ühikuhind) — KM sees
  total?: number // rea bruto = unit_price × tagastatud kogus; fallback arvutatakse
  currency_code?: string
}

export interface CreditNoteData {
  id: string // tagastuse (return) id
  credit_note_number?: string // XL-KR-AAAA-NNNNN (allokeeritud); puudub → fallback-viide
  return_display_id?: number // tagastuse nr (fallback-viite jaoks)
  created_at?: string // tagastuse vormistamise aeg (received_at)
  currency_code: string
  items: CreditNoteItem[]
  refund_amount?: number // tegelik tagastatud summa bruto sentides (return.refund_amount)
  vat_rate?: number // originaaltellimuse KM-määr % (fallback 24)
  order: OrderData // originaaltellimus (buyer/locale/invoice_number/invoice_date = created_at)
}

// Kinnituskirja sildid (D2) — tellimuse keeles. Kliendi-kiri; admin-teade jääb eesti keelde.
interface ConfirmLabels {
  thankYou: string
  greeting: (name: string) => string
  order: string
  product: string
  qty: string
  price: string
  shipping: string
  total: string
  shippingAddress: string
  phone: string
  questions: (email: string) => string
  subject: string
  customer: string
  // tarnekinnitus (sendShippingConfirmation)
  shipped: string
  shippedBody: (name: string, orderNum: string) => string
  tracking: string
  // tagastusvorm (TASK 2) — nupp kinnituskirjas (signeeritud tagastuslink)
  returnsButton: string
  // GRUPP D — taganemisõigus ERISTATUD ostja-tüübi järgi (Buyer.isCompany):
  //  - ERAISIK = seadusjärgne 14 p taganemisõigus (VÕS § 56): kättesaamisest, raha 14 p, tüüpvorm manusena.
  //  - ÄRIKLIENT (B2B) = kesktee heast tahtest (EI seadusjärgne): kasutamata originaalpakend, tagasisaatmise kulu ostjal.
  returnsTitlePrivate: string
  returnsBodyPrivate: string // HTML (võib sisaldada <ul>/<li>)
  returnsFormNote: string // "Lisatud taganemisavalduse tüüpvorm (PDF)."
  returnsTitleBusiness: string
  returnsBodyBusiness: string // HTML
}

const CONFIRM_LABELS: Record<InvoiceLocale, ConfirmLabels> = {
  et: {
    thankYou: "Aitäh tellimuse eest",
    greeting: (n) => `Tere, ${n}! Oleme teie tellimuse vastu võtnud.`,
    order: "Tellimus",
    product: "Toode",
    qty: "Kogus",
    price: "Hind",
    shipping: "Tarne",
    total: "Kokku",
    shippingAddress: "Tarneaadress",
    phone: "Tel",
    questions: (e) => `Küsimuste korral kirjutage ${e}`,
    subject: "Aitäh tellimuse eest",
    customer: "Klient",
    shipped: "Teie tellimus on teel",
    shippedBody: (n, o) => `Tere, ${n}! Teie tellimus #${o} on teele pandud.`,
    tracking: "Jälgimisnumber",
    returnsButton: "Alusta tagastust",
    returnsTitlePrivate: "14-päevane taganemisõigus",
    returnsBodyPrivate:
      "Eraisikuna on teil õigus tellimusest taganeda <strong>14 päeva jooksul kauba kättesaamisest</strong>, põhjust avaldamata." +
      "<ul style=\"margin:10px 0 0;padding-left:18px;\">" +
      "<li style=\"margin-bottom:4px;\">Täitke allolev tagastusvorm — valige toode, kogus ja põhjus (soovi korral lisage fotod).</li>" +
      "<li style=\"margin-bottom:4px;\">Saadke kaup tagasi hiljemalt 14 päeva jooksul taganemisteate esitamisest.</li>" +
      "<li style=\"margin-bottom:4px;\">Tagastame kogu makstud summa (sh tarne) <strong>hiljemalt 14 päeva jooksul</strong> taganemisteate saamisest, samale maksevahendile.</li>" +
      "</ul>",
    returnsFormNote: "Lisatud taganemisavalduse tüüpvorm (PDF) — soovi korral võite kasutada ka seda.",
    returnsTitleBusiness: "Tagastus ärikliendile",
    returnsBodyBusiness:
      "Ettevõttele ei kehti tarbija 14-päevane taganemisõigus. Hea tahte korras võtame kauba tagasi järgmistel tingimustel:" +
      "<ul style=\"margin:10px 0 0;padding-left:18px;\">" +
      "<li style=\"margin-bottom:4px;\">Teade <strong>14 päeva jooksul</strong> kauba kättesaamisest.</li>" +
      "<li style=\"margin-bottom:4px;\">Kaup on <strong>kasutamata ja originaalpakendis</strong>, müügikõlblik.</li>" +
      "<li style=\"margin-bottom:4px;\">Tagasisaatmise kulu kannab ostja.</li>" +
      "<li style=\"margin-bottom:4px;\">Kasutatud või paigaldatud kaubale kehtib ainult pretensiooni- ja garantiiõigus.</li>" +
      "</ul>",
  },
  en: {
    thankYou: "Thank you for your order",
    greeting: (n) => `Hello, ${n}! We have received your order.`,
    order: "Order",
    product: "Product",
    qty: "Qty",
    price: "Price",
    shipping: "Shipping",
    total: "Total",
    shippingAddress: "Shipping address",
    phone: "Tel",
    questions: (e) => `Questions? Write to ${e}`,
    subject: "Thank you for your order",
    customer: "Customer",
    shipped: "Your order is on its way",
    shippedBody: (n, o) => `Hello, ${n}! Your order #${o} has been shipped.`,
    tracking: "Tracking number",
    returnsButton: "Start a return",
    returnsTitlePrivate: "14-day right of withdrawal",
    returnsBodyPrivate:
      "As a private customer you have the right to withdraw from the order within <strong>14 days of receiving the goods</strong>, without giving a reason." +
      "<ul style=\"margin:10px 0 0;padding-left:18px;\">" +
      "<li style=\"margin-bottom:4px;\">Fill in the return form below — choose the product, quantity and reason (add photos if you like).</li>" +
      "<li style=\"margin-bottom:4px;\">Send the goods back within 14 days of giving notice of withdrawal.</li>" +
      "<li style=\"margin-bottom:4px;\">We refund the full amount paid (incl. shipping) <strong>within 14 days</strong> of receiving your withdrawal notice, to the same payment method.</li>" +
      "</ul>",
    returnsFormNote: "A model withdrawal form (PDF) is attached — you may use it if you wish.",
    returnsTitleBusiness: "Returns for business customers",
    returnsBodyBusiness:
      "The consumer 14-day right of withdrawal does not apply to companies. As a goodwill gesture we accept returns on the following terms:" +
      "<ul style=\"margin:10px 0 0;padding-left:18px;\">" +
      "<li style=\"margin-bottom:4px;\">Notice <strong>within 14 days</strong> of receiving the goods.</li>" +
      "<li style=\"margin-bottom:4px;\">Goods <strong>unused and in original packaging</strong>, in resalable condition.</li>" +
      "<li style=\"margin-bottom:4px;\">Return shipping cost is borne by the buyer.</li>" +
      "<li style=\"margin-bottom:4px;\">Used or installed goods are covered by warranty / claims rights only.</li>" +
      "</ul>",
  },
}

export async function sendOrderConfirmation(order: OrderData) {
  // D2: kinnituskiri tellimuse keeles (resolveLocale = sama SSoT, mis arve). Kliendi-kiri
  // lokaliseeritud ET/EN; admin-teade (allpool) jääb eesti keelde (sisemine, Tarmole).
  const locale = resolveLocale(order)
  const C = CONFIRM_LABELS[locale]
  const name = order.shipping_address?.first_name || C.customer
  const orderNum = order.display_id || order.id.slice(-8)
  const itemsHtml = renderOrderItems(order, locale)

  // GRUPP D: taganemis-/tagastusplokk ERISTATUD ostja-tüübi järgi (SSoT Buyer.isCompany, sama
  // signaal mis arve-ostjaplokk). Eraisik = seadusjärgne 14 p taganemisõigus + tüüpvorm manusena;
  // äriklient = B2B kesktee heast tahtest (seadusjärgset taganemisõigust EI ole).
  const buyer = resolveBuyer(order, locale)
  const isBusiness = buyer.isCompany
  const returnsTitle = isBusiness ? C.returnsTitleBusiness : C.returnsTitlePrivate
  const returnsBody = isBusiness ? C.returnsBodyBusiness : C.returnsBodyPrivate

  // Taganemisavalduse tüüpvorm (PDF) — AINULT eraisikule (B2B-l pole seadusjärgset taganemisõigust).
  // BEST-EFFORT: kukub → kiri läheb ilma manuseta (link + tekst on niikuinii kirjas), fail-loud Telegram.
  const attachments: EmailAttachment[] = []
  let formNote = ""
  if (!isBusiness) {
    try {
      const { renderWithdrawalFormPdf } = await import("./withdrawal-form-pdf.js")
      const pdf = await renderWithdrawalFormPdf(order, orderNum, { locale })
      attachments.push({ filename: `taganemisavaldus-${orderNum}.pdf`, content: pdf, contentType: "application/pdf" })
      formNote = `<p style="color:#78350f;margin:12px 0 0;font-size:12px;">${C.returnsFormNote}</p>`
    } catch (e) {
      const msg = (e as Error).message
      console.error(`[EMAIL] taganemisavalduse tüüpvorm jäeti välja (order=${orderNum}): ${msg}`)
      await notifyTelegram(`📄❌ Taganemisavalduse tüüpvorm KUKKUS tellimusel #${orderNum}: ${msg}`).catch(() => {})
    }
  }

  // TASK 2: signeeritud tagastuslink. Fail-safe — kui JWT_SECRET puudub, jäetakse NUPP välja
  // (katkine link oleks hullem kui lingita), aga tekst-plokk ise jääb alati.
  let returnButton = ""
  try {
    const returnUrl = buildReturnUrl({ orderId: order.id, locale })
    returnButton = `<a href="${returnUrl}" style="display: inline-block; margin-top: 14px; background: #d97706; color: #ffffff; padding: 10px 18px; text-decoration: none; font-weight: 600; font-size: 14px;">${C.returnsButton}</a>`
  } catch (e) {
    // SILENT-OK: tagastuslingi (nupu) genereerimine kukkus (nt JWT_SECRET puudub) → NUPP jäetakse
    // kirjast VÄLJA (katkine link oleks hullem kui lingita); tekst-plokk + tüüpvorm jäävad → väike
    // degradatsioon, EI andmekadu, kiri läheb ikka välja.
    console.error(`[EMAIL] tagastuslink jäeti välja (order=${orderNum}): ${(e as Error).message}`)
  }

  const returnsBlock = `
    <div style="margin-top: 25px; padding: 18px; background: #fffbeb; border: 1px solid #fde68a;">
      <h2 style="font-size: 15px; color: #92400e; margin: 0 0 8px;">${returnsTitle}</h2>
      <div style="color: #78350f; margin: 0; font-size: 13px; line-height: 1.5;">${returnsBody}</div>
      ${returnButton}
      ${formNote}
    </div>`

  const html = emailWrapper(`
    <h1 style="font-size: 22px; color: #111827; margin: 0 0 20px;">${C.thankYou}</h1>
    <p style="color: #4b5563; margin: 0 0 20px;">${C.greeting(escapeHtml(name))}</p>
    <div style="background: #f9fafb; padding: 15px; margin-bottom: 20px;">
      <p style="margin: 0; font-weight: 600;">${C.order} #${orderNum}</p>
    </div>
    <table style="width: 100%; border-collapse: collapse; font-size: 14px;">
      <thead>
        <tr style="border-bottom: 2px solid #e5e7eb;">
          <th style="text-align: left; padding: 8px 0;">${C.product}</th>
          <th style="text-align: center; padding: 8px 0;">${C.qty}</th>
          <th style="text-align: right; padding: 8px 0;">${C.price}</th>
        </tr>
      </thead>
      <tbody>${itemsHtml}</tbody>
    </table>
    <div style="margin-top: 20px; padding-top: 15px; border-top: 2px solid #e5e7eb; text-align: right;">
      ${order.shipping_total ? `<p style="margin: 5px 0; color: #6b7280;">${C.shipping}: ${formatPrice(order.shipping_total, order.currency_code, locale)}</p>` : ""}
      <p style="margin: 5px 0; font-size: 18px; font-weight: 700; color: #111827;">${C.total}: ${formatPrice(order.total, order.currency_code, locale)}</p>
    </div>
    ${
      order.shipping_address
        ? `<div style="margin-top: 25px; padding-top: 20px; border-top: 1px solid #e5e7eb;">
          <h2 style="font-size: 16px; color: #111827; margin: 0 0 10px;">${C.shippingAddress}</h2>
          <p style="color: #4b5563; margin: 0; line-height: 1.6;">
            ${escapeHtml(order.shipping_address.first_name)} ${escapeHtml(order.shipping_address.last_name)}<br>
            ${escapeHtml(order.shipping_address.address_1)}<br>
            ${escapeHtml(order.shipping_address.postal_code)} ${escapeHtml(order.shipping_address.city)}
            ${order.shipping_address.phone ? `<br>${C.phone}: ${escapeHtml(order.shipping_address.phone)}` : ""}
          </p>
        </div>`
        : ""
    }
    ${returnsBlock}
    <p style="color: #6b7280; margin-top: 25px; font-size: 13px;">${C.questions('<a href="mailto:info@xlmarket.ee" style="color: #d97706;">info@xlmarket.ee</a>')}</p>
  `)

  await sendEmail({
    to: order.email,
    subject: `${C.subject} #${orderNum} — ${EMAIL_FROM_NAME}`,
    html,
    ...(attachments.length ? { attachments } : {}),
  })
}

// Admin-teade uuest tellimusest (sisemine, Tarmole; alati eesti keeles).
// ERALDATUD sendOrderConfirmation-ist 2026-11-07 — subscriber kutsub 3 kirja (kinnitus/admin/arve)
// SÕLTUMATULT (iga oma try/catch), et ühe kirja viga EI peataks teisi (HARD RULE #6 nähtavus + fail-loud).
export async function sendAdminOrderNotification(order: OrderData) {
  const name = order.shipping_address?.first_name || "Klient"
  const orderNum = order.display_id || order.id.slice(-8)

  // "Vaata tellimust" link viib Medusa admin-paneeli (/app/orders/...). Baas-URL tuleb ENV-ist
  // (ADMIN_URL eelistatud, siis MEDUSA_BACKEND_URL) — EI ole localhost-fallbacki: puuduv env →
  // fail-loud logis + link JÄETAKSE kirjast VÄLJA (katkine localhost-link oleks hullem kui lingita).
  // Prod (uo28): MEDUSA_BACKEND_URL=https://admin.xlmarket.ee. Staging: sea ADMIN_URL=staging admin URL.
  const adminBase = (process.env.ADMIN_URL || process.env.MEDUSA_BACKEND_URL || "").trim().replace(/\/+$/, "")
  if (!adminBase) {
    console.error(
      `[EMAIL] HOIATUS: ADMIN_URL/MEDUSA_BACKEND_URL puudub — admin-teate "Vaata tellimust" link jäetakse välja (order=${orderNum})`
    )
  }
  const adminOrderLink = adminBase
    ? `<p style="margin-top: 20px;"><a href="${adminBase}/app/orders/${order.id}" style="background: #f59e0b; color: white; padding: 10px 20px; text-decoration: none; font-weight: 600;">Vaata tellimust</a></p>`
    : ""

  const adminHtml = emailWrapper(`
    <h1 style="font-size: 22px; color: #111827; margin: 0 0 20px;">Uus tellimus #${orderNum}</h1>
    <p style="color: #4b5563;">Klient: ${escapeHtml(name)} (${escapeHtml(order.email)})</p>
    <p style="color: #4b5563;">Tooted: ${order.items.length} tk</p>
    <p style="font-size: 18px; font-weight: 700; color: #111827;">Kokku: ${formatPrice(order.total, order.currency_code)}</p>
    ${adminOrderLink}
  `)

  await sendEmail({
    to: EMAIL_ADMIN,
    subject: `Uus tellimus #${orderNum} (${formatPrice(order.total, order.currency_code)})`,
    html: adminHtml,
  })
}

// HTML-arve (Tarmo #6: "sama kujundus ka HTML-arvel"). Eraldiseisev valge dokument, mis peegeldab
// PDF-i: bränd-wordmark, pealkiri ARVE, müüja + ostja plokid kõrvuti, toodete tabel
// (Toode | Kogus | Ühikuhind | Summa), summad paremal, jalus ettevõtte andmetega (CMS global SSoT).
// Jagatud andmekiht (resolveBuyer / itemTitle / LABELS) = SAMA mis PDF-il (HARD RULE #5).
export async function renderInvoiceHtml(order: OrderData, orderNum: string | number): Promise<string> {
  const { getPage } = await import("../modules/cms/db.js")
  // Müüja CMS global SSoT-st (sama allikas mis PDF loadCompany + storefront). Fallback resilience.
  let company = {
    name: "Roland Kaubandus OÜ",
    reg: "10327682",
    vat: "EE100217007",
    address: "Pärnu mnt 211, 11624 Tallinn",
    email: "info@xlmarket.ee",
  }
  try {
    const page = await getPage("global", "et")
    const c = (page?.content || {}) as Record<string, unknown>
    const s = (k: string, d: string) => (typeof c[k] === "string" && (c[k] as string).trim() ? (c[k] as string).trim() : d)
    company = {
      name: s("company_name", company.name),
      reg: s("reg_number", company.reg),
      vat: s("vat_number", company.vat),
      address: s("address", company.address),
      email: s("email_info", company.email),
    }
  } catch {
    /* fallback (arve peab alati renderduma) */
  }

  const locale = resolveLocale(order)
  const L = LABELS[locale]
  const buyer = resolveBuyer(order, locale)
  const invNo = resolveInvoiceNumber(order, orderNum)
  const t = computeInvoiceTotals(order)
  const cur = order.currency_code

  const rows = order.items
    .map((it) => {
      const lineGross = it.total ?? it.unit_price * it.quantity
      return `<tr>
        <td style="padding:8px 6px;border-bottom:1px solid #f3f4f6;color:#374151;">${escapeHtml(itemTitle(it, locale))}</td>
        <td style="padding:8px 6px;border-bottom:1px solid #f3f4f6;text-align:center;color:#374151;">${it.quantity}</td>
        <td style="padding:8px 6px;border-bottom:1px solid #f3f4f6;text-align:right;color:#374151;white-space:nowrap;">${formatPrice(it.unit_price, it.currency_code || cur, locale)}</td>
        <td style="padding:8px 6px;border-bottom:1px solid #f3f4f6;text-align:right;color:#374151;white-space:nowrap;">${formatPrice(lineGross, it.currency_code || cur, locale)}</td>
      </tr>`
    })
    .join("")

  const buyerLines = [
    buyer.regLine ? escapeHtml(buyer.regLine) : "",
    ...buyer.lines.map((l) => escapeHtml(l)),
    buyer.email ? escapeHtml(buyer.email) : "",
    buyer.phone ? `${L.phone}: ${escapeHtml(buyer.phone)}` : "",
  ]
    .filter(Boolean)
    .join("<br>")

  return `<!DOCTYPE html>
<html lang="${locale}">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width"></head>
<body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;margin:0;padding:0;background:#f5f5f5;">
<div style="max-width:640px;margin:0 auto;background:#ffffff;padding:32px;">
  <table style="width:100%;border-collapse:collapse;"><tr>
    <td style="vertical-align:top;">
      <span style="font-size:30px;font-weight:800;font-style:italic;color:#1a1a2e;">XL</span><span style="font-size:30px;font-weight:700;font-style:italic;color:#0ea5a0;">market</span>
    </td>
    <td style="vertical-align:top;text-align:right;">
      <div style="font-size:26px;font-weight:800;color:#1a1a2e;letter-spacing:1px;">${L.invoice}</div>
      <div style="font-size:12px;color:#6b7280;margin-top:6px;">${L.invoiceNo}: ${escapeHtml(invNo)}</div>
      <div style="font-size:12px;color:#6b7280;">${L.date}: ${escapeHtml(fmtDateHtml(order.created_at))}</div>
      <div style="font-size:12px;color:#0ea5a0;font-weight:600;">${L.paid}</div>
    </td>
  </tr></table>
  <hr style="border:none;border-top:1px solid #e5e7eb;margin:18px 0;">
  <table style="width:100%;border-collapse:collapse;font-size:13px;"><tr>
    <td style="vertical-align:top;width:50%;padding-right:16px;">
      <div style="font-size:10px;font-weight:700;color:#9ca3af;text-transform:uppercase;letter-spacing:.5px;">${L.seller}</div>
      <div style="font-size:14px;font-weight:700;color:#1a1a2e;margin-top:4px;">${escapeHtml(company.name)}</div>
      <div style="color:#6b7280;line-height:1.6;">${L.regNr}: ${escapeHtml(company.reg)} &nbsp; ${L.vat}: ${escapeHtml(company.vat)}<br>${escapeHtml(company.address)}<br>${escapeHtml(company.email)}</div>
    </td>
    <td style="vertical-align:top;width:50%;">
      <div style="font-size:10px;font-weight:700;color:#9ca3af;text-transform:uppercase;letter-spacing:.5px;">${L.buyer}</div>
      <div style="font-size:14px;font-weight:700;color:#1a1a2e;margin-top:4px;">${escapeHtml(buyer.name)}</div>
      <div style="color:#6b7280;line-height:1.6;">${buyerLines}</div>
    </td>
  </tr></table>
  <table style="width:100%;border-collapse:collapse;font-size:13px;margin-top:22px;">
    <thead>
      <tr style="background:#1a1a2e;color:#ffffff;">
        <th style="text-align:left;padding:8px 6px;font-size:11px;">${L.colProduct}</th>
        <th style="text-align:center;padding:8px 6px;font-size:11px;">${L.colQty}</th>
        <th style="text-align:right;padding:8px 6px;font-size:11px;">${L.colUnit}</th>
        <th style="text-align:right;padding:8px 6px;font-size:11px;">${L.colSum}</th>
      </tr>
    </thead>
    <tbody>${rows}</tbody>
  </table>
  <p style="font-size:11px;color:#9ca3af;margin:6px 0 0;">${L.pricesInclVat}</p>
  <table style="width:100%;border-collapse:collapse;font-size:13px;margin-top:16px;"><tr>
    <td></td>
    <td style="width:300px;">
      <table style="width:100%;border-collapse:collapse;">
        <tr><td style="padding:3px 0;color:#6b7280;text-align:right;">${L.subtotal}:</td><td style="padding:3px 0 3px 16px;text-align:right;color:#374151;white-space:nowrap;">${formatPrice(t.itemsGross, cur, locale)}</td></tr>
        ${t.shippingGross ? `<tr><td style="padding:3px 0;color:#6b7280;text-align:right;">${L.shipping}:</td><td style="padding:3px 0 3px 16px;text-align:right;color:#374151;white-space:nowrap;">${formatPrice(t.shippingGross, cur, locale)}</td></tr>` : ""}
        <tr><td colspan="2" style="border-top:1px solid #e5e7eb;padding-top:4px;"></td></tr>
        <tr><td style="padding:3px 0;font-size:16px;font-weight:700;color:#1a1a2e;text-align:right;">${L.total}:</td><td style="padding:3px 0 3px 16px;font-size:16px;font-weight:700;color:#1a1a2e;text-align:right;white-space:nowrap;">${formatPrice(t.grandTotal, cur, locale)}</td></tr>
        ${
          t.vat
            ? `<tr><td colspan="2" style="padding-top:10px;"></td></tr>
        <tr><td colspan="2" style="padding:0 0 4px;color:#9ca3af;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.5px;text-align:right;">${L.vatSummaryTitle}</td></tr>
        <tr><td style="padding:2px 0;color:#6b7280;text-align:right;">${L.netAmount}:</td><td style="padding:2px 0 2px 16px;text-align:right;color:#374151;white-space:nowrap;">${formatPrice(t.net, cur, locale)}</td></tr>
        <tr><td style="padding:2px 0;color:#6b7280;text-align:right;">${L.vatAmount(t.vatRate)}:</td><td style="padding:2px 0 2px 16px;text-align:right;color:#374151;white-space:nowrap;">${formatPrice(t.vat, cur, locale)}</td></tr>
        <tr><td style="padding:2px 0;color:#6b7280;text-align:right;">${L.grandTotal}:</td><td style="padding:2px 0 2px 16px;text-align:right;color:#374151;white-space:nowrap;">${formatPrice(t.grandTotal, cur, locale)}</td></tr>`
            : ""
        }
      </table>
    </td>
  </tr></table>
  <hr style="border:none;border-top:1px solid #e5e7eb;margin:28px 0 12px;">
  <p style="font-size:11px;color:#9ca3af;text-align:center;line-height:1.6;margin:0;">
    ${escapeHtml(company.name)} &nbsp;·&nbsp; ${L.regNr}: ${escapeHtml(company.reg)} &nbsp;·&nbsp; ${L.vat}: ${escapeHtml(company.vat)} &nbsp;·&nbsp; ${escapeHtml(company.address)}<br>
    ${escapeHtml(company.email)} &nbsp;·&nbsp; xlmarket.ee
  </p>
  <p style="font-size:12px;color:#6b7280;text-align:center;margin-top:14px;">${escapeHtml(L.questions(company.email))}</p>
</div>
</body>
</html>`
}

export async function sendInvoice(order: OrderData) {
  const orderNum = order.display_id || order.id.slice(-8)
  // Pealkiri + failinimi kasutavad ARVE-numbrit (seeria XL-… kui seatud, muidu #tellimus),
  // et ühtida PDF-dokumendi + kreeditarvega ja et raamatupidaja leiaks kirja seeria-nr järgi.
  const invNo = resolveInvoiceNumber(order, orderNum)
  const refSlug = invNo.replace(/[^\w.-]+/g, "-").replace(/^-+|-+$/g, "") || String(orderNum)
  const html = await renderInvoiceHtml(order, orderNum)

  // Arve PDF-manus (Tarmo 2026-10-14: "arve PDF-manusena, kui võimalik"). BEST-EFFORT:
  // genereerimine kukub → saadame maili ILMA manuseta (arve-tekst on ka HTML-is). EI blokeeri kirja.
  let attachments: EmailAttachment[] | undefined
  try {
    const { renderInvoicePdf } = await import("./invoice-pdf.js")
    const pdf = await renderInvoicePdf(order, orderNum)
    attachments = [{ filename: `arve-${refSlug}.pdf`, content: pdf, contentType: "application/pdf" }]
  } catch (e) {
    // FAIL-LOUD (HARD RULE #5): PDF kukub → kiri läheb ikka (HTML-arve sees), AGA nähtav hoiatus
    // (console.error + Telegram) tellimuse-numbriga. MITTE vaikne. Telegram ise ei tohi kirja blokeerida.
    const msg = (e as Error)?.message || String(e)
    console.error(`[EMAIL] arve-PDF genereerimine KUKKUS (saadan ilma manuseta) — order=${orderNum}: ${msg}`, e)
    await notifyTelegram(
      `🔴 XL arve-PDF genereerimine KUKKUS — tellimus #${orderNum}. Kiri saadeti ILMA manuseta (arve-tekst on HTML-is). Viga: ${msg}`
    ).catch(() => {})
  }

  // Arve läheb KLIENDILE (order.email); koopia raamatupidamisse (EMAIL_INVOICE) BCC-na,
  // et klient EI näeks sisemist aadressi. BCC AINULT kui EMAIL_INVOICE seatud JA erineb kliendist
  // (muidu topelt-saatmine — nt homne test, kus klient = EMAIL_INVOICE = tarmo@naissaar.eu).
  const invoiceBcc =
    EMAIL_INVOICE &&
    EMAIL_INVOICE.trim().toLowerCase() !== (order.email || "").trim().toLowerCase()
      ? EMAIL_INVOICE
      : undefined

  await sendEmail({
    to: order.email,
    subject: `Arve ${invNo} — ${EMAIL_FROM_NAME}`,
    html,
    ...(invoiceBcc ? { bcc: invoiceBcc } : {}),
    ...(attachments ? { attachments } : {}),
  })
}

// ===== KREEDITARVE (Tarmo A3 #4) — tagastuse/refund'i dokument =====
// Peegeldab arve-HTML-i (renderInvoiceHtml) — SAMA bränd/kujundus/müüja-rekvisiidid (CMS global SSoT),
// AGA: pealkiri KREEDITARVE, viide originaalarvele, NEGATIIVSED summad, staatus "Tagastus vormistatud".
// Jagatud vaade/summad: credit-note-view.ts (CREDIT_LABELS) + credit-note-totals.ts (HARD RULE #5).
export async function renderCreditNoteHtml(cn: CreditNoteData): Promise<string> {
  const { getPage } = await import("../modules/cms/db.js")
  const { computeCreditNoteTotals } = await import("./credit-note-totals.js")
  const { CREDIT_LABELS, resolveCreditNoteNumber } = await import("./credit-note-view.js")
  const order = cn.order
  const orderNum = order.display_id || order.id.slice(-8)

  // Müüja CMS global SSoT-st (sama allikas mis arve + storefront). Fallback resilience.
  let company = {
    name: "Roland Kaubandus OÜ",
    reg: "10327682",
    vat: "EE100217007",
    address: "Pärnu mnt 211, 11624 Tallinn",
    email: "info@xlmarket.ee",
  }
  try {
    const page = await getPage("global", "et")
    const c = (page?.content || {}) as Record<string, unknown>
    const s = (k: string, d: string) => (typeof c[k] === "string" && (c[k] as string).trim() ? (c[k] as string).trim() : d)
    company = {
      name: s("company_name", company.name),
      reg: s("reg_number", company.reg),
      vat: s("vat_number", company.vat),
      address: s("address", company.address),
      email: s("email_info", company.email),
    }
  } catch {
    /* fallback (kreeditarve peab alati renderduma) */
  }

  const locale = resolveLocale(order)
  const L = LABELS[locale]
  const C = CREDIT_LABELS[locale]
  const buyer = resolveBuyer(order, locale)
  const creditNo = resolveCreditNoteNumber(cn.credit_note_number, cn.return_display_id, cn.id)
  const origInvoiceNo = resolveInvoiceNumber(order, orderNum)
  const t = computeCreditNoteTotals(cn)
  const cur = cn.currency_code
  // NEGATIIVNE summa (kreedit) — magnituud miinusmärgiga ees.
  const neg = (x: number) => (Math.abs(x) === 0 ? formatPrice(0, cur, locale) : `−${formatPrice(Math.abs(x), cur, locale)}`)

  const rows = (cn.items || [])
    .map((it) => {
      const lineGross = it.total ?? it.unit_price * it.quantity
      return `<tr>
        <td style="padding:8px 6px;border-bottom:1px solid #f3f4f6;color:#374151;">${escapeHtml(itemTitle(it, locale))}</td>
        <td style="padding:8px 6px;border-bottom:1px solid #f3f4f6;text-align:center;color:#374151;">−${it.quantity}</td>
        <td style="padding:8px 6px;border-bottom:1px solid #f3f4f6;text-align:right;color:#374151;white-space:nowrap;">${formatPrice(it.unit_price, it.currency_code || cur, locale)}</td>
        <td style="padding:8px 6px;border-bottom:1px solid #f3f4f6;text-align:right;color:#374151;white-space:nowrap;">${neg(lineGross)}</td>
      </tr>`
    })
    .join("")

  const buyerLines = [
    buyer.regLine ? escapeHtml(buyer.regLine) : "",
    ...buyer.lines.map((l) => escapeHtml(l)),
    buyer.email ? escapeHtml(buyer.email) : "",
    buyer.phone ? `${L.phone}: ${escapeHtml(buyer.phone)}` : "",
  ]
    .filter(Boolean)
    .join("<br>")

  return `<!DOCTYPE html>
<html lang="${locale}">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width"></head>
<body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;margin:0;padding:0;background:#f5f5f5;">
<div style="max-width:640px;margin:0 auto;background:#ffffff;padding:32px;">
  <table style="width:100%;border-collapse:collapse;"><tr>
    <td style="vertical-align:top;">
      <span style="font-size:30px;font-weight:800;font-style:italic;color:#1a1a2e;">XL</span><span style="font-size:30px;font-weight:700;font-style:italic;color:#0ea5a0;">market</span>
    </td>
    <td style="vertical-align:top;text-align:right;">
      <div style="font-size:26px;font-weight:800;color:#1a1a2e;letter-spacing:1px;">${C.creditNote}</div>
      <div style="font-size:12px;color:#6b7280;margin-top:6px;">${C.creditNoteNo}: ${escapeHtml(creditNo)}</div>
      <div style="font-size:12px;color:#6b7280;">${L.date}: ${escapeHtml(fmtDateHtml(cn.created_at))}</div>
      <div style="font-size:12px;color:#6b7280;">${escapeHtml(C.refLine(origInvoiceNo, fmtDateHtml(order.created_at)))}</div>
      <div style="font-size:12px;color:#0ea5a0;font-weight:600;">${C.status}</div>
    </td>
  </tr></table>
  <hr style="border:none;border-top:1px solid #e5e7eb;margin:18px 0;">
  <table style="width:100%;border-collapse:collapse;font-size:13px;"><tr>
    <td style="vertical-align:top;width:50%;padding-right:16px;">
      <div style="font-size:10px;font-weight:700;color:#9ca3af;text-transform:uppercase;letter-spacing:.5px;">${L.seller}</div>
      <div style="font-size:14px;font-weight:700;color:#1a1a2e;margin-top:4px;">${escapeHtml(company.name)}</div>
      <div style="color:#6b7280;line-height:1.6;">${L.regNr}: ${escapeHtml(company.reg)} &nbsp; ${L.vat}: ${escapeHtml(company.vat)}<br>${escapeHtml(company.address)}<br>${escapeHtml(company.email)}</div>
    </td>
    <td style="vertical-align:top;width:50%;">
      <div style="font-size:10px;font-weight:700;color:#9ca3af;text-transform:uppercase;letter-spacing:.5px;">${L.buyer}</div>
      <div style="font-size:14px;font-weight:700;color:#1a1a2e;margin-top:4px;">${escapeHtml(buyer.name)}</div>
      <div style="color:#6b7280;line-height:1.6;">${buyerLines}</div>
    </td>
  </tr></table>
  <table style="width:100%;border-collapse:collapse;font-size:13px;margin-top:22px;">
    <thead>
      <tr style="background:#1a1a2e;color:#ffffff;">
        <th style="text-align:left;padding:8px 6px;font-size:11px;">${L.colProduct}</th>
        <th style="text-align:center;padding:8px 6px;font-size:11px;">${L.colQty}</th>
        <th style="text-align:right;padding:8px 6px;font-size:11px;">${L.colUnit}</th>
        <th style="text-align:right;padding:8px 6px;font-size:11px;">${L.colSum}</th>
      </tr>
    </thead>
    <tbody>${rows}</tbody>
  </table>
  <p style="font-size:11px;color:#9ca3af;margin:6px 0 0;">${C.returnedNote}</p>
  <table style="width:100%;border-collapse:collapse;font-size:13px;margin-top:16px;"><tr>
    <td></td>
    <td style="width:300px;">
      <table style="width:100%;border-collapse:collapse;">
        <tr><td style="padding:3px 0;color:#6b7280;text-align:right;">${L.subtotal}:</td><td style="padding:3px 0 3px 16px;text-align:right;color:#374151;white-space:nowrap;">${neg(t.itemsGross)}</td></tr>
        ${t.shippingGross ? `<tr><td style="padding:3px 0;color:#6b7280;text-align:right;">${L.shipping}:</td><td style="padding:3px 0 3px 16px;text-align:right;color:#374151;white-space:nowrap;">${neg(t.shippingGross)}</td></tr>` : ""}
        <tr><td colspan="2" style="border-top:1px solid #e5e7eb;padding-top:4px;"></td></tr>
        <tr><td style="padding:3px 0;font-size:16px;font-weight:700;color:#1a1a2e;text-align:right;">${C.creditTotal}:</td><td style="padding:3px 0 3px 16px;font-size:16px;font-weight:700;color:#1a1a2e;text-align:right;white-space:nowrap;">${neg(t.grandTotal)}</td></tr>
        ${
          t.vat
            ? `<tr><td colspan="2" style="padding-top:10px;"></td></tr>
        <tr><td colspan="2" style="padding:0 0 4px;color:#9ca3af;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.5px;text-align:right;">${L.vatSummaryTitle}</td></tr>
        <tr><td style="padding:2px 0;color:#6b7280;text-align:right;">${L.netAmount}:</td><td style="padding:2px 0 2px 16px;text-align:right;color:#374151;white-space:nowrap;">${neg(t.net)}</td></tr>
        <tr><td style="padding:2px 0;color:#6b7280;text-align:right;">${L.vatAmount(t.vatRate)}:</td><td style="padding:2px 0 2px 16px;text-align:right;color:#374151;white-space:nowrap;">${neg(t.vat)}</td></tr>
        <tr><td style="padding:2px 0;color:#6b7280;text-align:right;">${L.grandTotal}:</td><td style="padding:2px 0 2px 16px;text-align:right;color:#374151;white-space:nowrap;">${neg(t.grandTotal)}</td></tr>`
            : ""
        }
      </table>
    </td>
  </tr></table>
  <hr style="border:none;border-top:1px solid #e5e7eb;margin:28px 0 12px;">
  <p style="font-size:11px;color:#9ca3af;text-align:center;line-height:1.6;margin:0;">
    ${escapeHtml(company.name)} &nbsp;·&nbsp; ${L.regNr}: ${escapeHtml(company.reg)} &nbsp;·&nbsp; ${L.vat}: ${escapeHtml(company.vat)} &nbsp;·&nbsp; ${escapeHtml(company.address)}<br>
    ${escapeHtml(company.email)} &nbsp;·&nbsp; xlmarket.ee
  </p>
  <p style="font-size:12px;color:#6b7280;text-align:center;margin-top:14px;">${escapeHtml(L.questions(company.email))}</p>
</div>
</body>
</html>`
}

export async function sendCreditNote(cn: CreditNoteData) {
  const order = cn.order
  const { resolveCreditNoteNumber } = await import("./credit-note-view.js")
  const creditNo = resolveCreditNoteNumber(cn.credit_note_number, cn.return_display_id, cn.id)
  const refSlug = creditNo.replace(/[^\w.-]+/g, "-").replace(/^-+|-+$/g, "") || cn.id.slice(-8)
  const html = await renderCreditNoteHtml(cn)

  // Kreeditarve PDF-manus. BEST-EFFORT (nagu arve): genereerimine kukub → kiri läheb ILMA manuseta
  // (kreeditarve-tekst on ka HTML-is), AGA fail-loud (console.error + Telegram). EI blokeeri kirja.
  let attachments: EmailAttachment[] | undefined
  try {
    const { renderCreditNotePdf } = await import("./credit-note-pdf.js")
    const pdf = await renderCreditNotePdf(cn)
    attachments = [{ filename: `kreeditarve-${refSlug}.pdf`, content: pdf, contentType: "application/pdf" }]
  } catch (e) {
    const msg = (e as Error)?.message || String(e)
    console.error(`[EMAIL] kreeditarve-PDF genereerimine KUKKUS (saadan ilma manuseta) — ${creditNo}: ${msg}`, e)
    await notifyTelegram(
      `🔴 XL kreeditarve-PDF genereerimine KUKKUS — ${creditNo} (tagastus ${cn.id}). Kiri saadeti ILMA manuseta (tekst HTML-is). Viga: ${msg}`
    ).catch(() => {})
  }

  // Kreeditarve läheb KLIENDILE (order.email); koopia raamatupidamisse (EMAIL_INVOICE) BCC-na.
  // BCC ainult kui seatud JA erineb kliendist (väldib topelt-saatmist).
  const creditBcc =
    EMAIL_INVOICE &&
    EMAIL_INVOICE.trim().toLowerCase() !== (order.email || "").trim().toLowerCase()
      ? EMAIL_INVOICE
      : undefined

  await sendEmail({
    to: order.email,
    subject: `Kreeditarve ${creditNo} — ${EMAIL_FROM_NAME}`,
    html,
    ...(creditBcc ? { bcc: creditBcc } : {}),
    ...(attachments ? { attachments } : {}),
  })
}

// TAGASTUSE KEELDUMISKIRI — admin märkis "Ei vasta" (tagastus ei vasta kokkulepitule / defekt pole
// kinnitatud). Klient saab teate, et raha EI tagastata ja kreeditarvet EI väljastata (Tarmo 2026-12-20).
// Kreeditarve/refund käivituvad AINULT "Vastab"=true peal — keeldumisel ei tohi kumbki olla tehtud.
export async function sendReturnRejection(
  order: OrderData,
  opts: { returnDisplayId?: number | string; note?: string | null } = {}
): Promise<SendEmailResult> {
  const locale = resolveLocale(order)
  const name = order.shipping_address?.first_name || order.billing_address?.first_name || (locale === "en" ? "customer" : "klient")
  const orderNum = order.display_id || order.id.slice(-8)
  const retRef = opts.returnDisplayId != null ? `#${opts.returnDisplayId}` : ""
  const note = opts.note && String(opts.note).trim() ? String(opts.note).trim() : ""

  const T =
    locale === "en"
      ? {
          subject: `Return decision — order #${orderNum}`,
          heading: "About your return",
          body: `Hello, ${escapeHtml(name)}! We have reviewed your return ${escapeHtml(retRef)} for order #${escapeHtml(String(orderNum))}. Unfortunately the returned item does not qualify for a refund, so we will not issue a refund or a credit note for this return.`,
          reasonLabel: "Reason",
          help: `If you have questions about this decision, please write to %s and we will help.`,
        }
      : {
          subject: `Tagastuse otsus — tellimus #${orderNum}`,
          heading: "Teie tagastuse kohta",
          body: `Tere, ${escapeHtml(name)}! Vaatasime teie tagastuse ${escapeHtml(retRef)} (tellimus #${escapeHtml(String(orderNum))}) üle. Kahjuks tagastatud toode ei vasta tagastuse tingimustele, mistõttu me raha ei tagasta ega väljasta selle tagastuse kohta kreeditarvet.`,
          reasonLabel: "Põhjus",
          help: `Kui teil on selle otsuse kohta küsimusi, kirjutage palun %s ja aitame.`,
        }

  const html = emailWrapper(`
    <h1 style="font-size: 22px; color: #111827; margin: 0 0 20px;">${T.heading}</h1>
    <p style="color: #4b5563; margin: 0 0 20px;">${T.body}</p>
    ${note ? `<div style="background: #f9fafb; padding: 15px; margin-bottom: 20px;"><p style="margin: 0;"><strong>${T.reasonLabel}:</strong> ${escapeHtml(note)}</p></div>` : ""}
    <p style="color: #6b7280; font-size: 13px;">${T.help.replace("%s", '<a href="mailto:info@xlmarket.ee" style="color: #d97706;">info@xlmarket.ee</a>')}</p>
  `)

  return sendEmail({
    to: order.email,
    subject: `${T.subject} — ${EMAIL_FROM_NAME}`,
    html,
  })
}

// Tagastuse PÕHJUSE sildid (ET/EN) — backend-lokaalne (bundle-piir: storefront/lib/return-taxonomy.ts
// sildid ei ole backendist importatavad). Koodid = return-taxonomy.ts SSoT; silti lisades uuenda ka seal.
const RETURN_REASON_EMAIL_LABELS: Record<string, { et: string; en: string }> = {
  taganemine: { et: "14-päevane taganemisõigus", en: "14-day right of withdrawal" },
  defekt: { et: "Defektne toode (garantii)", en: "Defective product (warranty)" },
  transpordikahjustus: { et: "Transpordikahjustus", en: "Transport damage" },
  vale_toode: { et: "Vale toode saadetud", en: "Wrong item sent" },
  ei_sobinud: { et: "Toode ei sobinud", en: "Item did not fit" },
  muu: { et: "Muu põhjus", en: "Other reason" },
}

// Tagastuse VASTUVÕTU KINNITUS (part 5, Tarmo 2026-12-20: JAH-ehita). Saadetakse kui tagastus
// on LOODUD (requested) — kinnitab kliendile, et tagastuse-soov on vastu võetud + mis edasi.
// EI ole sama mis keeldumiskiri (sendReturnRejection) ega kreeditarve (sendCreditNote).
// emailGate (sendEmail sees) jõustab staging-allowlist'i (HARD #11/#12).
export async function sendReturnConfirmation(
  order: OrderData,
  opts: { returnDisplayId?: number | string; reasonCode?: string | null; reasonDetail?: string | null } = {}
): Promise<SendEmailResult> {
  const locale = resolveLocale(order)
  const name =
    order.shipping_address?.first_name ||
    order.billing_address?.first_name ||
    (locale === "en" ? "customer" : "klient")
  const orderNum = order.display_id || order.id.slice(-8)
  const retRef = opts.returnDisplayId != null ? `#${opts.returnDisplayId}` : ""
  const rc = opts.reasonCode && RETURN_REASON_EMAIL_LABELS[opts.reasonCode] ? opts.reasonCode : null
  const reasonText = rc
    ? RETURN_REASON_EMAIL_LABELS[rc][locale === "en" ? "en" : "et"]
    : ""
  const detail = opts.reasonDetail && String(opts.reasonDetail).trim() ? String(opts.reasonDetail).trim() : ""

  const T =
    locale === "en"
      ? {
          subject: `Return received — order #${orderNum}`,
          heading: "We received your return request",
          body: `Hello, ${escapeHtml(name)}! We have received your return request ${escapeHtml(retRef)} for order #${escapeHtml(String(orderNum))}. Once the item reaches us, we will inspect it and get back to you about the refund.`,
          reasonLabel: "Reason",
          help: `If you have questions about this return, please write to %s and we will help.`,
        }
      : {
          subject: `Tagastus vastu võetud — tellimus #${orderNum}`,
          heading: "Võtsime teie tagastuse-soovi vastu",
          body: `Tere, ${escapeHtml(name)}! Võtsime vastu teie tagastuse-soovi ${escapeHtml(retRef)} (tellimus #${escapeHtml(String(orderNum))}). Kui toode meieni jõuab, vaatame selle üle ja anname raha tagastamise kohta teada.`,
          reasonLabel: "Põhjus",
          help: `Kui teil on selle tagastuse kohta küsimusi, kirjutage palun %s ja aitame.`,
        }

  const reasonBlock = reasonText
    ? `<div style="background: #f9fafb; padding: 15px; margin-bottom: 20px;"><p style="margin: 0;"><strong>${T.reasonLabel}:</strong> ${escapeHtml(reasonText)}${detail ? ` — ${escapeHtml(detail)}` : ""}</p></div>`
    : ""

  const html = emailWrapper(`
    <h1 style="font-size: 22px; color: #111827; margin: 0 0 20px;">${T.heading}</h1>
    <p style="color: #4b5563; margin: 0 0 20px;">${T.body}</p>
    ${reasonBlock}
    <p style="color: #6b7280; font-size: 13px;">${T.help.replace("%s", '<a href="mailto:info@xlmarket.ee" style="color: #d97706;">info@xlmarket.ee</a>')}</p>
  `)

  return sendEmail({
    to: order.email,
    subject: `${T.subject} — ${EMAIL_FROM_NAME}`,
    html,
  })
}

export async function sendShippingConfirmation(order: OrderData, trackingNumber?: string) {
  // D2: tarnekinnitus tellimuse keeles (sama resolveLocale SSoT).
  const locale = resolveLocale(order)
  const C = CONFIRM_LABELS[locale]
  const name = order.shipping_address?.first_name || C.customer
  const orderNum = order.display_id || order.id.slice(-8)

  const html = emailWrapper(`
    <h1 style="font-size: 22px; color: #111827; margin: 0 0 20px;">${C.shipped}</h1>
    <p style="color: #4b5563; margin: 0 0 20px;">${C.shippedBody(escapeHtml(name), String(orderNum))}</p>
    ${trackingNumber ? `<div style="background: #f9fafb; padding: 15px; margin-bottom: 20px;"><p style="margin: 0;">${C.tracking}: <strong>${escapeHtml(trackingNumber)}</strong></p></div>` : ""}
    <p style="color: #6b7280; font-size: 13px;">${C.questions('<a href="mailto:info@xlmarket.ee" style="color: #d97706;">info@xlmarket.ee</a>')}</p>
  `)

  await sendEmail({
    to: order.email,
    subject: `${C.order} #${orderNum} — ${C.shipped} — ${EMAIL_FROM_NAME}`,
    html,
  })
}

// MOODUL 2 — PAKI-PÕHINE JÄLGIMISKIRI (Tarmo 2026-12-26: "Kiri IGA paki kohta").
// Iga lisatud jälgimiskood saadab KOHE eraldi kirja ("Sinu pakk on teel" + kood/link).
// Üks tellimus → mitu paki-kirja (tarnija saadab tooted eri pakkides). "Märgi väljastatuks"
// EI saada topeltkirja — see on ainult staatus (order-shipped.ts hoiab generic-kirja tagasi,
// kui paki-kirjad juba saadetud). emailGate (sendEmail sees) jõustab staging-allowlist'i.
//   packageNo    = mitmes pakk (1,2,3…) — info kliendile, kui tuleb mitu pakki.
//   trackingCode = jälgimisnumber (kohustuslik — kirjas ALATI eraldi, et klient saaks ise jälgida).
//   trackingUrl  = kuller-lingi URL (valikuline; olemas → PRIMAARNE "Jälgi pakki" nupp).
//   fallbackUrl  = universaalne varulink (17TRACK, valikuline; olemas → ALATI varu-nupp/-link,
//                  ka siis kui kuller-mall puudub/kinnitamata — klient pääseb koodist alati jälile).
//   carrier      = kulleri nimi (valikuline; nt "Venipak", "DPD") — kirjas ALATI, kui teada.
export async function sendPackageTracking(
  order: OrderData,
  pkg: {
    packageNo: number
    trackingCode: string
    trackingUrl?: string
    fallbackUrl?: string
    carrier?: string
    /** Tellimuses >1 toode/ühik → lisa "ülejäänud tooted võivad tulla eraldi pakis". */
    multiItem?: boolean
  }
) {
  const locale = resolveLocale(order)
  const et = locale === "et"
  const name = order.shipping_address?.first_name || (et ? "klient" : "customer")
  const orderNum = order.display_id || order.id.slice(-8)
  const T = et
    ? {
        subject: `Pakk ${pkg.packageNo} on teel — tellimus #${orderNum}`,
        h: "Sinu pakk on teel",
        body: `Tere, ${escapeHtml(name)}! Tellimuse #${orderNum} pakk ${pkg.packageNo} on teele pandud.`,
        multi: "Tellimuse ülejäänud tooted võivad tulla eraldi pakis — saadame iga paki kohta omaette teate.",
        carrier: "Kuller",
        tracking: "Jälgimisnumber",
        btn: "Jälgi pakki",
        fbtn: "Jälgi universaalselt (17TRACK)",
        fhint: "Kui kulleri link ei tööta, jälgi koodi järgi siit:",
        help: "Küsimuste korral kirjuta",
      }
    : {
        subject: `Package ${pkg.packageNo} is on its way — order #${orderNum}`,
        h: "Your package is on its way",
        body: `Hello, ${escapeHtml(name)}! Package ${pkg.packageNo} of order #${orderNum} has been dispatched.`,
        multi: "The remaining items of your order may arrive in a separate package — we send a notice for each package.",
        carrier: "Carrier",
        tracking: "Tracking number",
        btn: "Track package",
        fbtn: "Universal tracking (17TRACK)",
        fhint: "If the courier link does not work, track by code here:",
        help: "Questions? Write to",
      }

  const carrierRow = pkg.carrier
    ? `<p style="margin: 0 0 6px;">${T.carrier}: <strong>${escapeHtml(pkg.carrier)}</strong></p>`
    : ""

  // Nupud: kuller-link olemas → PRIMAARNE nupp + varu-link väikselt all. Kuller-linki pole →
  // varulink (17TRACK) ongi primaarne nupp. Kummalgi juhul: kulleri nimi + kood on ALATI üleval.
  let btn = ""
  if (pkg.trackingUrl) {
    btn += `<p style="margin: 14px 0 0;"><a href="${escapeHtml(pkg.trackingUrl)}" style="display:inline-block;background:#d97706;color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none;font-size:14px;">${T.btn}</a></p>`
    if (pkg.fallbackUrl) {
      btn += `<p style="margin: 10px 0 0; font-size: 13px; color: #6b7280;">${T.fhint} <a href="${escapeHtml(pkg.fallbackUrl)}" style="color: #d97706;">17TRACK</a></p>`
    }
  } else if (pkg.fallbackUrl) {
    btn += `<p style="margin: 14px 0 0;"><a href="${escapeHtml(pkg.fallbackUrl)}" style="display:inline-block;background:#d97706;color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none;font-size:14px;">${T.fbtn}</a></p>`
  }

  const multiRow = pkg.multiItem
    ? `<p style="color: #6b7280; font-size: 13px; margin: 0 0 20px;">${T.multi}</p>`
    : ""

  const html = emailWrapper(`
    <h1 style="font-size: 22px; color: #111827; margin: 0 0 20px;">${T.h}</h1>
    <p style="color: #4b5563; margin: 0 0 ${pkg.multiItem ? "10px" : "20px"};">${T.body}</p>
    ${multiRow}
    <div style="background: #f9fafb; padding: 15px; margin-bottom: 20px;">
      ${carrierRow}
      <p style="margin: 0;">${T.tracking}: <strong>${escapeHtml(pkg.trackingCode)}</strong></p>
      ${btn}
    </div>
    <p style="color: #6b7280; font-size: 13px;">${T.help} <a href="mailto:info@xlmarket.ee" style="color: #d97706;">info@xlmarket.ee</a></p>
  `)

  await sendEmail({
    to: order.email,
    subject: `${T.subject} — ${EMAIL_FROM_NAME}`,
    html,
  })
}

// Uudiskirja TERVITUSKIRI (JALUS-vorm, single opt-in, 2026-12-08: double opt-in asendatud).
// Saadetakse pärast recordConfirmedConsent'it (source='footer'): aadress on KOHE confirmed,
// klikkimist EI ole vaja. Kiri = kinnitus liitumisest + ühe-kliki loobumise-link (+ List-Unsubscribe
// päis, RFC 8058). emailGate (sendEmail sees) jõustab staging-allowlist'i (HARD RULE #11/#12).
//   unsubscribeUrl = brauseri-link (GET → loobu + lokaliseeritud kinnitusleht), kuvatakse kirjas.
//   oneClickUrl    = List-Unsubscribe-Post sihtmärk (POST One-Click, postikliendi automaatne).
export async function sendNewsletterWelcome(
  email: string,
  locale: string,
  unsubscribeUrl: string,
  oneClickUrl: string
) {
  const et = (locale || "et").toLowerCase().startsWith("et")
  const T = et
    ? {
        subject: "Aitäh, et liitusid — XLmarket.ee",
        h: "Aitäh, et liitusid!",
        p: "Oled nüüd XLmarketi uudiskirjaga liitunud. Saadame sulle aeg-ajalt parimaid pakkumisi ja uudiseid toodete kohta.",
        unsub: "Soovid loobuda? Saad seda teha igal ajal ühe klikiga:",
        btn: "Loobu uudiskirjast",
      }
    : {
        subject: "Thanks for subscribing — XLmarket.ee",
        h: "Thanks for subscribing!",
        p: "You're now subscribed to the XLmarket newsletter. We'll occasionally send you our best offers and product news.",
        unsub: "Want to unsubscribe? You can do it any time with one click:",
        btn: "Unsubscribe",
      }

  const safeUrl = escapeHtml(unsubscribeUrl)
  const html = emailWrapper(`
    <h1 style="font-size: 22px; color: #111827; margin: 0 0 16px;">${T.h}</h1>
    <p style="color: #4b5563; margin: 0 0 24px; line-height: 1.6;">${T.p}</p>
    <p style="color: #6b7280; font-size: 13px; margin: 0 0 10px;">${T.unsub}</p>
    <p style="margin: 0; font-size: 13px; word-break: break-all;"><a href="${safeUrl}" style="color: #d97706;">${T.btn}</a></p>
  `)

  await sendEmail({
    to: email,
    subject: T.subject,
    html,
    listUnsubscribe: { url: oneClickUrl, mailto: "info@xlmarket.ee" },
  })
}

// POOLELI JÄETUD KORVI MEELDETULETUS (Pakett 2 osa B; õigustatud huvi, ESS §103¹).
// Saadetakse job'ist (abandoned-cart-reminder) 30 min ja 24h möödumisel, kui tellimus pole lõpule viidud.
// Kiri = korvi-link (jätka ostu) + ühe-kliki loobumise-link (+ List-Unsubscribe päis, RFC 8058).
// emailGate (sendEmail sees) jõustab staging-allowlist'i. reminderNumber (1|2) muudab pealkirja tooni.
export async function sendAbandonedCartReminder(
  email: string,
  locale: string,
  cartUrl: string,
  unsubscribeUrl: string,
  oneClickUrl: string,
  reminderNumber = 1
) {
  const et = (locale || "et").toLowerCase().startsWith("et")
  const T = et
    ? {
        subject: reminderNumber >= 2 ? "Sinu ostukorv ootab veel — XLmarket.ee" : "Unustasid midagi? Sinu ostukorv ootab — XLmarket.ee",
        h: "Sinu ostukorv ootab",
        p: "Jätsid mõned tooted ostukorvi. Jätka sealt, kus pooleli jäid — tooted on sinu jaoks alles.",
        btn: "Mine ostukorvi",
        unsub: "Ei soovi selliseid meeldetuletusi? Loobu ühe klikiga:",
        unsubBtn: "Loobu meeldetuletustest",
      }
    : {
        subject: reminderNumber >= 2 ? "Your cart is still waiting — XLmarket.ee" : "Forgot something? Your cart is waiting — XLmarket.ee",
        h: "Your cart is waiting",
        p: "You left some items in your cart. Pick up where you left off — your items are still saved for you.",
        btn: "Go to cart",
        unsub: "Don't want these reminders? Unsubscribe with one click:",
        unsubBtn: "Unsubscribe from reminders",
      }

  const safeCart = escapeHtml(cartUrl)
  const safeUnsub = escapeHtml(unsubscribeUrl)
  const html = emailWrapper(`
    <h1 style="font-size: 22px; color: #111827; margin: 0 0 16px;">${T.h}</h1>
    <p style="color: #4b5563; margin: 0 0 24px; line-height: 1.6;">${T.p}</p>
    <p style="margin: 0 0 28px;">
      <a href="${safeCart}" style="display: inline-block; background: #f59e0b; color: #ffffff; padding: 13px 28px; text-decoration: none; font-weight: 700; border-radius: 6px;">${T.btn}</a>
    </p>
    <p style="color: #6b7280; font-size: 13px; margin: 0 0 10px;">${T.unsub}</p>
    <p style="margin: 0; font-size: 13px; word-break: break-all;"><a href="${safeUnsub}" style="color: #d97706;">${T.unsubBtn}</a></p>
  `)

  // Tagasta saatmise staatus → job märgib reminder_count'i AINULT kui sent=true (parandus
  // 2026-12-13: blokeeritud saatmine EI tohi lugeda meeldetuletust saadetuks).
  return sendEmail({
    to: email,
    subject: T.subject,
    html,
    listUnsubscribe: { url: oneClickUrl, mailto: "info@xlmarket.ee" },
  })
}

// "TEATA, KUI SAABUB" — toode tuli laost tagasi (Moodul 10). Saadetakse ÜHE korra dispatch-job'ist,
// kui klient oli jätnud teavitus-soovi (xl_stock_notify) ja Meili in_stock=true. See on klient enda
// SELGESÕNALISELT küsitud ÜHEKORDNE tehingukiri (mitte korduv turundus) → EI vaja List-Unsubscribe
// päist; anti-spämm on notified_at (ÜKS teade soovi kohta). emailGate (sendEmail sees) jõustab
// staging-allowlist'i. Tagastab SendEmailResult → job märgib notified_at AINULT kui sent=true.
export async function sendBackInStock(
  email: string,
  locale: string,
  productTitle: string,
  productUrl: string
): Promise<SendEmailResult> {
  const et = (locale || "et").toLowerCase().startsWith("et")
  const T = et
    ? {
        subject: `Taas laos: ${productTitle} — XLmarket.ee`,
        h: "Toode on taas laos!",
        p: "Hea uudis — toode, mille saabumisest soovisid teadet, on nüüd taas saadaval:",
        btn: "Vaata toodet",
        note: "Kogus võib olla piiratud — soovitame kiirustada. Said selle kirja, sest jätsid selle toote lehel teavitus-soovi; see on ühekordne teade.",
      }
    : {
        subject: `Back in stock: ${productTitle} — XLmarket.ee`,
        h: "Back in stock!",
        p: "Good news — the product you asked to be notified about is now available again:",
        btn: "View product",
        note: "Stock may be limited — we recommend acting quickly. You received this because you requested a notification on the product page; this is a one-time message.",
      }

  const safeUrl = escapeHtml(productUrl)
  const safeTitle = escapeHtml(productTitle)
  const html = emailWrapper(`
    <h1 style="font-size: 22px; color: #111827; margin: 0 0 16px;">${T.h}</h1>
    <p style="color: #4b5563; margin: 0 0 12px; line-height: 1.6;">${T.p}</p>
    <p style="color: #111827; font-size: 17px; font-weight: 700; margin: 0 0 24px;">${safeTitle}</p>
    <p style="margin: 0 0 28px;">
      <a href="${safeUrl}" style="display: inline-block; background: #f59e0b; color: #ffffff; padding: 13px 28px; text-decoration: none; font-weight: 700; border-radius: 6px;">${T.btn}</a>
    </p>
    <p style="color: #9ca3af; font-size: 12px; margin: 0; line-height: 1.5;">${T.note}</p>
  `)

  return sendEmail({ to: email, subject: T.subject, html })
}

// PAROOLI TAASTAMISE KIRI (LEID 2, 2026-12-14). Saadetakse auth.password_reset subscriber'ist,
// kui klient küsib parooli taastamist. Kiri = taastamise-link (nupp) + aegumise-märge.
// emailGate (sendEmail sees) jõustab staging-allowlist'i — staging'us (EMAIL_DISABLED=true)
// kiri BLOKEERITAKSE, test loeb tokeni konteineri-logist (RESET_TOKEN_DEBUG_LOG).
// Turvalisus: reset-link sisaldab ühekordset 15-min JWT-d; link EI sisalda parooli.
export async function sendPasswordReset(email: string, locale: string, resetUrl: string): Promise<SendEmailResult> {
  const et = (locale || "et").toLowerCase().startsWith("et")
  const T = et
    ? {
        subject: "Parooli taastamine — XLmarket.ee",
        h: "Parooli taastamine",
        p: "Saime taotluse sinu XLmarketi konto parooli taastamiseks. Uue parooli määramiseks vajuta allolevale nupule:",
        btn: "Määra uus parool",
        expiry: "Link kehtib 15 minutit ja seda saab kasutada ainult üks kord.",
        ignore: "Kui sina seda taotlust ei teinud, võid selle kirja ohutult eirata — sinu parool jääb muutmata.",
      }
    : {
        subject: "Password reset — XLmarket.ee",
        h: "Password reset",
        p: "We received a request to reset the password for your XLmarket account. Click the button below to set a new password:",
        btn: "Set new password",
        expiry: "The link is valid for 15 minutes and can be used only once.",
        ignore: "If you didn't request this, you can safely ignore this email — your password will remain unchanged.",
      }

  const safeUrl = escapeHtml(resetUrl)
  const html = emailWrapper(`
    <h1 style="font-size: 22px; color: #111827; margin: 0 0 16px;">${T.h}</h1>
    <p style="color: #4b5563; margin: 0 0 24px; line-height: 1.6;">${T.p}</p>
    <p style="margin: 0 0 24px;">
      <a href="${safeUrl}" style="display: inline-block; background: #f59e0b; color: #ffffff; padding: 13px 28px; text-decoration: none; font-weight: 700; border-radius: 6px;">${T.btn}</a>
    </p>
    <p style="color: #6b7280; font-size: 13px; margin: 0 0 10px;">${T.expiry}</p>
    <p style="color: #9ca3af; font-size: 12px; margin: 0; line-height: 1.6;">${T.ignore}</p>
  `)

  return sendEmail({
    to: email,
    subject: T.subject,
    html,
  })
}

function renderOrderItems(order: OrderData, locale: InvoiceLocale = "et"): string {
  return order.items
    .map(
      (item) =>
        `<tr>
          <td style="padding: 8px 0; border-bottom: 1px solid #f3f4f6;">${escapeHtml(itemTitle(item, locale))}</td>
          <td style="padding: 8px 0; border-bottom: 1px solid #f3f4f6; text-align: center;">${item.quantity}</td>
          <td style="padding: 8px 0; border-bottom: 1px solid #f3f4f6; text-align: right;">${formatPrice(item.unit_price * item.quantity, item.currency_code || order.currency_code, locale)}</td>
        </tr>`
    )
    .join("")
}
