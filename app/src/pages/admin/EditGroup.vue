<template>
  <page-header
    :title="$t('editGroup')" 
  />
  <q-page-container class="row justify-center">
    <q-page 
      padding 
      class="q-py-lg q-px-md col-12 col-sm-8 col-md-6 q-mb-xl q-pa-md"
    >
      <div class="q-pa-md bg-surface rounded-borders shadow-2">
        <div class="q-pb-lg">
          <div class="text-title-medium">
            {{ $t('group') }}
          </div>
          <div class="text-on-surface-medium">
            {{ $t('editGroupText') }}
          </div>
        </div>
        <edit-group-form 
          v-if="group && currency"
          op="edit"
          :group="group"
          :contacts="group.attributes.contacts"
          :currency="currency"
          @update:group="saveGroup"
          @update:contacts="saveContacts"
          @update:currency="saveCurrency"
        />
        <save-changes
          :state="changes"
          class="q-mt-lg"
        />
      </div>
    </q-page>
  </q-page-container>
</template>
<script setup lang="ts">
import { useStore } from "vuex";
import EditGroupForm from "./EditGroupForm.vue"
import PageHeader from "@/layouts/PageHeader.vue";
import SaveChanges from "@/components/SaveChanges.vue";
import { computed, watch } from "vue";
import { useSaveChanges } from '@/composables/useSaveChanges'
import type { Contact, Currency, Group } from "@/store/model";

const store = useStore()
const props = defineProps<{
  code: string
}>()

watch(() => props.code, async (code) => {
  await store.dispatch("groups/load", {
    group: code,
    include: "currency"
  })
}, { immediate: true })
type GroupWithCurrency = Group & { currency?: Currency }

const group = computed<GroupWithCurrency | undefined>(() => store.getters["groups/current"])
const currency = computed<Partial<Currency["attributes"]> | undefined>(() => {
  // Currency is stored in the group attributes before the group is approved.
  return group.value?.attributes.status === "pending"
    ? group.value.attributes.meta?.request.currency
    : group.value?.currency?.attributes
})

const changes = useSaveChanges()

const saveGroup = (group: Group) => {
  const { name, description, access, image, address, location } = group.attributes
  return changes.save(async () => {
    return await store.dispatch("groups/update", {
      group: group.attributes.code,
      resource: {
        attributes: {
          name,
          description,
          access,
          image,
          address,
          location
        }
      }
    })
  })
}
const saveContacts = (contacts: Contact[]) => {
  return changes.save(async () => {
    return await store.dispatch("groups/update", {
      group: props.code,
      resource: {
        attributes: {
          contacts
        }
      }
    })
  })
}
const saveCurrency = (currency: Partial<Currency["attributes"]>) => {
  const currentGroup = group.value
  return changes.save(async () => {
    if (currentGroup?.attributes.status === "pending") {
      return await store.dispatch("groups/update", {
        group: props.code,
        resource: {
          attributes: {
            meta: {
              ...currentGroup.attributes.meta,
              request: {
                ...currentGroup.attributes.meta?.request,
                currency
              }
            }
          }
        }
      })
    } else {
      const { name, namePlural, symbol, decimals } = currency
      return await store.dispatch("currencies/update", {
        group: props.code,
        resource: {
          attributes: { name, namePlural, symbol, decimals }
        }
      })
    }
  })
}
</script>
