import { startServer } from "./server/server"
import { logger } from "./utils/logger"

const main = async () => {
  const { stop } = await startServer()

  const shutdown = async (signal: string) => {
    logger.info(`Received ${signal}, shutting down...`)
    await stop()
    process.exit(0)
  }

  process.on("SIGTERM", () => shutdown("SIGTERM"))
  process.on("SIGINT", () => shutdown("SIGINT"))
}

main().catch((err) => {
  logger.error(err)
  process.exit(1)
})
