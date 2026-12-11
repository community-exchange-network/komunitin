import { vi, afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { VueWrapper } from "@vue/test-utils";
import { mount } from "@vue/test-utils";
import { config } from '@vue/test-utils';
import { quasarPlugin } from "../../../test/vitest/utils/quasar-plugin";

// Install quasar plugin.
config.global.plugins.unshift(quasarPlugin);

vi.mock("vue-i18n", () => ({
  useI18n: () => ({
    t: vi.fn((key: string) => key),
  }),
}));
    
describe("SocialNetworkList", () => {
  const contacts = [
    { type: "phone", value: "+34 666 77 88 99" },
    { type: "email", value: "exhange@easterisland.com" },
    { type: "whatsapp", value: "+34 666 66 66 66" },
    { type: "telegram", value: "@example" },
    { type: "unkonwn", value: "unknown" }
  ];

  let contact: VueWrapper;
  let share: VueWrapper;

  async function checkClick(wrapper: VueWrapper, ref: string, url: string) {
    // Mock window.open function.
    // delete window.open;
    window.open = vi.fn();
    // Click
    wrapper.findComponent({ ref: ref }).trigger("click");
    // Wait for event to be handled.
    await wrapper.vm.$nextTick();
    expect(window.open).toHaveBeenCalledWith(url, "_blank", "noopener");
  }
  
  afterAll(() => {
    vi.resetModules();
  });

  // Montamos el componente con los props necesarios antes de cada test.
  beforeEach(async () => {
    const { default: SocialNetworkList } = await import("../SocialNetworkList.vue");

    contact = mount(SocialNetworkList, {
      props: {
        contacts: contacts,
        type: "contact"
      }
    });

    share = mount(SocialNetworkList, {
      props: {
        type: "share",
        title: "Title",
        text: "Text",
        url: "https://example.com"
      },
    });
  });

  it("Contact html generated", async () => {
    // Test rendering.
    expect(contact.text()).toContain("+34 666 77 88 99");
  });

  it("Contact click", async () => {
    return checkClick(
      contact,
      "phone",
      "tel:" + encodeURIComponent("+34 666 77 88 99")
    );
  });

  it("Share html generated", async () => {
    expect(share.text()).toContain("Twitter");
  });

  it("opens the parsed website address when a slash is missing", async () => {
    await contact.setProps({ contacts: [{ type: "website", value: "https:/example.org" }] })
    const open = vi.spyOn(window, "open").mockReturnValue(null)
    await contact.get('[role="button"]').trigger("click")
    expect(open).toHaveBeenCalledWith("https://example.org/", "_blank", "noopener")
    open.mockRestore()
  })

  it("Share click", async () => {
    return checkClick(
      share,
      "twitter",
      "https://twitter.com/intent/tweet?url=" +
        encodeURIComponent("https://example.com") +
        "&text=Title%0AText"
    );
  });
});
