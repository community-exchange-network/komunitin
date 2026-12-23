import { Prisma } from '../generated/prisma/client'
import { sqlOr } from './query'

export type SearchSource = Prisma.Sql | Prisma.Sql[]

export type TrigramSearch = {
  where: Prisma.Sql
  sort?: Prisma.Sql
}

export const normalizeSearchInput = (value: string | string[] | undefined): string | undefined => {
  const raw = Array.isArray(value) ? value.join(' ') : value
  if (!raw) {
    return undefined
  }

  const normalized = raw
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\p{P}\p{S}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()

  return normalized.length > 0 ? normalized : undefined
}

export const buildTrigramSearch = (
  searchSource: SearchSource,
  queryText: string | string[] | undefined,
): TrigramSearch | null => {
  const input = normalizeSearchInput(queryText)
  if (!input) {
    return null
  }

  const query = Prisma.sql`normalize_search_text(${input})`
  const columns = Array.isArray(searchSource) ? searchSource : [searchSource]
  const contains = sqlOr(columns.map(column => Prisma.sql`${column} LIKE '%' || ${query} || '%'`))

  // Short fragments have no complete trigram. Keep the collection's usual order.
  if (input.length < 3) {
    return { where: contains }
  }

  const fuzzy = sqlOr(columns.map(column => Prisma.sql`${column} %> ${query}`))
  const scores = columns.map(column => Prisma.sql`word_similarity(${query}, ${column})`)
  return {
    where: sqlOr([contains, fuzzy]),
    sort: Prisma.sql`GREATEST(${Prisma.join(scores)}) DESC`
  }
}
