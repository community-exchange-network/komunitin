import { PrismaPg } from '@prisma/adapter-pg'
import { setTimeout } from 'node:timers/promises'
import { privilegedDb } from '../controller/multitenant'
import { PrismaClient } from '../generated/prisma/client'
import { badConfig } from './error'
import { logger } from './logger'

export function createPrisma() {
  const connectionString = process.env.DATABASE_URL
  if (!connectionString) throw badConfig('DATABASE_URL is required')
  const adapter = new PrismaPg({ connectionString })
  return new PrismaClient({ adapter })
}

/** Wait for the accounting schema before starting the service. */
export async function waitForPrisma(prisma: PrismaClient) {
  const db = privilegedDb(prisma)
  while (true) {
    try {
      await db.value.findFirst({ select: { key: true } })
      return
    } catch (err) {
      logger.warn({ err }, 'Waiting for database, retrying in 1 second')
      await setTimeout(1000)
    }
  }
}
