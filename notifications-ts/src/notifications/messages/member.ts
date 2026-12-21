import { Member, Need, Offer } from "../../clients/komunitin/types";
import { formatAmount, getTimeAgoParams } from "../../utils/format";
import { EnrichedMemberEvent, EnrichedMemberHasExpiredPostsEvent, EnrichedMemberHasNoPostsEvent, EnrichedMembersJoinedDigestEvent } from "../enriched-events";
import { excerptPost, extendPostDuration } from "./post";
import { MessageContext, NotificationActions, NotificationMessage, NotificationMessageAction } from "./types";
import { hasExpiration, isExpired } from "../../clients/komunitin/post";
import { imageUrl } from "../../clients/komunitin/image";

/**
 * Get member label with city if available
 */
const getMemberCity = (member: Member): string | undefined =>
  member.attributes.location?.name || member.attributes.address?.addressLocality;

const getMemberLabel = (member: Member, { t }: MessageContext): string => {
  const city = getMemberCity(member);
  return city
    ? (t('notifications.member_from_city', { name: member.attributes.name, city }))
    : member.attributes.name;
};

/**
 * Create excerpt from member description
 */
const excerptMemberDescription = (description?: string) => {
  const text = (description || '').trim();
  return text.length > 50 ? `${text.substring(0, 49)}…` : text;
};

/**
 * Generate message for member with expired posts
 */
export const buildMemberHasExpiredPostsMessage = (
  event: EnrichedMemberHasExpiredPostsEvent,
  { t, locale }: MessageContext
): NotificationMessage | null => {
  const expiredOffers = (event.expiredOffers || []).filter(hasExpiration).filter(isExpired);
  const expiredNeeds = (event.expiredNeeds || []).filter(hasExpiration).filter(isExpired);

  const expiredPosts = [...expiredOffers, ...expiredNeeds];
  const totalCount = expiredPosts.length;

  // Double-check we actually have expired items
  if (totalCount === 0) {
    return null;
  }

  const featured = expiredPosts.reduce((best, current) =>
    new Date(current.attributes.expires).getTime() > new Date(best.attributes.expires).getTime()
      ? current : best
  );
  const featuredType = featured.type;

  const remainingOffersCount = expiredOffers.length - (featuredType === 'offers' ? 1 : 0);
  const remainingNeedsCount = expiredNeeds.length - (featuredType === 'needs' ? 1 : 0);

  const route = `/groups/${event.code}/${featuredType}/${featured.attributes.code}/edit`;

  const typeLabel = featuredType === 'offers' ? t('offer') : t('need');
  const typeLower = String(typeLabel).toLocaleLowerCase(locale);
  const excerpt = excerptPost(featured);
  const { time, range } = getTimeAgoParams(new Date(featured.attributes.expires));

  const countParts: string[] = [];
  if (remainingOffersCount > 0) {
    countParts.push(t('notifications.offers_count', { count: remainingOffersCount }));
  }
  if (remainingNeedsCount > 0) {
    countParts.push(t('notifications.needs_count', { count: remainingNeedsCount }));
  }

  const countsPhrase = countParts.length === 2
    ? (t('notifications.member_expired_posts_counts_join', { offers: countParts[0], needs: countParts[1] }))
    : (countParts[0] || '');

  const countsSentence = countsPhrase
    ? (t('notifications.member_expired_posts_counts_sentence', { counts: countsPhrase }))
    : '';

  const actions: NotificationMessageAction[] = [{
    title: t('notifications.action_view'),
    action: NotificationActions.OPEN_ROUTE,
  }];
  const data: Record<string, unknown> = {};

  if (totalCount === 1) {
    const { expire, duration } = extendPostDuration(featured);
    actions.push({
      title: t('notifications.action_extend', { duration }),
      action: NotificationActions.EXTEND_POST,
    });
    actions.push({
      title: t('notifications.action_hide'),
      action: NotificationActions.HIDE_POST,
    });
    data.postId = featured.id;
    data.extendTo = expire.toISOString();
  } else {
    actions.push({
      title: t('notifications.action_view_all'),
      action: NotificationActions.OPEN_ROUTE_2,
    });
    data.route2 = `/groups/${event.code}/members/${event.member.attributes.code}#${featuredType}`;
  }

  return {
    // Japanese uses the same plural form for all counts, including one.
    title: totalCount === 1
      ? t('notifications.member_expired_posts_title_one', { type: typeLabel, time, range })
      : t('notifications.member_expired_posts_title_other', { type: typeLabel, time, range, countMore: totalCount - 1 }),
    body: t('notifications.member_expired_posts_body', {
      type: typeLower,
      excerpt,
      time,
      range,
      countsSentence,
    }),
    image: imageUrl(event.group.attributes.image),
    route,
    actions,
    data
  };
};

/**
 * Generate message for members joined digest
 */
