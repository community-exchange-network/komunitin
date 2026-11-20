import { onScopeDispose, reactive, ref } from 'vue'
import { useTimeoutFn } from '@vueuse/core'
import KError, { KErrorCode } from '@/KError'
import { handleError } from '@/boot/errors'

type SaveAction = () => Promise<void>

const nonRetryableCodes = new Set<string>([
  KErrorCode.BadRequest,
  KErrorCode.Unauthorized, // The API layer already attempts authentication refresh.
  KErrorCode.Forbidden,
  KErrorCode.NotFound,
  KErrorCode.NotImplemented
])

/** Serialize saves; known permanent errors stop retries. New edits replace failed retries. */
export const useSaveChanges = () => {
  const state = reactive({ status: 'idle' as 'idle' | 'saving' | 'saved' | 'error', retryAt: 0 })
  const retryDelay = ref(1000)
  let pending = Promise.resolve()
  let revision = 0
  let lastAction: SaveAction
  let active = true
  onScopeDispose(() => { active = false })

  const { start, stop } = useTimeoutFn(() => {
    void retry().catch(error => handleError(KError.getKError(error)))
  }, retryDelay, { immediate: false })

  const enqueue = (action: SaveAction) => {
    stop()
    state.retryAt = 0
    lastAction = action
    const current = ++revision
    state.status = 'saving'

    const request = pending.then(async () => {
      try {
        await action()
        if (current === revision) {
          state.status = 'saved'
        }
      } catch (error) {
        // An older failure is still reported, but must never be retried after newer edits.
        if (current === revision) {
          state.status = 'error'
          if (active && !nonRetryableCodes.has(KError.getKError(error).code)) {
            state.retryAt = Date.now() + retryDelay.value
            start()
            retryDelay.value = Math.min(retryDelay.value * 2, 60000)
          }
        }
        throw error
      }
    })
    // Keep the queue moving after a failure without hiding it from the caller.
    pending = request.catch(() => {})
    return request
  }
  const save = (action: SaveAction) => {
    retryDelay.value = 1000
    return enqueue(action)
  }
  const retry = () => enqueue(lastAction)

  return Object.assign(state, { save, retry })
}

export type SaveChangesState = ReturnType<typeof useSaveChanges>
