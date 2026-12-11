<template>
  <contact-input
    v-for="(network, type) in contactNetworks"
    :key="type"
    :network="network"
    :model-value="contacts.find(contact => contact.type === type)?.value ?? null"
    @update:model-value="updateContact(type, $event)"
  />
</template>
<script setup lang="ts">
import ContactInput from "./ContactInput.vue"
import type { Contact } from "../store/model"
import { contactNetworks } from "../utils/social-networks"

const contacts = defineModel<Contact[]>({ required: true })

function updateContact(type: string, value: string | null) {
  const updated = [...contacts.value]
  const index = updated.findIndex(contact => contact.type === type)

  if (index === -1) {
    if (!value) return
    updated.push({ type, value })
  } else if (value) {
    updated[index] = { ...updated[index], value }
  } else {
    updated.splice(index, 1)
  }
  contacts.value = updated
}
</script>
