/**
 * Google's mobile results page replaces result links with an opaque redirect
 * (`google.com/goto?url=<token>`). DataForSEO parses the page as served, so
 * those items report `domain: "google.com"` and a URL that leads nowhere
 * useful. Not every page is masked, and not every result on a masked page.
 *
 * The only trustworthy trace of the site is the breadcrumb's root, which Google
 * prints from the real host. `website_name` is a label the site owner picks
 * (and often names a parent domain), and titles or descriptions quote other
 * sites freely, so none of those can identify a result.
 */

const GOOGLE_HOST_RE = /^(?:www\.)?google(?:\.[a-z]{2,3}){1,2}$/;

function isMaskedUrl(url: string): boolean {
  if (!URL.canParse(url)) return false;
  const { hostname, pathname } = new URL(url);
  return (
    GOOGLE_HOST_RE.test(hostname) &&
    (pathname === "/goto" || pathname === "/url")
  );
}

/**
 * Host of `https://www.example.com › blog › post`, or null when the breadcrumb
 * isn't a web address — social results show "10+ likes" there.
 */
function breadcrumbHost(breadcrumb: string): string | null {
  const root = breadcrumb.split("›")[0].trim();
  if (!/^https?:\/\//i.test(root) || !URL.canParse(root)) return null;
  return new URL(root).hostname;
}

/**
 * Replace a masked item's Google domain and link with what is actually known:
 * the breadcrumb's host (null when it has none) and no URL. Unmasked items are
 * returned untouched.
 */
export function unmaskSerpItem<
  T extends {
    domain?: string | null;
    url?: string | null;
    breadcrumb?: string | null;
  },
>(item: T): T {
  if (!item.url || !isMaskedUrl(item.url)) return item;
  const isDomainMasked = !item.domain || GOOGLE_HOST_RE.test(item.domain);
  return {
    ...item,
    domain: isDomainMasked
      ? breadcrumbHost(item.breadcrumb ?? "")
      : item.domain,
    url: null,
  };
}
