/**
 * Ambient-deklaratsioon js-yaml-ile — @types/js-yaml ei ole paigaldatud, aga
 * js-yaml ISE on konteineris olemas (runtime OK). Katab AINULT kasutatava
 * `load`-pinna (pricing-invert.ts + supplier-info.ts). Väldib @types-sõltuvuse lisamist.
 */
declare module "js-yaml" {
  export function load(input: string, options?: unknown): unknown
  export function loadAll(input: string, iterator?: unknown, options?: unknown): unknown
  export function dump(obj: unknown, options?: unknown): string
  const _default: {
    load: typeof load
    loadAll: typeof loadAll
    dump: typeof dump
  }
  export default _default
}
