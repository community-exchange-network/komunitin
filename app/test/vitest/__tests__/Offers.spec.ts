 
import type { VueWrapper } from "@vue/test-utils";
import App from "../../../src/App.vue";
import { mountComponent, requireText, waitFor } from "../utils";
import { pauseRequests } from "../utils/requests"
import { confirmAction } from "../utils/controls"
import { QBtn, QInfiniteScroll, QLinearProgress, QSelect, QItem } from "quasar";
import OfferCard from "../../../src/components/OfferCard.vue";
import FloatingBtn from '@/components/FloatingBtn.vue';
import PageHeader from "../../../src/layouts/PageHeader.vue";
import ApiSerializer from "@/server/ApiSerializer";
import server, { seeds } from "@/server";
import SelectCategory from "@/components/SelectCategory.vue";
import type { Category, Member, Offer } from "@/store/model";
import DeleteOfferBtn from "@/components/DeleteOfferBtn.vue";
import { createPost } from "../utils/posts";

type FullOffer = Offer & { member: Member, category: Category };
type SelectOption = { label: string, value: string };


describe("Offers", () => {
  let wrapper: VueWrapper;
  let offer: FullOffer;

  beforeAll(async () => {
    seeds();
    createPost('offers', 'Newest-offer')
    createPost('offers', 'Expired-offer', { expires: '2000-01-01T00:00:00Z' })
    createPost('offers', 'Hidden-offer', { status: 'hidden' })
    const nonAdmin = server.schema.users.all().models[1]
    // Use urlPath to prevent default init page to fill up the cache.
    wrapper = await mountComponent(App, { login: nonAdmin, urlPath: '/groups/GRP0' });
  });
  afterAll(() => wrapper.unmount());

  const offersPath = '/groups/GRP0/offers'
  const offerCards = () => wrapper.findAllComponents(OfferCard)
  const loadingSpinner = () => wrapper.find('[role="status"][aria-label="Loading..."]')

  it("shows a spinner while loading published offers and lists the newest first", async () => {
    const resumeInitialLoad = pauseRequests('/posts')
    await wrapper.vm.$router.push(offersPath)
    expect(loadingSpinner().isVisible()).toBe(true)
    expect(wrapper.findComponent(QLinearProgress).exists()).toBe(false)
    resumeInitialLoad()
    await waitFor(() => offerCards().length, ApiSerializer.DEFAULT_PAGE_SIZE)
    await waitFor(() => loadingSpinner().exists(), false)
    await waitFor(() => wrapper.getComponent(PageHeader).props('loading'), false)

    const resumeNextPage = pauseRequests('/posts')
    wrapper.getComponent(QInfiniteScroll).vm.trigger()
    await wrapper.vm.$nextTick()
    expect(loadingSpinner().isVisible()).toBe(true)
    expect(wrapper.getComponent(PageHeader).props('loading')).toBe(false)
    expect(offerCards()).toHaveLength(ApiSerializer.DEFAULT_PAGE_SIZE)
    resumeNextPage()
    await waitFor(() => offerCards().length, 31)

    const cards = offerCards()
    offer = cards[0].props("offer") as FullOffer;
    expect(offer.attributes.code).toBe('Newest-offer')
    const codes = cards.map(card => card.props('offer').attributes.code)
    expect(codes).not.toContain('Expired-offer')
    expect(codes).not.toContain('Hidden-offer')
    expect(cards.some(card => card.text().includes("accessibility_new"))).toBe(true)
  })

  it("refreshes the first cached page on revisit and the second page on scroll", async () => {
    await wrapper.vm.$router.push('/groups/GRP0')
    await wrapper.vm.$router.push(offersPath)
    await waitFor(() => offerCards().length, ApiSerializer.DEFAULT_PAGE_SIZE)
    await waitFor(() => loadingSpinner().exists() || wrapper.getComponent(PageHeader).props('loading'), false)
    wrapper.getComponent(QInfiniteScroll).vm.trigger()
    await waitFor(() => offerCards().length, 31)
    await waitFor(() => loadingSpinner().exists(), false)

    const secondPageOffer = offerCards()[ApiSerializer.DEFAULT_PAGE_SIZE].props('offer')
    const title = 'Updated offer on page two'
    server.schema.find('post', secondPageOffer.id).update({ title })
    await wrapper.vm.$router.push('/groups/GRP0/needs')
    const resumeRefresh = pauseRequests('/posts')
    await wrapper.vm.$router.push(offersPath)
    expect(offerCards()).toHaveLength(ApiSerializer.DEFAULT_PAGE_SIZE)
    expect(loadingSpinner().exists()).toBe(false)
    expect(wrapper.findComponent(QLinearProgress).exists()).toBe(false)
    await waitFor(() => wrapper.findComponent(QLinearProgress).exists(), true, 'Slow refresh should show the header bar')
    expect(wrapper.getComponent(QLinearProgress).classes()).toContain('absolute-bottom')
    expect(offerCards()).toHaveLength(ApiSerializer.DEFAULT_PAGE_SIZE)
    expect(loadingSpinner().exists()).toBe(false)
    resumeRefresh()
    await waitFor(() => wrapper.findComponent(QLinearProgress).exists(), false, 'Refresh bar should disappear when finished')
    expect(offerCards()).toHaveLength(ApiSerializer.DEFAULT_PAGE_SIZE)

    wrapper.getComponent(QInfiniteScroll).vm.trigger()
    await waitFor(() => offerCards().some(card => card.text().includes(title)), true)
  })

  it("searches offers and resumes pagination when the search is cleared", async () => {
    // The user interaction is already tested in PageHeader unit test,
    // here just emit the search event.
    wrapper.getComponent(PageHeader).vm.$emit("search","pants");
    await wrapper.vm.$nextTick();
    expect(wrapper.findAllComponents(OfferCard).length).toBe(0);
    expect(wrapper.get('[role="status"][aria-label="Loading..."]').isVisible()).toBe(true);
    // found 2 results!
    await waitFor(() => wrapper.findAllComponents(OfferCard).length, 2, "Should find 2 offers matching 'pants'");

    wrapper.getComponent(PageHeader).vm.$emit('search', '')
    await waitFor(() => offerCards().length, ApiSerializer.DEFAULT_PAGE_SIZE)
    await waitFor(() => wrapper.getComponent(PageHeader).props('loading'), false)
    wrapper.getComponent(QInfiniteScroll).vm.trigger()
    await waitFor(() => offerCards().length, 31)
  })

  it ("renders a cached offer while revalidating", async() => {
    const cachedOffer = wrapper.vm.$store.state.offers.resources[offer.id]
    await wrapper.vm.$router.push(`/groups/GRP0/offers/${offer.attributes.code}`);
    const title = requireText(offer.attributes.title, "Offer title");
    expect(wrapper.text()).toContain(title);
    await waitFor(
      () => wrapper.vm.$store.state.offers.resources[offer.id] !== cachedOffer,
      true,
      "Offer should be revalidated"
    )
    await waitFor(() => wrapper.text().includes(title), true, "Offer page should load");
    expect(wrapper.find(`a[href="/groups/GRP0/offers/${offer.attributes.code}/edit"]`).exists()).toBe(false)
    const text = wrapper.text();
    expect(text).toContain(title);
    expect(text).toContain(requireText(offer.member.attributes.name, "Offer member name"));
    expect(text).toContain(requireText(offer.category.attributes.name, "Offer category name"));
    // The date is generated with faker.date.recent() so it could be "today" or "yesterday"
    // depending on when the test runs (especially around midnight boundaries).
    expect(text).toMatch(/Updated (yesterday|today)/);
  })

  it('reloads when the offer code changes', async () => {
    const anotherOffer = Object.values(wrapper.vm.$store.state.offers.resources)
      .find(candidate => candidate.id !== offer.id) as FullOffer
    const title = requireText(anotherOffer.attributes.title, 'Second offer title')

    await wrapper.vm.$router.push(`/groups/GRP0/offers/${anotherOffer.attributes.code}`)

    await waitFor(() => wrapper.text().includes(title), true, 'Second offer page should load')
    expect(wrapper.vm.$store.getters['offers/current'].id).toBe(anotherOffer.id)
  })

  it('keeps a new offer draft on the same path and clears it when switching communities', async () => {
    const router = wrapper.vm.$router
    const title = () => wrapper.get<HTMLInputElement>("[name='title']")
    await router.push('/groups/GRP0/offers/new')
    await title().setValue('Community gardening')
    await router.push('/groups/GRP0/offers/new?from=marketplace#form')
    expect(title().element.value).toBe('Community gardening')

    await router.push('/groups/GRP1/offers/new')
    expect(title().element.value).toBe('')
  })

  it ("creates an offer", async() => {
    await wrapper.vm.$router.push("/groups/GRP0/offers/new")
    await waitFor(() => wrapper.text().includes("Preview"), true, "New offer form should load");

    const select = wrapper.getComponent(SelectCategory).getComponent(QSelect)
    await waitFor(() => (select.props("options") as unknown[])?.length > 0, true, "Categories should load");
    await select.trigger("click");
    await waitFor(() => select.findAllComponents(QItem).length > 0, true, "Category dropdown should open");
    const menu = select.findAllComponents(QItem);
    const selectedCategory = (select.props("options") as SelectOption[])[1];
    const selectedCategoryName = requireText(selectedCategory.label, "Selected category name");
    await menu[1].trigger("click");
    await waitFor(() => select.props("modelValue")?.value, selectedCategory.value, "Category should be selected");

    await wrapper.get("[name='title']").setValue("The Offer")
    await wrapper.get("[name='description']").setValue("This offer is a mirage.")
    await wrapper.get("[name='price']").setValue("10")

    await wrapper.get("[type='submit']").trigger("click");
    await waitFor(() => wrapper.vm.$route.path, "/groups/GRP0/offers/The-Offer/preview");
    await waitFor(() => wrapper.text().includes("This offer is a mirage."), true, "Offer preview should show");
    const text = wrapper.text();
    expect(text).toContain("This offer is a mirage.");
    expect(text).toContain("Updated today");
    expect(text).toContain(selectedCategoryName);

    const memberPath = `/groups/GRP0/members/${wrapper.vm.$store.getters.myMember.attributes.code}`
    await wrapper.vm.$router.push(`${memberPath}/offers`)
    await waitFor(
      () => wrapper.findAllComponents(OfferCard).some(card => card.text().includes("The Offer")),
      true,
      "Draft offer should appear on the member offers page"
    )
    const draftCard = wrapper.findAllComponents(OfferCard)
      .find(card => card.text().includes("The Offer"))
    expect(draftCard?.text()).toContain("Draft")
    await draftCard?.trigger("click")
    await waitFor(() => wrapper.vm.$route.path, "/groups/GRP0/offers/The-Offer/preview")

    await wrapper.getComponent(FloatingBtn).getComponent(QBtn).trigger('click');
    await waitFor(() => wrapper.vm.$route.path, `${memberPath}/offers`);
    await waitFor(() => wrapper.findAllComponents(OfferCard).some(card => card.text().includes('The Offer')), true)
    const publishedCard = wrapper.findAllComponents(OfferCard).find(card => card.text().includes('The Offer'))
    expect(publishedCard.text()).not.toContain('Draft')
    await publishedCard.trigger('click')
    await waitFor(() => wrapper.vm.$route.path, '/groups/GRP0/offers/The-Offer')
    await waitFor(() => wrapper.text().includes("The Offer"), true, "Offer page should show");
    expect(wrapper.text()).toContain("$10.00");
    expect(wrapper.find('a[href="/groups/GRP0/offers/The-Offer/edit"]').exists()).toBe(true)
  })

  it('deletes an offer without rendering the removed resource', async () => {
    const offerId = wrapper.vm.$store.getters['offers/current'].id
    await confirmAction(wrapper.getComponent(DeleteOfferBtn), "Delete")

    await waitFor(() => wrapper.vm.$route.path, '/groups/GRP0/offers')
    expect(wrapper.vm.$store.getters['offers/one'](offerId)).toBeNull()
    expect(document.body.textContent).not.toContain('Unknown user interface error')
  })

  it('shows 404 when editing a non-existing offer', async () => {
    await wrapper.vm.$router.push('/groups/GRP0/offers/missing/edit')
    await waitFor(() => wrapper.text().includes('Sorry, nothing here...'), true)
    expect(wrapper.find("[name='title']").exists()).toBe(false)
  })

  it('shows 404 when editing an offer without permission', async () => {
    await wrapper.vm.$router.push('/groups/GRP0/offers')
    await waitFor(() => wrapper.findAllComponents(OfferCard).length > 0, true)
    expect(wrapper.vm.$store.getters.isAdmin).toBe(false)
    const anotherOffer = wrapper.findAllComponents(OfferCard)
      .find(card => card.props('offer').member.id !== wrapper.vm.$store.getters.myMember.id)
      .props('offer') as FullOffer

    await wrapper.vm.$router.push(`/groups/GRP0/offers/${anotherOffer.attributes.code}/edit`)
    await waitFor(() => wrapper.text().includes('Sorry, nothing here...'), true)
    expect(wrapper.find("[name='title']").exists()).toBe(false)
  })

  it('shows an offer without category or expiration', async () => {
    createPost('offers', 'Ongoing-offer', { expires: null }).update({ category: null })
    await wrapper.vm.$router.push('/groups/GRP0/offers')
    await waitFor(() => wrapper.text().includes('Ongoing-offer'), true)
    const card = wrapper.findAllComponents(OfferCard).find(card => card.text().includes('Ongoing-offer'))
    expect(card.text()).toContain('local_offer')
    expect(card.text()).not.toContain('Expired')
    expect(card.classes()).not.toContain('muted')

    await card.trigger('click')
    await waitFor(() => wrapper.vm.$route.path, '/groups/GRP0/offers/Ongoing-offer')
    await waitFor(() => wrapper.text().includes('Ongoing-offer'), true)
    expect(wrapper.text()).toContain('local_offer')
    expect(wrapper.text()).not.toContain('Expires')
  })

});
