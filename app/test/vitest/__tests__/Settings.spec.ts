import type { VueWrapper } from "@vue/test-utils"
import { QBtn, QDialog, QInput, QItem, QSelect } from "quasar"
import App from "@/App.vue"
import InputUpdate from "@/components/InputUpdate.vue"
import ToggleItem from "@/components/ToggleItem.vue"
import NfcTagsList from "@/components/NfcTagsList.vue"
import NfcTagInput from "@/components/NfcTagInput.vue"
import NfcTagScanner from "@/components/NfcTagScanner.vue"
import { i18n } from "@/boot/i18n"
import EditSettings from "@/pages/settings/EditSettings.vue"
import AccountSettingsFields from "@/pages/settings/account/AccountSettingsFields.vue"
import server, { seeds } from "@/server"
import {
  getMockPreferencePatchRequests,
  resetMockPreferencePatchRequests,
} from "@/server/SocialServer"
import { mountComponent, waitFor } from "../utils"
import { getToggle } from "../utils/controls"
import { pauseRequests } from "../utils/requests"

describe("Member-user settings", () => {
  let wrapper: VueWrapper

  const settingsPage = () => wrapper.findComponent(EditSettings)
  const notificationToggle = () => settingsPage().findAllComponents(ToggleItem).find(
    item => item.props("label") === i18n.global.t("myAccountNotifications"),
  )
  const groupNotificationToggle = () => settingsPage().findAllComponents(ToggleItem).find(
    item => item.props("label") === i18n.global.t("groupNotifications"),
  )

  beforeAll(async () => {
    seeds()
    server.schema.users.first().update({ language: "ca" })
    wrapper = await mountComponent(App, { login: true })
    await wrapper.vm.$router.push("/home")
    await waitFor(() => wrapper.vm.$store.getters.myMemberUser !== undefined)
    await wrapper.vm.$router.push("/settings")
  })

  afterAll(() => wrapper.unmount())

  beforeEach(() => {
    resetMockPreferencePatchRequests()
  })

  it("initializes account settings from the revalidated resource", async () => {
    await wrapper.vm.$router.push("/home")
    const account = wrapper.vm.$store.getters.myAccount
    await wrapper.vm.$store.dispatch("accounts/load", {
      id: account.id,
      group: wrapper.vm.$store.getters.myMember.group.attributes.code,
      include: "settings,currency,currency.settings",
    })
    expect(wrapper.vm.$store.getters["accounts/current"].settings.attributes.acceptPaymentsAutomatically)
      .toBe(true)
    // Keep the cached value stale so the settings page must wait for server revalidation.
    // Mirage's schema types do not expose registered models.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ;(server.schema as any).accountSettings.findBy({ accountId: account.id }).update({
      acceptPaymentsAutomatically: false,
    })
    await wrapper.vm.$router.push("/settings")
    await waitFor(
      () => settingsPage().findComponent(AccountSettingsFields).exists(),
      true,
      "Revalidated account settings should render",
    )
    const fields = settingsPage().getComponent(AccountSettingsFields)
    expect(getToggle(fields, i18n.global.t("acceptPaymentsAutomatically")).attributes("aria-checked")).toBe("false")
  })

  it("saves account permissions and preferences without replacing other settings", async () => {
    const account = () => wrapper.vm.$store.getters.myAccount
    const fields = settingsPage().getComponent(AccountSettingsFields)
    await getToggle(fields, i18n.global.t('allowSimplePayments')).trigger('click')
    await waitFor(() => account().settings.attributes.allowSimplePayments, true)
    await getToggle(fields, i18n.global.t('hideBalance')).trigger('click')
    await waitFor(() => account().settings.attributes.hideBalance, true)
    expect(account().settings.attributes.allowSimplePayments).toBe(true)
    expect(account().settings.attributes.acceptPaymentsAutomatically).toBe(false)
  })

  it("clears the maximum balance when the admin enters zero", async () => {
    const maximum = settingsPage().findAllComponents(InputUpdate)
      .find(field => field.text().includes(i18n.global.t("maximumBalance")))!
    await maximum.get("input").setValue("0")
    await maximum.get("button").trigger("click")
    await waitFor(() => wrapper.vm.$store.getters["accounts/current"].attributes.maximumBalance, false)
  })

  it("scans a new NFC tag and renames it without a second scan", async () => {
    await waitFor(() => settingsPage().findComponent(NfcTagsList).exists())
    const list = settingsPage().getComponent(NfcTagsList)
    const editor = () => list.findAllComponents(QDialog).find(dialog => dialog.props("modelValue"))
    const save = () => editor().findAllComponents(QBtn)
      .find(button => button.props("label") === i18n.global.t("save")).trigger("click")

    const addTag = list.findAllComponents(QBtn).find(button => button.props("label") === i18n.global.t("addTag"))
    await addTag.trigger("click")
    await editor().getComponent(QInput).get("input").setValue("Wallet")
    await editor().getComponent(NfcTagInput).get("input").trigger("click")
    editor().getComponent(NfcTagScanner).vm.$emit("detected", "24:68:ac:ef")
    await waitFor(() => editor().getComponent(NfcTagInput).props("modelValue"), "24:68:ac:ef")
    const resumeSave = pauseRequests("/settings")
    await save()
    expect(addTag.props("disable")).toBe(true)
    resumeSave()
    await waitFor(() => list.text().includes("Wallet"))

    const wallet = list.findAllComponents(QItem).find(item => item.text().includes("Wallet"))
    await wallet.findAllComponents(QBtn).find(button => button.props("icon") === "edit").trigger("click")
    await editor().getComponent(QInput).get("input").setValue("Keyring")
    await save()
    await waitFor(() => list.text().includes("Keyring"))
    await wrapper.vm.$router.push("/home")
    await wrapper.vm.$router.push("/settings")
    await waitFor(() => settingsPage().text().includes("Keyring"))
  })

  it("loads identity language and patches self preferences through their owners", async () => {
    await waitFor(() => i18n.global.locale.value, "ca", "Login should apply the user language")
    expect(settingsPage().find(".inline-banner").exists()).toBe(true)

    const relationId = wrapper.vm.$store.getters.myMemberUser.id
    const userId = wrapper.vm.$store.getters.myUser.id
    notificationToggle().vm.$emit("update:modelValue", false)

    await waitFor(
      () => server.schema.memberUsers.find(relationId).notifications.myAccount,
      false,
      "Notification settings should patch the current member-user",
      3000,
    )

    const language = settingsPage().findAllComponents(QSelect).find(
      select => select.props("label") === i18n.global.t("language"),
    )
    await language.setValue({ label: "Español", value: "es" })

    await waitFor(
      () => server.schema.users.find(userId).language,
      "es",
      "Language should patch the current user",
      3000,
    )
    expect(getMockPreferencePatchRequests()).toEqual([
      `/social/GRP0/member-users/${relationId}`,
      `/social/users/${userId}`,
    ])
  })

  it("revalidates self preferences before editing them", async () => {
    await wrapper.vm.$router.push("/home")
    const relationId = wrapper.vm.$store.getters.myMemberUser.id
    const group = wrapper.vm.$store.getters.myMember.group.attributes.code
    const relation = server.schema.memberUsers.find(relationId)

    relation.update({
      notifications: { ...relation.notifications, group: true },
    })
    await wrapper.vm.$store.dispatch("member-users/load", { id: relationId, group })

    // Simulate a preference changed by an unsubscribe link or another session.
    relation.update({
      notifications: { ...relation.notifications, group: false },
    })
    await wrapper.vm.$router.push("/settings")
    await waitFor(
      () => groupNotificationToggle()?.props("modelValue"),
      false,
      "Revalidated member-user preferences should render",
    )

    const myAccount = notificationToggle()
    const nextMyAccount = !myAccount?.props("modelValue")
    myAccount?.vm.$emit("update:modelValue", nextMyAccount)
    await waitFor(
      () => server.schema.memberUsers.find(relationId).notifications.myAccount,
      nextMyAccount,
      "Changed preferences should patch the current member-user",
      3000,
    )
    expect(server.schema.memberUsers.find(relationId).notifications.group).toBe(false)
  })

  it("uses the first relation for admin editing and hides identity-only controls", async () => {
    expect(wrapper.vm.$store.getters.isAdmin).toBe(true)
    const currentMemberId = wrapper.vm.$store.getters.myMember.id
    const targetMember = server.schema.members.all().models.find(
      member => member.id !== currentMemberId && member.group.code === "GRP0",
    )
    const firstRelation = server.schema.memberUsers.where({ memberId: targetMember.id }).models
      .sort((left, right) => left.id.localeCompare(right.id))[0]
    firstRelation.update({
      notifications: { ...firstRelation.notifications, myAccount: true },
    })
    const secondUser = server.create("user", { language: "it" })
    const secondRelation = server.create("memberUser", {
      id: "ffffffff-ffff-4fff-8fff-ffffffffffff",
      user: secondUser,
      member: targetMember,
      notifications: { myAccount: true, group: true },
    })

    await wrapper.vm.$router.push(
      `/groups/GRP0/admin/members/${targetMember.code}/settings`,
    )
    await waitFor(() => wrapper.vm.$route.name, "AdminEditSettings")
    await waitFor(
      () => wrapper.vm.$store.getters["member-users/currentList"]?.[0]?.relationships.member.data.id,
      targetMember.id,
      "Target member-user should load",
    )
    await waitFor(() => settingsPage().find(".inline-banner").exists(), false)

    expect(settingsPage().findAllComponents(QSelect).some(
      select => select.props("label") === i18n.global.t("language"),
    )).toBe(false)
    expect(settingsPage().find(".inline-banner").exists()).toBe(false)

    notificationToggle().vm.$emit("update:modelValue", false)
    await waitFor(
      () => server.schema.memberUsers.find(firstRelation.id).notifications.myAccount,
      false,
      "Admin settings should patch the first UUID-sorted relation",
      3000,
    )

    expect(server.schema.memberUsers.find(secondRelation.id).notifications.myAccount).toBe(true)
    expect(getMockPreferencePatchRequests()).toEqual([
      `/social/GRP0/member-users/${firstRelation.id}`,
    ])
  })
})
