<template>
  <dialog-form-btn 
    no-wrap
    icon="mail"
    :label="$t('changeEmail')"
    :text="$t('changeEmailText')"
    :valid="!v$.$invalid"
    :submit="changeEmail"
  >
    <template #default>
      <q-input
        v-model="email"
        :label="$t('email')"
        :hint="$t('emailChangeHint')"
        standout
        class="input-standout-light"
        :rules="[() => !v$.email.$invalid || $t('invalidEmail')]"
      />
    </template>
  </dialog-form-btn>
</template>
<script setup lang="ts">
import { ref, watch } from 'vue'
import { useStore } from 'vuex'
import useVuelidate from "@vuelidate/core"
import { required, email as vemail } from "@vuelidate/validators"
import { Notify } from "quasar"
import { useI18n } from 'vue-i18n'

import DialogFormBtn from '../../components/DialogFormBtn.vue';
import { Auth } from '@/plugins/Auth';
import type { User } from '@/store/model';

const props = defineProps<{
  user: User
}>();

const email = ref(props.user.attributes.email)
watch(() => props.user.attributes.email, value => {
  email.value = value
})

const store = useStore()

const v$ = useVuelidate({
  email: {required, vemail}
}, {email})

const { t } = useI18n()
const auth = new Auth()

const changeEmail = async () => {
  await auth.changeEmail(props.user.id, email.value, store.getters.accessToken)
  Notify.create({
    message: t('emailChangeLinkSent', { email: email.value }),
    color: 'positive',
    icon: 'mail'
  })
}
</script>
