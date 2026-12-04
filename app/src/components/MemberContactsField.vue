<template>
  <q-input
    v-for="type in contactTypes"
    :key="type"
    :model-value="getContactValue(type)"
    type="text"
    :label="getNetworkLabel(type)"
    standout
    clearable
    :disable="type === 'email'"
    class="input-standout-light q-mb-md"
    @update:model-value="value => updateContact(type, value?.toString() ?? '')"
  >
    <template #prepend>
      <q-avatar size="md">
        <img :src="getNetworkIcon(type)">
      </q-avatar>
    </template>
  </q-input>
</template>
<script setup lang="ts">
import { computed } from "vue"
import { getNetworkIcon, getNetwork, getContactNetworkKeys } from "../utils/social-networks"
import { useI18n } from "vue-i18n"
import type { Contact } from "../store/model"

const props = defineProps<{
  modelValue: Contact[]
}>()

const emit = defineEmits<{
  (e: "update:modelValue", value: Contact[]): void
}>()

const contacts = computed({
  get: () => props.modelValue,
  set: (value) => emit("update:modelValue", value)
})

const contactTypes = getContactNetworkKeys()
const { t } = useI18n()

const getNetworkLabel = (key: string) => {
  const network = getNetwork(key)
  if (!network) {
    return key
  } else if (network.translateLabel) {
    return t(network.label)
  } else {
    return network.label
  }
}

const getContactValue = (type: string) => contacts.value.find(contact => contact.type === type)?.value ?? ""

const updateContact = (type: string, value: string) => {
  const index = contacts.value.findIndex(contact => contact.type === type)
  const existing = contacts.value[index]
  if (existing?.value === value || (!existing && !value)) return

  const updated = [...contacts.value]
  if (!existing) {
    updated.push({ type, value })
  } else if (value) {
    updated[index] = { ...existing, value }
  } else {
    updated.splice(index, 1)
  }
  contacts.value = updated
}
</script>
