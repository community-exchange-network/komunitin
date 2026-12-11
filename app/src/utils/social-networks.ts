import { email } from '@vuelidate/validators'
import emailIcon from '../assets/contacts/email.svg'
import facebookIcon from '../assets/contacts/facebook.svg'
import phoneIcon from '../assets/contacts/phone.svg'
import telegramIcon from '../assets/contacts/telegram.svg'
import twitterIcon from '../assets/contacts/twitter.svg'
import websiteIcon from '../assets/contacts/website.svg'
import whatsappIcon from '../assets/contacts/whatsapp.svg'

export interface SocialNetworkEntry {
  icon: string,
  // URL pattern for contact, undefined if not supported 
  contact?: string,
  // Convert the displayed identifier to the format used in the contact link.
  linkValue?: (value: string) => string | null,
  validate?: (value: string) => boolean,
  // URL pattern for share, undefined if not supported
  share?: string,
  // The label key for the network (e.g. "email", "twitter", etc.)
  label: string,
  translateLabel?: boolean,
  // The label key for the identifier field (e.g. username, phone number, etc.)
  idLabel?: string,
  translateIdLabel?: boolean,
  // Whether the parameters in the pattern are raw (not URL encoded)
  rawParameters?: boolean
}

const compactPhone = (value: string) => value.replace(/[\s().-]/g, '')
const whatsAppNumber = (value: string) => compactPhone(value).replace(/^(?:\+|00)/, '')

function websiteHref(value: string) {
  try {
    const url = new URL(value.trim())
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null
  } catch {
    return null
  }
}

const networks: { [key: string]: SocialNetworkEntry } = {
  phone: {
    icon: phoneIcon,
    contact: "tel:{name}",
    validate: value => /^\+?\d+(?:(?:x|ext)\d+)?$/i.test(compactPhone(value)),
    label: "phone",
    translateLabel: true
  },
  email: {
    icon: emailIcon,
    contact: "mailto:{name}",
    validate: value => email.$validator(value, null, null) === true,
    share: "mailto:?subject={title}&body={text}%0A{url}",
    label: "email",
    translateLabel: true
  },
  telegram: {
    icon: telegramIcon,
    contact: "https://t.me/{name}",
    validate: value => /^@?[a-z0-9_]+$/i.test(value),
    linkValue: value => value.replace(/^@/, ''),
    share: "https://t.me/share/url?url={url}&text={title}%0A{text}",
    label: "Telegram",
    idLabel: "username",
    translateIdLabel: true
  },
  whatsapp: {
    icon: whatsappIcon,
    contact: "https://api.whatsapp.com/send?phone={name}",
    validate: value => /^[1-9]\d*$/.test(whatsAppNumber(value)),
    linkValue: whatsAppNumber,
    share: "https://api.whatsapp.com/send?text={title}%0A{text}%0A{url}",
    label: "WhatsApp",
    idLabel: "phone",
    translateIdLabel: true
  },
  twitter: {
    icon: twitterIcon,
    share: "https://twitter.com/intent/tweet?url={url}&text={title}%0A{text}",
    label: "Twitter"
  },
  facebook: {
    icon: facebookIcon,
    share: "https://www.facebook.com/sharer/sharer.php?u={url}&title={title}&description={text}",
    label: "Facebook"
  },
  website: {
    icon: websiteIcon,
    contact: "{name}",
    validate: value => websiteHref(value) !== null,
    linkValue: websiteHref,
    rawParameters: true,
    label: "website",
    translateLabel: true,
    idLabel: "URL"
  }
}

export function getShareUrl(networkKey: string, url: string, title: string, text: string): string | null {
  const network = networks[networkKey];
  if (network && network.share) {
    return network.share
      .replace("{url}", network.rawParameters ? url : encodeURIComponent(url))
      .replace("{title}", network.rawParameters ? title : encodeURIComponent(title))
      .replace("{text}", network.rawParameters ? text : encodeURIComponent(text));
  }
  return null;
}

export function getContactUrl(networkKey: string, name: string): string | null {
  const network = networks[networkKey];
  if (network && network.contact) {
    const value = network.linkValue ? network.linkValue(name.trim()) : name.trim()
    if (value !== null) {
      return network.contact.replace("{name}", () => network.rawParameters ? value : encodeURIComponent(value))
    }
  }
  return null;
}

export function getNetwork(key: string): SocialNetworkEntry | null {
  return networks[key] || null;
}

export function getNetworkIcon(key: string): string {
  return networks[key]?.icon ?? emailIcon
}

export const contactNetworks = Object.fromEntries(
  Object.entries(networks).filter(([, network]) => network.contact)
)

export function getContactNetworkKeys(): string[] {
  return Object.keys(contactNetworks)
}
export function getShareNetworkKeys(): string[] {
  return Object.keys(networks).filter(key => networks[key].share !== undefined);
}
