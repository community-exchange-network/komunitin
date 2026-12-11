import type { VueWrapper } from "@vue/test-utils";
import server, { seeds } from "@/server";
import App from "../../../src/App.vue";
import { mountComponent, waitFor } from "../utils";
import { Notify, QBtn, QCard, QDialog } from "quasar";
import { getMockPasswordResetToken } from "@/server/AuthServer";
import PasswordField from "@/components/PasswordField.vue";
import ChangeEmailBtn from "@/pages/members/ChangeEmailBtn.vue";
import ChangePasswordBtn from "@/pages/members/ChangePasswordBtn.vue";
import { config } from "@/utils/config";

describe("logged in", () => {
  let wrapper: VueWrapper;

  beforeAll(async () => {
    seeds();
    wrapper = await mountComponent(App, { login: true });
  });
  afterAll(() => wrapper.unmount());

  it.each(['/', '/login'])("redirects from %s when logged in", async (path) => {
    const router = wrapper.vm.$router;
    await router.isReady();
    // Router guards are installed after router has its initial push in test environment. 
    // Leave the initial root route so navigating back executes the guard.
    await router.push('/home')
    await router.push(path)
    await waitFor(() => wrapper.vm.$route.path, "/home");
    expect(wrapper.vm.$route.path).toBe("/home");
    
    const text = wrapper.text();
    // Page title
    expect(text).toContain("Home");
    // Group name
    expect(text).toContain("Group 0");
  })

  it('honors the redirect query on the root page', async () => {
    await wrapper.vm.$router.push('/?redirect=/settings');
    await waitFor(() => wrapper.vm.$route.path, '/settings');
  });

  it("emails a password reset link and signs out after choosing the new password", async () => {
    await wrapper.vm.$router.push("/profile")
    await waitFor(() => wrapper.findComponent(ChangePasswordBtn).exists(), true)
    const email = wrapper.vm.$store.getters.myUser.attributes.email
    const control = wrapper.getComponent(ChangePasswordBtn)
    const fetchSpy = vi.spyOn(globalThis, "fetch")
    vi.mocked(Notify.create).mockClear()
    try {
      expect(control.findComponent(PasswordField).exists()).toBe(false)
      await control.getComponent(QBtn).trigger("click")
      const dialog = control.getComponent(QDialog)
      await waitFor(() => dialog.findComponent(QCard).exists(), true)
      const card = dialog.getComponent(QCard)
      expect(card.text()).toContain(`We will email a link to choose a new password to ${email}.`)
      expect(fetchSpy.mock.calls.some(([url]) => String(url).endsWith("/reset-password"))).toBe(false)
      expect(Notify.create).not.toHaveBeenCalled()
      const confirm = card.get("button[type='submit']")
      expect(confirm.attributes("disabled")).toBeUndefined()
      await confirm.trigger("click")
      await waitFor(() => vi.mocked(Notify.create).mock.calls.length, 1)
      await waitFor(() => dialog.props("modelValue"), false)
      expect(Notify.create).toHaveBeenCalledWith({
        message: `We have sent a link to choose a new password to ${email}.`,
        color: 'positive',
        icon: 'mail'
      })
      expect(wrapper.vm.$store.getters.isLoggedIn).toBe(true)
      const resetRequest = fetchSpy.mock.calls.find(([url]) => String(url).endsWith("/reset-password"))
      expect(JSON.parse(resetRequest?.[1]?.body as string)).toEqual({ email })
      const token = getMockPasswordResetToken(email)
      expect(token).toBeDefined()
      await wrapper.vm.$router.push({ path: "/set-password", query: { token } })
      await waitFor(() => wrapper.find("button[type='submit']").exists(), true)
      await wrapper.getComponent(PasswordField).get("input").setValue("new-password")
      await wrapper.get("button[type='submit']").trigger("click")
      await waitFor(() => wrapper.vm.$route.path, "/login-mail")
      expect(wrapper.vm.$store.getters.isLoggedIn).toBe(false)
      const changeRequest = fetchSpy.mock.calls.find(([url]) => String(url).endsWith("/change-password"))
      expect(JSON.parse(changeRequest?.[1]?.body as string)).toEqual({ token, password: "new-password" })
      expect(fetchSpy.mock.calls.some(([url]) => String(url).endsWith("/change-password/authenticated"))).toBe(false)

      // A consumed email link cannot change the password again.
      await wrapper.vm.$router.push({ path: "/set-password", query: { token } })
      await wrapper.getComponent(PasswordField).get("input").setValue("another-password")
      await wrapper.get("button[type='submit']").trigger("click")
      await waitFor(() => wrapper.text().includes("invalid or has expired"), true)
      expect(wrapper.find("button[type='submit']").exists()).toBe(false)
      expect(wrapper.find("a[href='/forgot-password']").exists()).toBe(true)
    } finally {
      fetchSpy.mockRestore()
    }
    await wrapper.vm.$store.dispatch("login", { email, password: "new-password" })
    await wrapper.vm.$router.push("/home")
  })

  it("initializes the profile with the revalidated member", async () => {
    await wrapper.vm.$router.push("/home")
    const member = wrapper.vm.$store.getters.myMember
    const name = `${member.attributes.name} refreshed`
    // Mirage's schema types do not expose registered models.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ;(server.schema as any).members.find(member.id).update({ name })

    await wrapper.vm.$router.push("/profile")
    await waitFor(
      () => {
        const input = wrapper.find<HTMLInputElement>("input[name='name']")
        return input.exists() ? input.element.value : undefined
      },
      name,
      "Profile form should use the revalidated member"
    )
  });

  it("reactively updates the profile after posting the Social user", async () => {
    await wrapper.vm.$router.push("/profile");
    await waitFor(() => wrapper.text().includes("Edit profile"), true, "Profile form should load");
    await wrapper.vm.$store.dispatch("users/create", {
      resource: {
        type: "users",
        attributes: { email: "updated@example.com" }
      }
    });

    await waitFor(
      () => wrapper.get<HTMLInputElement>("input[name='email']").element.value,
      "updated@example.com",
      "Profile email should react to the updated Social user"
    );
  });

  it("shows the email but hides credential controls when editing another member", async () => {
    await wrapper.vm.$router.push("/profile");
    await waitFor(() => wrapper.find("input[name='email']").exists(), true, "Self identity controls should load");
    expect(wrapper.findComponent(ChangeEmailBtn).exists()).toBe(true);
    expect(wrapper.findComponent(ChangePasswordBtn).exists()).toBe(true);

    const currentMemberId = wrapper.vm.$store.getters.myMember.id;
    type MockMember = { id: string, code: string, name: string, group: { code: string } };
    const schema = server.schema as unknown as { members: { all(): { models: MockMember[] } } };
    const targetMember = schema.members.all().models.find(
      member => member.id !== currentMemberId && member.group.code === "GRP0"
    );
    if (!targetMember) throw new Error("Admin target member not found");
    const targetRelation = server.schema.memberUsers.findBy({ memberId: targetMember.id });
    const targetEmail = targetRelation.user.email;
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    try {
      await wrapper.vm.$router.push(`/groups/GRP0/admin/members/${targetMember.code}/profile`);
      await waitFor(
        () => {
          const input = wrapper.find<HTMLInputElement>("input[name='name']")
          return input.exists() ? input.element.value : undefined
        },
        targetMember.name,
        "Admin target profile should load"
      );

      await waitFor(
        () => wrapper.get<HTMLInputElement>("input[name='email']").element.value,
        targetEmail,
        "Admin target email should load"
      );
      expect(wrapper.findComponent(ChangeEmailBtn).exists()).toBe(false);
      expect(wrapper.findComponent(ChangePasswordBtn).exists()).toBe(false);

      const identityRequests = fetchSpy.mock.calls
        .map(([url]) => new URL(url.toString()))
        .filter(url => url.pathname.includes("/member-users") || url.pathname.startsWith("/social/users"));
      expect(identityRequests).toHaveLength(1);
      expect(identityRequests[0].searchParams.get("include")).toBe("user");
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it("updates the Social email at the first login after confirming it signed out", async () => {
    const userId = wrapper.vm.$store.getters.myUser.id
    await wrapper.vm.$store.dispatch("logout")
    const response = await fetch(`${config.AUTH_URL}/action-token`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        purpose: "emailChange",
        userId,
        email: "confirmed@example.com"
      })
    });
    const { token } = await response.json();

    await wrapper.vm.$router.push({ path: "/confirm-email", query: { token } });
    expect(wrapper.vm.$store.getters["users/one"](userId).attributes.email).not.toBe("confirmed@example.com")
    await wrapper.get("#confirm-email").trigger("click")
    await waitFor(
      () => wrapper.text().includes("Your email has been confirmed"),
      true,
      "Email confirmation should succeed"
    );
    expect(wrapper.vm.$route.path).toBe("/login-mail")
    expect(wrapper.vm.$store.getters["users/one"](userId).attributes.email).not.toBe("confirmed@example.com")

    await wrapper.get("input[type='email']").setValue(" Confirmed@Example.com")
    await wrapper.get("input[type='password']").setValue("password")
    await wrapper.get("button[type='submit']").trigger("click")
    await waitFor(() => wrapper.vm.$store.getters.myUser?.attributes.email, "confirmed@example.com")
  });
});
