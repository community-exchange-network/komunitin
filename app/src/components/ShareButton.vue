<template>
  <q-btn
    v-bind="$attrs"
    @click="share"
  >
    <slot />
    <q-dialog
      v-if="!navigatorShare"
      v-model="dialog"
    >
      <q-card>
        <q-card-section>
          <div class="text-title-large">
            {{ t('share') }}
          </div>
        </q-card-section>
        <q-card-section class="q-pt-none">
          <social-network-list
            type="share"
            :url="pageurl"
            :title="title"
            :text="text"
          />
        </q-card-section>
      </q-card>
    </q-dialog>
  </q-btn>
</template>
<script setup lang="ts">
import { computed, ref } from 'vue';
import SocialNetworkList from './SocialNetworkList.vue';
import { useI18n } from 'vue-i18n';

const { t } = useI18n();

const props = defineProps<{
  url?: string,
  title: string,
  text: string
}>()

const dialog = ref(false);
const navigatorShare = typeof navigator.share === 'function';
const pageurl = computed(() => {
  return props.url || window.location.href;
});

const shorten = (text: string, maxLength: number): string => {
  if (text.length <= maxLength) {
    return text;
  }
  return text.substring(0, maxLength - 3) + '...';
}

const share = async () => {
  if (navigatorShare) {
    try {
      await navigator.share({
        title: props.title,
        text: shorten(props.text, 200),
        url: pageurl.value
      });
    } catch (error) {
      // The Web Share API also uses AbortError when no share target is available.
      if (!(error instanceof DOMException && error.name === 'AbortError')) {
        throw error;
      }
    }
  }
  else {
    // display fallback dialog.
    dialog.value = true;
  }
}
</script>
