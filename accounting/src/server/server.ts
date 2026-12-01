import type { Server } from "node:http"
import { logger } from "../utils/logger"
import { closeApp, createApp } from "./app"

export async function startServer() {
  const app = await createApp()
  const port = process.env.PORT || 2025
  const server = await new Promise<Server>((resolve, reject) => {
    const instance = app.listen(port, () => {
      logger.info(`Server is running on http://localhost:${port}`)
      resolve(instance)
    })
    instance.once("error", reject)
  })

  return {
    stop: async () => {
      await new Promise<void>((resolve, reject) => {
        server.close((err) => err ? reject(err) : resolve())
      })
      await closeApp(app)
    },
  }
}
