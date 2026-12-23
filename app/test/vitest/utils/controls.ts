import type { VueWrapper } from '@vue/test-utils'
import { QBtn, QDialog, QExpansionItem, QInput } from 'quasar'
import { assert } from 'vitest'
import ConfirmBtn from '@/components/ConfirmBtn.vue'
import ToggleItem from '@/components/ToggleItem.vue'

type Scope = Pick<VueWrapper, 'findAllComponents'>

function byLabel<T extends { props(key: 'label'): unknown }>(controls: T[], label: string) {
  const control = controls.find(control => control.props('label') === label)
  assert.isDefined(control, `Expected a control labeled "${label}"`)
  return control
}

/** Get a labeled button within a page, component or dialog. */
export const getButton = (scope: Scope, label: string) => byLabel(scope.findAllComponents(QBtn), label)

/** Get the editable element of a labeled text field. */
export const getInput = (scope: Scope, label: string) => byLabel(scope.findAllComponents(QInput), label)
  .get<HTMLInputElement | HTMLTextAreaElement>('input, textarea')

/** Get the switch for a labeled toggle. */
export const getToggle = (scope: Scope, label: string) => byLabel(scope.findAllComponents(ToggleItem), label)
  .get('[role="switch"]')

/** Get the header that expands or collapses a labeled section. */
export const getExpansion = (scope: Scope, label: string) => byLabel(scope.findAllComponents(QExpansionItem), label)
  .get('[aria-expanded]')

/** Open a confirmation dialog and accept the named action. */
export const confirmAction = async (scope: Scope, label: string) => {
  const action = byLabel(scope.findAllComponents(ConfirmBtn), label)
  await action.get('button').trigger('click')
  await getButton(action.getComponent(QDialog), label).trigger('click')
}
