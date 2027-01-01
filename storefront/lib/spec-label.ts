// Spec-siltide ühtlane kuvamine (SSoT). Suur algustäht kõigis keeltes (ET/EN/tulevane RU).
// toLocaleUpperCase katab täpid + kirillitsa. Ülejäänud silt jääb puutumata
// (nt "Mõõdud (K×L×P)" → jääb; "materjal" → "Materjal"). HARD RULE #14: 0 keele-hardcode.
export function capitalizeSpecLabel(label: string): string {
  if (!label) return label
  const trimmed = label.trimStart()
  const lead = label.slice(0, label.length - trimmed.length)
  if (trimmed.length === 0) return label
  return lead + trimmed.charAt(0).toLocaleUpperCase() + trimmed.slice(1)
}
