<template>
  <div class="flex items-center text-on-surface-medium">
    <q-spinner
      v-if="state.status === 'saving'"
      size="24px"
      class="q-mr-sm"
      color="icon"
    />
    <q-icon
      v-else
      :name="state.status === 'error' ? 'error' : 'done'"
      size="24px"
      class="q-mr-sm"
      color="icon"
    />
    <div>
      {{ message }}
      {{ state.retryAt ? $t('retryIn', {seconds}) : '' }}
    </div>
    <q-space />
    <q-btn
      v-if="state.status === 'error'"
      :label="state.retryAt ? $t('retryNow') : $t('refresh')"
      icon="refresh"
      flat
      @click="state.retryAt ? state.retry() : $router.go(0)"
    />
  </div>
</template>
<script setup lang="ts">
import { useTimestamp } from '@vueuse/core'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { SaveChangesState } from '@/composables/useSaveChanges'

const { state } = defineProps<{ state: SaveChangesState }>()
const { t } = useI18n()
const now = useTimestamp()
const seconds = computed(() => Math.max(0, Math.round((state.retryAt - now.value) / 1000)))
const message = computed(() => ({
  idle: t('noChanges'),
  saving: t('savingChanges'),
  saved: t('changesSaved'),
  error: state.retryAt ? t('errorSavingChanges') : t('someChangesNotSaved')
})[state.status])
</script>
