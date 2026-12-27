// Address handling: which pages are eligible and what is safe to store.

// Names that only ever carry a credential.
const SECRET = /^(.*[-_.])?(user|access|refresh|id|auth|csrf|xsrf|session|sess|login|reset|invite|magic|api|bearer|security)*[-_]?(token|jwt|passwd|password|pwd|secret|credentials?|otp|api_?key|access_?key|sess_?id|session_?id|session_?key)$|^(phpsessid|jsessionid|aspsessionid.*|asp\.net_sessionid|cftoken|authorization|saml(request|response)|x-amz-.*|x-goog-.*)$/;
// Names that also have ordinary uses: removed only if the value looks random.
const MAYBE = /^(.*[-_.])?(ticket|session|sid|sig|signature|auth|nonce|key|relaystate|cfid)$/;
const JWT = /eyJ[\w-]{8,}\.[\w-]+(\.[\w-]*)?/;

export function isWeb(url) {
  return typeof url === 'string' && /^https?:\/\//i.test(url);
}

const looksRandom = (value) => !/\s/.test(value)
  && (value.length >= 20 || (value.length >= 10 && /\d/.test(value) && /[a-z]/i.test(value)));

function cleanParams(text, depth) {
  const params = text.split('&').map((part) => {
    const at = part.indexOf('=');
    const name = decode(at < 0 ? part : part.slice(0, at)).replace(/([a-z])([A-Z])|([A-Z])(?=[A-Z][a-z])/g, '$1$3_$2').toLowerCase();
    return { part, at, name, value: at < 0 ? '' : decode(part.slice(at + 1)) };
  });
  // "code" is a login grant only when it travels with "state".
  const grant = params.some((p) => p.name === 'state')
    && params.some((p) => p.name === 'code' && p.value.length >= 10);
  return params
    .filter(({ name, value }) => !(SECRET.test(name) || JWT.test(value) || (MAYBE.test(name) && looksRandom(value))
      || (grant && (name === 'code' || name === 'state'))))
    .map(({ part, at, value }) => {
      const cleaned = depth > 2 ? value : cleanNested(value, depth + 1);
      return cleaned === value ? part : `${part.slice(0, at + 1)}${encodeURIComponent(cleaned)}`;
    })
    .join('&');
}

/** Addresses, whole or relative, carried inside a parameter. */
function cleanNested(value, depth) {
  if (isWeb(value)) {
    const cleaned = cleanUrl(value, depth) ?? '';
    return cleaned === hrefOf(value) ? value : cleaned;
  }
  return value.replace(/([?#])([^#]*)/g, (_, mark, params) => mark + cleanParams(params, depth));
}

function hrefOf(raw) {
  try {
    return new URL(raw).href;
  } catch {
    return '';
  }
}

/** Whether something had to be removed, so opening it again may differ. */
export const wasTrimmed = (raw) => cleanUrl(raw) !== hrefOf(raw);

function decode(text) {
  try {
    return decodeURIComponent(text.replace(/\+/g, ' '));
  } catch {
    return text;
  }
}

/** The address without credentials or obvious session tokens; null if not a web page. */
export function cleanUrl(raw, depth = 0) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (!isWeb(url.href)) return null;
  url.username = '';
  url.password = '';
  url.pathname = url.pathname
    .split('/')
    .filter((part) => !JWT.test(part))
    .map((part) => part.replace(/;(jsessionid|sid|phpsessid)=[^;]*/gi, ''))
    .join('/');
  if (url.search) url.search = cleanParams(url.search.slice(1), depth);
  if (url.hash) {
    const [route, ...rest] = url.hash.slice(1).split('?');
    const cleaned = [route.includes('=') || JWT.test(route) ? cleanParams(route, depth) : route];
    if (rest.length) cleaned.push(cleanParams(rest.join('?'), depth));
    url.hash = cleaned.filter(Boolean).join('?');
  }
  return url.href;
}

/** Stable key for an exact address, so the raw one never has to be stored. */
export async function urlKey(raw) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

export function hostOf(raw) {
  try {
    return new URL(raw).hostname.toLowerCase().replace(/\.$/, '');
  } catch {
    return '';
  }
}
