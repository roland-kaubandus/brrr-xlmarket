import { BRANCHES } from '../branches'

export function buildCategoryContext(): string {
  const header = [
    'POOD: xlmarket.ee — Professional tools & equipment, half the price',
    '',
    'TARNE: 4.99€, 3–15 päeva',
    'TAGASTUS: 14-päevane taganemisõigus (tagastuskulu ostjal)',
    'BRÄND: VEVOR — professionaalsed tööriistad ja seadmed',
    '',
  ]

  const categories = BRANCHES.filter((branch) => branch.categoryHandle !== null)
    .map((branch) => `- ${branch.nameEn} (${branch.name}) → /${branch.slug}`)

  return [...header, ...categories].join('\n')
}
