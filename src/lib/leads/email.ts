// Free mailbox providers. A signup from one of these tells us nothing about
// where the person works, so the domain must never be used as a company domain.
const personalEmailDomains = new Set([
  "gmail.com",
  "googlemail.com",
  "outlook.com",
  "hotmail.com",
  "live.com",
  "msn.com",
  "yahoo.com",
  "yahoo.co.uk",
  "ymail.com",
  "icloud.com",
  "me.com",
  "mac.com",
  "aol.com",
  "proton.me",
  "protonmail.com",
  "pm.me",
  "gmx.com",
  "gmx.net",
  "mail.com",
  "zoho.com",
  "yandex.com",
  "yandex.ru",
  "fastmail.com",
  "hey.com",
  "duck.com",
  "tutanota.com",
  "tuta.io",
  "qq.com",
  "163.com",
  "rediffmail.com",
]);

export function getEmailDomain(email: string): string | null {
  const at = email.lastIndexOf("@");
  if (at < 1) return null;
  const domain = email.slice(at + 1).trim().toLowerCase();
  return domain.includes(".") ? domain : null;
}

export function isPersonalEmailDomain(domain: string): boolean {
  return personalEmailDomains.has(domain.toLowerCase());
}

// Accepts "acme.com", "www.acme.com/about" or a full URL and returns a
// canonical https origin, or null if it isn't a public web address.
export function normalizeWebsite(input: string | null | undefined): string | null {
  const trimmed = input?.trim();
  if (!trimmed) return null;

  const withProtocol = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;

  let url: URL;
  try {
    url = new URL(withProtocol);
  } catch {
    return null;
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (url.username || url.password || url.port) return null;

  const host = url.hostname.toLowerCase();
  const isIpAddress = /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(":");
  const hasPublicSuffix = /^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/.test(host);
  if (isIpAddress || !hasPublicSuffix || host.endsWith(".local") || host.endsWith(".internal")) return null;

  return `https://${host}`;
}

export function getHostname(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return null;
  }
}

// The domain research should treat as the company's own. The website the
// person gave wins; otherwise the email domain, unless it's a free mailbox.
export function getCompanyDomain(signup: { email: string; companyWebsite: string | null }): string | null {
  const website = normalizeWebsite(signup.companyWebsite);
  if (website) return getHostname(website);

  const emailDomain = getEmailDomain(signup.email);
  if (!emailDomain || isPersonalEmailDomain(emailDomain)) return null;
  return emailDomain;
}

export function isSameOrSubdomain(hostname: string, domain: string): boolean {
  const host = hostname.toLowerCase().replace(/^www\./, "");
  const base = domain.toLowerCase().replace(/^www\./, "");
  return host === base || host.endsWith(`.${base}`);
}
