<template>
  <q-input
    :model-value="text"
    :label="network.translateLabel ? t(network.label) : network.label"
    :rules="[rule]"
    lazy-rules
    hide-bottom-space
    standout
    clearable
    class="input-standout-light q-mb-md"
    @update:model-value="onInput"
  >
    <template #prepend>
      <q-avatar size="md">
        <img :src="network.icon">
      </q-avatar>
    </template>
  </q-input>
</template>
<script setup lang="ts">
import { ref, watch } from "vue"
import { useI18n } from "vue-i18n"
import type { SocialNetworkEntry } from "../utils/social-networks"

const props = defineProps<{
  modelValue: string | null
  network: SocialNetworkEntry
}>()
const emit = defineEmits<{
  "update:modelValue": [value: string | null]
}>()

const { t } = useI18n()
const { validate } = props.network
const rule = (value: string | null) => !value || !validate || validate(value) || t('invalidValue')

const text = ref(props.modelValue)
watch(() => props.modelValue, value => { text.value = value })

function onInput(value: string | number | null) {
  text.value = value === null ? null : String(value)
  if (text.value !== props.modelValue && rule(text.value) === true) {
    emit("update:modelValue", text.value)
  }
}
</script>
