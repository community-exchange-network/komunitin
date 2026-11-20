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
        :email="email"
        :change-credentials="isSelf"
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
const email = computed(() => memberUser.value?.user.attributes.email)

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
