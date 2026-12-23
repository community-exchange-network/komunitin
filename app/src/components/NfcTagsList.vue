<template>
  <q-list>
    <div v-if="!tags.length" class="q-py-md text-on-surface">
      {{ $t('noTags') }}
    </div>
    <q-item v-for="tag in tags" :key="tag.id">
      <q-item-section avatar>
        <q-icon name="nfc" color="icon" />
      </q-item-section>
      <q-item-section>
        <q-item-label>{{ tag.name }}</q-item-label>
        <q-item-label v-if="tag.updated" caption>
          {{ $formatDate(tag.updated) }}
        </q-item-label>
      </q-item-section>
      <q-item-section side>
        <div class="row justify-end">
          <q-btn
            flat
            dense
            round
            icon="edit"
            :disable="disable"
            @click="openTagDialog(tag)"
          />
          <delete-btn
            :disable="disable"
            @confirm="deleteTag(tag)"
          >
            {{ $t('deleteNFCTagConfirmation', { name: tag.name }) }}
          </delete-btn>
        </div>
      </q-item-section>
    </q-item>
  </q-list>
  <div class="row justify-end q-mt-md">
    <q-btn
      flat
      color="primary"
      :label="$t('addTag')"
      :disable="disable"
      @click="openTagDialog()"
    />
  </div>
  <q-dialog v-model="showDialog">
    <q-card>
      <q-card-section>
        <div class="flex justify-between">
          <div class="text-title-large">
            {{ editingId ? $t('editTag') : $t('addTag') }}
          </div>
          <q-btn
            flat
            round
            icon="close"
            style="margin-top: -8px; margin-right: -8px;"
            @click="showDialog = false"
          />
        </div>
      </q-card-section>
      <q-card-section class="q-gutter-y-md">
        <q-input
          v-model="tagName"
          :label="$t('name')"
          standout
          class="input-standout-light"
        />
        <nfc-tag-input
          v-model="tagValue"
          :label="$t('nfcTag')"
          :hint="$t('nfcTagHint')"
          standout
          class="input-standout-light"
        />
      </q-card-section>
      <q-card-section align="right">
        <q-btn
          unelevated
          color="primary"
          :label="$t('save')"
          :disable="disable || saveDisabled"
          @click="saveTag"
        />
      </q-card-section>
    </q-card>
  </q-dialog>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import DeleteBtn from './DeleteBtn.vue'
import NfcTagInput from './NfcTagInput.vue'
import type { AccountTag } from '@/store/model'

defineProps<{ disable?: boolean }>()
const tags = defineModel<AccountTag[]>({ required: true })
const showDialog = ref(false)
const editingId = ref<string>()
const tagName = ref('')
const tagValue = ref('')
const saveDisabled = computed(() => !tagName.value || (!editingId.value && !tagValue.value))

const deleteTag = (tag: AccountTag) => {
  tags.value = tags.value.filter(item => item.id !== tag.id)
}

const openTagDialog = (tag?: AccountTag) => {
  editingId.value = tag?.id
  tagName.value = tag?.name ?? ''
  tagValue.value = ''
  showDialog.value = true
}

const saveTag = () => {
  const tag = { id: editingId.value, name: tagName.value, value: tagValue.value || undefined }
  tags.value = tag.id
    ? tags.value.map(item => item.id === tag.id ? tag : item)
    : [...tags.value, tag]
  showDialog.value = false
}
</script>
