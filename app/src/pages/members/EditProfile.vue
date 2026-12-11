<template>
  <page-header 
    :title="$t('editProfile')" 
    balance 
    :back="`/groups/${actualCode}/members/${actualMemberCode}`"
  />
  <q-page-container class="row justify-center">
    <q-page class="q-pa-md col-12 col-sm-8 col-lg-6 q-mb-xl">
      <profile-form
        v-if="memberLoaded && member && memberUser"
        :member="member"
        :user="memberUser.user"
        :change-credentials="isSelf || isSuperadmin"
        :debounce="500"
        @update:member="saveMember"
      />
      <save-changes
        :state="changes"
        class="q-mt-lg"
      />
    </q-page>
  </q-page-container>
</template>
<script setup lang="ts">
import PageHeader from "../../layouts/PageHeader.vue"
import ProfileForm from "./ProfileForm.vue"
import SaveChanges from "../../components/SaveChanges.vue"

import { computed } from "vue"
import { useStore } from "vuex"
import { useSaveChanges } from '@/composables/useSaveChanges'
import type { DeepPartial } from "quasar"

import type { Member } from "../../store/model"
import { useEditableMember, useEditableMemberUser } from "@/composables/editableMember"

const props = defineProps<{
  code?: string,
  memberCode?: string
}>()

const { resource: member, update: updateMember, loaded: memberLoaded, isSelf } = useEditableMember(
  () => props.code,
  () => props.memberCode
)
const { resource: memberUser } = useEditableMemberUser(member, isSelf)
// Superadmins can request email and password changes on behalf of the user,
// who still confirms them from their inbox. Assumes one user per member.
const store = useStore()
const isSuperadmin = computed<boolean>(() => store.getters.isSuperadmin)

const actualCode = computed(() => member.value?.group.attributes.code)
const actualMemberCode = computed(() => member.value?.attributes.code)

const changes = useSaveChanges()

const saveMember = async (resource: DeepPartial<Member>) => {
  const fn = () => updateMember({
    attributes: resource.attributes
  })
  await changes.save(fn)
}

</script>
