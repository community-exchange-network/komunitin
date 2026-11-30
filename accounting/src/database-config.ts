import 'dotenv/config'
import { badConfig } from './utils/error'

export const databaseUrl = process.env.DATABASE_URL ?? 'postgresql://accounting:accounting@localhost:5432/accounting?schema=public'
if (!databaseUrl) throw badConfig('DATABASE_URL must not be empty')
