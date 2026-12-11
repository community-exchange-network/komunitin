// Import all icons from assets/contacts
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
  // Return true for a valid identifier or a translated error for the field.
  validate?: (value: string, t: (key: string) => string) => true | string,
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

const networks: { [key: string]: SocialNetworkEntry } = {
  phone: {
    icon: phoneIcon,
    contact: "tel:{name}",
    label: "phone",
    translateLabel: true
  },
  email: {
    icon: emailIcon,
    contact: "mailto:{name}",
    share: "mailto:?subject={title}&body={text}%0A{url}",
    label: "email",
    translateLabel: true
  },
  telegram: {
    icon: telegramIcon,
    contact: "https://t.me/{name}",
    share: "https://t.me/share/url?url={url}&text={title}%0A{text}",
    label: "Telegram",
    idLabel: "username",
    translateIdLabel: true
  },
  whatsapp: {
    icon: whatsappIcon,
    contact: "https://api.whatsapp.com/send?phone={name}",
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
    validate(value, t) {
      try {
        const { protocol } = new URL(value.trim())
        if (protocol === "https:" || protocol === "http:") return true
      } catch {
        // A partially typed URL is not yet parseable.
      }
      return t('invalidWebsite')
    },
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
    return network.contact
      .replace("{name}", network.rawParameters ? name : encodeURIComponent(name));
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
