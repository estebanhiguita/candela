// Address handling: which pages are eligible and what is safe to store.

const SECRET_NAME =
  /^(.*[-_.])?(access|refresh|id|auth|csrf|xsrf|session|sess|login|reset|invite|magic|api|bearer|security)?[-_]?(token|jwt|ticket|passwd|password|pwd|secret|signature|sig|otp|credential|credentials)$|^(sid|sessid|sessionid|session|session_id|session_key|sessionkey|phpsessid|jsessionid|aspsessionid.*|asp\.net_sessionid|cfid|cftoken|auth|authorization|apikey|api_key|access_key|accesskey|samlresponse|samlrequest|relaystate|nonce|x-amz-.*|x-goog-.*)$/i;
const JWT = /eyJ[\w-]{8,}\.[\w-]+(\.[\w-]*)?/;

export function isWeb(url) {
  return typeof url === 'string' && /^https?:\/\//i.test(url);
}

function cleanParams(text, depth) {
  const parts = text.split('&');
  const names = parts.map((part) => part.split('=')[0].toLowerCase());
  // "code" is a login grant only when it travels with "state".
  const oauth = names.includes('code') && names.includes('state');
  return parts
    .filter((part, at) => {
      const name = decode(names[at]);
      if (SECRET_NAME.test(name) || (oauth && (name === 'code' || name === 'state'))) return false;
      return !JWT.test(decode(part));
    })
    .map((part) => {
      const at = part.indexOf('=');
      const value = at < 0 ? '' : decode(part.slice(at + 1));
      if (depth > 2 || !isWeb(value)) return part;
      return `${part.slice(0, at + 1)}${encodeURIComponent(cleanUrl(value, depth + 1) ?? '')}`;
    })
    .join('&');
}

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
