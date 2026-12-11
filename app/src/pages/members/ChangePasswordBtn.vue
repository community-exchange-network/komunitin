<template>
  <dialog-form-btn
    no-wrap
    icon="key"
    :label="$t('changePassword')"
    :text="$t('changePasswordText', { email: user.attributes.email })"
    :submit="sendResetLink"
  />
</template>

<script setup lang="ts">
import { useI18n } from "vue-i18n"
import { Notify } from "quasar"
import { Auth } from "@/plugins/Auth"
import DialogFormBtn from "@/components/DialogFormBtn.vue"
import type { User } from "@/store/model"

const props = defineProps<{
  user: User
}>()

const { t } = useI18n()
const auth = new Auth()

const sendResetLink = async () => {
  await auth.resetPassword(props.user.attributes.email)
  Notify.create({
    message: t('passwordResetLinkSent', { email: props.user.attributes.email }),
    color: 'positive',
    icon: 'mail'
  })
}
</script>
