import { describe, expect, it, vi } from "vitest"
import { config, mount } from "@vue/test-utils"
import { QInput } from "quasar"
import { quasarPlugin } from "../../../test/vitest/utils/quasar-plugin"
import MemberContactsField from "../MemberContactsField.vue"

config.global.plugins.unshift(quasarPlugin)

vi.mock("vue-i18n", () => ({
  useI18n: () => ({
    t: (key: string) => key
  })
}))

describe("MemberContactsField", () => {
  it("shows all contact fields, prefills saved values, and emits edits", async () => {
    const contacts = [
      { type: "phone", value: "+34 666 77 88 99" },
      { type: "telegram", value: "@example" }
    ]
    const wrapper = mount(MemberContactsField, { props: { modelValue: contacts } })
    const inputs = wrapper.findAllComponents(QInput)
    const inputByLabel = Object.fromEntries(inputs.map(input => [input.props("label"), input]))

    expect(Object.keys(inputByLabel)).toEqual(["phone", "email", "Telegram", "WhatsApp", "website"])
    expect(inputByLabel.phone.props("modelValue")).toBe("+34 666 77 88 99")
    expect(inputByLabel.Telegram.props("modelValue")).toBe("@example")
    expect(inputByLabel.website.props("modelValue")).toBe("")
    expect(inputs.every(input => input.props("clearable"))).toBe(true)
    expect(inputByLabel.email.props("disable")).toBe(true)

    inputByLabel.website.vm.$emit("update:modelValue", "https://example.com")
    const updatedContacts = wrapper.emitted("update:modelValue")?.at(-1)?.[0] as typeof contacts
    expect(updatedContacts).toEqual([
      ...contacts,
      { type: "website", value: "https://example.com" }
    ])
    await wrapper.setProps({ modelValue: updatedContacts })

    inputByLabel.phone.vm.$emit("update:modelValue", "")
    await wrapper.vm.$nextTick()
    expect(wrapper.emitted("update:modelValue")?.at(-1)?.[0]).toEqual([
      contacts[1],
      { type: "website", value: "https://example.com" }
    ])
    wrapper.unmount()
  })
})
