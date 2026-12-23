<template>
  <page-header
    :title="title"
    :back="isIndex ? back : indexPath"
  />
  <q-page-container>
    <q-page class="q-pa-md q-pb-xl" :style-fn="pageStyle">
      <div class="bg-surface rounded-borders shadow-2">
        <slot name="header" />
        <div class="row">
          <div class="col-12 col-md-3" v-if="isIndex || wide">
            <nav class="settings-nav q-pa-sm text-on-surface-medium" :aria-label="title">
              <q-item
                v-for="item in items"
                :key="item.id"
                :to="`${indexPath}/${item.id}`"
                :active="isActive(item.id)"
                active-class="bg-active text-primary-variant"
                class="rounded-borders text-label-large q-pr-sm"
              >
                <q-item-section side>
                  <q-icon :name="item.icon" size="20px" :color="isActive(item.id) ? 'primary' : 'icon'" />
                </q-item-section>
                <q-item-section>{{ item.label }}</q-item-section>
                <q-item-section v-if="!wide" side>
                  <q-icon name="chevron_right" size="20px" color="icon" />
                </q-item-section>
              </q-item>
            </nav>
          </div>
          <q-separator v-if="wide" vertical />
          <div v-show="showSection" class="col relative-position" :class="wide ? 'q-pa-lg' : 'q-pa-md'">
            <router-view v-slot="{ Component }">
              <!-- Keep section drafts across navigation within this settings page. -->
              <keep-alive>
                <component
                  :is="loaded && showSection ? Component : null"
                  :settings-context="settingsContext"
                />
              </keep-alive>
            </router-view>
            <q-inner-loading :showing="!loaded" color="icon" />
            <save-changes :state="changes" v-show="loaded" class="q-pt-xl q-pb-md q-px-sm" />
          </div>
        </div>
      </div>
    </q-page>
  </q-page-container>
</template>

<script setup lang="ts">
import { computed, type ComputedRef } from 'vue'
import { useQuasar } from 'quasar'
import { useRoute } from 'vue-router'
import PageHeader from '@/layouts/PageHeader.vue'
import SaveChanges from '@/components/SaveChanges.vue'
import type { SaveChangesState } from '@/composables/useSaveChanges'

const props = defineProps<{
  title: string
  indexPath: string
  back?: string
  items: { id: string, label: string, icon: string }[]
  settingsContext: { loaded: ComputedRef<boolean>, changes: SaveChangesState }
}>()
const { loaded, changes } = props.settingsContext
const route = useRoute()
const q = useQuasar()
const wide = computed(() => q.screen.gt.sm)
const currentPath = computed(() => route.path.replace(/\/$/, ''))
const isIndex = computed(() => currentPath.value === props.indexPath)
const showSection = computed(() => wide.value || !isIndex.value)
const isActive = (id: string) => isIndex.value
  ? wide.value && id === props.items[0]?.id
  : currentPath.value === `${props.indexPath}/${id}`

// QPage supplies the layout offset, including any banner below the toolbar.
const pageStyle = (offset: number, height: number) => ({
  minHeight: `${height - offset}px`,
  '--page-offset': `${offset}px`
})

</script>

<style lang="scss" scoped>
@media (min-width: $breakpoint-md-min) {
  .settings-nav {
    position: sticky;
    top: calc(var(--page-offset) + #{$space-y-base});
  }
}
</style>
