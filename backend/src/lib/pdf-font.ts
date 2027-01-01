import { existsSync } from "fs"
import { resolve } from "path"

// PDF-fondid SSoT (HARD #5: üks moodul, kõik 3 kutsujat — invoice-pdf / credit-note-pdf /
// withdrawal-form-pdf). Noto Sans (OFL) = Latin Extended + kürillits → katab ET/EN/RU + LV/LT/PL
// nimed (ā ē ė š ł ż ő č), €, №, tüpograafilised jutumärgid/mõttekriipsud. ÜKS font KÕIGILE keeltele
// — keelepõhist fondi-erandit EI OLE (HARD #14: keel = profiil + tõlked, 0 koodi-haru).
//
// Miks: endine pdfkit standard-font Helvetica = WinAnsi/Latin-1 + sanitize \xFF-clamp asendas iga
// kodeeringu-välise märgi "?"-ga → rikkus LV/LT/PL/RU nimed JUBA täna ET-arvetel (mitte ainult
// RU-tuleviku probleem). Embed-TTF-iga pdfkit EI viska puuduva glüüfi peal viga (kasutab .notdef),
// seega clamp pole enam vajalik.
//
// Fondi-failid: backend/src/lib/fonts/NotoSans-*.ttf (git-committed). `medusa build` viskab mitte-TS
// asset'id .medusa/server'ist ära → Dockerfile vajab eksplitsiitset COPY-rida (sama muster kui
// filter-profiles.yaml / pricing-rules.generated.yaml). Konteineri-failide olemasolu = deploy-värav.

const FACES: Record<string, string> = {
  Noto: "NotoSans-Regular.ttf",
  "Noto-Bold": "NotoSans-Bold.ttf",
  "Noto-Italic": "NotoSans-Italic.ttf",
  "Noto-BoldItalic": "NotoSans-BoldItalic.ttf",
}

// Fondi-kataloog: sama robustne kandidaat-loend kui pricing-invert.ts (konteiner cwd=/app vs
// host-repo-juur vs absoluut).
function fontPath(file: string): string {
  const candidates = [
    resolve(process.cwd(), "src/lib/fonts", file), // konteiner: /app/src/lib/fonts/
    resolve(process.cwd(), "backend/src/lib/fonts", file), // host repo-juur
    `/app/src/lib/fonts/${file}`, // absoluut konteineris
  ]
  for (const c of candidates) if (existsSync(c)) return c
  throw new Error(`PDF-font puudub: ${file} (otsitud: ${candidates.join(", ")})`)
}

// Registreeri kõik 4 Noto-lõiget doc'i. Kutsu KOHE peale `new PDFDocument(...)`. Nimed
// (Noto / Noto-Bold / Noto-Italic / Noto-BoldItalic) asendavad Helvetica-variandid generaatorites.
export function registerPdfFonts(doc: PDFKit.PDFDocument): void {
  for (const name of Object.keys(FACES)) {
    doc.registerFont(name, fontPath(FACES[name]))
  }
}

// Minimaalne puhastus: Noto katab kogu EL + kürillitsa → EI clamp'i Latin-1-le, EI "?"-asendust.
// Ainult: eksootilised tühikud → tavatühik (küljenduse-ohutus) + nähtamatud format/juht-märgid välja
// (need võivad PDF-teksti laiuse-arvutust rikkuda, glüüfi ei anna).
export function sanitizePdf(s: string | undefined | null): string {
  if (!s) return ""
  return String(s)
    .replace(/[\u00A0\u2007\u2008\u2009\u200A\u202F]/g, " ") // eksootilised tühikud → tavatühik
    .replace(/[\u200B-\u200F\u202A-\u202E\u2060\uFEFF]/g, "") // zero-width / suuna-format-märgid välja
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g, "") // C0/C1 juht-märgid (v.a \t\n\r)
}