export const buildMembersJoinedDigestMessage = (
  event: EnrichedMembersJoinedDigestEvent,
  ctx: MessageContext
): NotificationMessage | null => {
  const { members, offers, needs, group, code } = event;

  if (members.length === 0) {
    return null;
  }

  const memberMap = new Map(members.map(member => [member.id, member]));

  const sortedOffers = [...offers].sort((a, b) =>
    new Date(b.attributes.created).getTime() - new Date(a.attributes.created).getTime()
  );
  const sortedNeeds = [...needs].sort((a, b) =>
    new Date(b.attributes.created).getTime() - new Date(a.attributes.created).getTime()
  );

  const featuredEntries: Array<{
    member: Member;
    kind: 'offer' | 'need' | 'description';
    text: string;
  }> = [];

  const tryFeatureEntry = (memberId: string, kind: 'offer' | 'need' | 'description', post?: Offer | Need) => {
    // Only 2 total entries
    if (featuredEntries.length >= 2) return;
    const member = memberMap.get(memberId);
    // Should not happen, but just for TS safety
    if (!member) return;
    // If 2+ members, only one entry per member
    if (members.length > 1 && featuredEntries.some(entry => entry.member.id === memberId)) return;
    if (kind === 'description' && !member.attributes.description) return;
    // Build text
    const text = kind === 'description' 
      ? excerptMemberDescription(member.attributes.description) 
      : excerptPost(post!);
    
    featuredEntries.push({ member, kind, text });
  };

  for (const offer of sortedOffers) {
    tryFeatureEntry(offer.relationships.member.data.id, 'offer', offer);
  }

  for (const need of sortedNeeds) {
    tryFeatureEntry(need.relationships.member.data.id, 'need', need);
  }

  for (const member of members) {
    tryFeatureEntry(member.id, 'description');
  }
  
  const totalPostCount = offers.length + needs.length;
  const featuredPostCount = featuredEntries.filter(entry => entry.kind === 'offer' || entry.kind === 'need').length;
  const extraPostsCount = totalPostCount - featuredPostCount;
  
  const featuredMembers = featuredEntries.map(entry => entry.member);
  
  // Fill with additional members even if they don't have posts.
  for (const member of members) {
    if (featuredMembers.length < 2 && !featuredMembers.some(m => m.id === member.id)) {
      featuredMembers.push(member);
    }
  }

  const extraMembersCount = Math.max(0, members.length - featuredMembers.length);

  const route = members.length === 1
    ? `/groups/${code}/members/${members[0].attributes.code}`
    : `/home`;

  const { t } = ctx;
  
  const actions: NotificationMessageAction[] = [{
    title: members.length === 1
      ? t('notifications.action_view')
      : t('notifications.action_view_all'),
    action: NotificationActions.OPEN_ROUTE,
  }];

  const names = featuredMembers.map(member => getMemberLabel(member, ctx));

  if (extraMembersCount > 0) {
    names.push(t('notifications.and_more_members', { count: extraMembersCount }));
  }

  const title = members.length === 1
    ? t('notifications.member_joined_title', { name: names[0], groupName: group.attributes.name })
    : t('notifications.members_joined_digest_title', { names, groupName: group.attributes.name });

  const bodyLines: string[] = [];
  for (const entry of featuredEntries) {
    if (entry.kind === 'description') {
      bodyLines.push(entry.text);
    } else {
      const type = entry.kind === 'offer' ? t('offer') : t('need');
      bodyLines.push(`${type} · ${entry.text}`);
    }
  }
  if (extraPostsCount > 0) {
    bodyLines.push(t('notifications.and_more_posts', { count: extraPostsCount }));
  }
  if (bodyLines.length === 0) {
    bodyLines.push(t('notifications.check_member_profiles', { count: members.length }));
  }
  const body = bodyLines.join('\n');

  const image = imageUrl(members.length === 1
    ? members[0].attributes.image || group.attributes.image
    : group.attributes.image);

  return {
    title,
    body,
    image,
    route,
    actions
  };
};

/**
 * Generate welcome message for new member
 */
export const buildMemberJoinedMessage = (
  event: EnrichedMemberEvent,
  { t }: MessageContext
): NotificationMessage => {
  const memberName = event.member.attributes.name;
  const groupName = event.group.attributes.name;

  return {
    title: t('notifications.welcome_new_member_title', { groupName }),
    body: t('notifications.welcome_new_member_body', { name: memberName }),
    image: imageUrl(event.group.attributes.image),
    route: `/home`,
    actions: [
      {
        title: t('notifications.action_open'),
        action: NotificationActions.OPEN_ROUTE,
      }
    ],
  };
}

/**
 * Generate messages for member with either:
 *  - no offers when balance is negative
 *  - no needs when balance is positive
 */
export const buildMemberHasNoPostsMessage = (
  event: EnrichedMemberHasNoPostsEvent,
  { t, locale }: MessageContext
): NotificationMessage => {
  
  const postType = event.data.type as 'offers' | 'needs';
  const currency = event.currency;
  const balance = formatAmount(event.data.balance, currency, locale);

  if (postType === 'offers') {
    // No offers & balance is negative
    return {
      title: t('notifications.member_no_offers_title'),
      body: t('notifications.member_no_offers_body', { balance }),
      image: imageUrl(event.group.attributes.image),
      route: `/groups/${event.code}/members/${event.member.attributes.code}/offers`,
      data: {
        route2: `/groups/${event.code}/offers/new`,
      },
      actions: [{
        title: t('notifications.action_create_offer'),
        action: NotificationActions.OPEN_ROUTE_2,
      }],
    };
  } else {
    // No needs & balance is positive
    return {
      title: t('notifications.member_no_needs_title', { balance }),
      body: t('notifications.member_no_needs_body'),
      image: imageUrl(event.group.attributes.image),
      route: `/groups/${event.code}/members/${event.member.attributes.code}/needs`,
      data: {
        route2: `/groups/${event.code}/needs/new`,
      },
      actions: [{
        title: t('notifications.action_create_need'),
        action: NotificationActions.OPEN_ROUTE_2,
      }],
    };
  }
};
  
