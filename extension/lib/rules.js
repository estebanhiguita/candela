import { hostOf, isWeb } from './url.js';

export const DAY = 24 * 60 * 60 * 1000;

// Banks, mail and health. "*" matches anything; a plain domain covers its subdomains.
export const DEFAULT_SENSITIVE = [
  '*bank*', '*banco*', '*banca*', 'bbva.*', '*.bbva.*', '*davivienda*', '*daviplata*', '*nequi*',
  '*paypal*', '*pse.com.co', '*wompi*', 'nu.com.co', 'chase.com', 'wellsfargo.com', 'citi.com',
  'mail.*', '*.mail.*', '*webmail*', 'correo.*', '*gmail*', '*outlook*', 'hotmail.com', 'proton.me',
  '*salud*', '*health*', '*clinic*', '*hospital*', '*medic*', '*doctor*', 'eps*', '*.eps*',
];

export const DEFAULT_SETTINGS = { staleDays: 3, morningHour: 8, sensitive: DEFAULT_SENSITIVE, shortcuts: true, optimizer: true, autoSleep: true };

/** One entry as typed by the owner, or null when it cannot match any site. */
export function normalizeSite(entry) {
  const text = String(entry).trim().toLowerCase();
  if (!text) return null;
  const bare = text.replace(/^[a-z*]+:\/\//, '').replace(/[/?#].*$/, '').replace(/:\d+$/, '');
  if (bare.includes('*')) return /[^*.]/.test(bare) ? bare : null;
  return hostOf(`http://${bare}`).replace(/^www\./, '') || null;
}

export function isSensitive(url, sites) {
  const host = hostOf(url);
  return sites.some((entry) => {
    const site = normalizeSite(entry);
    if (!site) return false;
    if (!site.includes('*')) return host === site || host.endsWith(`.${site}`);
    const pattern = site.split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*');
    return new RegExp(`^${pattern}$`).test(host);
  });
}

/** Last moment the owner may have looked at a tab. Unknown counts as now. */
export function lastSeen(tab, seen, now) {
  if (tab.active || typeof tab.lastAccessed !== 'number') return now;
  return Math.max(tab.lastAccessed, seen[tab.id] ?? 0);
}

/** Pages we are allowed to look into at all. */
export function isReadable(tab, settings) {
  return isWeb(tab.url) && !tab.incognito && !isSensitive(tab.url, settings.sensitive);
}

/** Why a tab must stay out of the list, or null when it may be proposed. */
export function exclusion(tab, { seen, now, settings }) {
  if (tab.incognito) return 'incognito';
  if (!isWeb(tab.url) || (tab.pendingUrl && tab.pendingUrl !== tab.url)) return 'internal';
  if (isSensitive(tab.url, settings.sensitive)) return 'sensitive';
  if (tab.active) return 'active';
  if (tab.pinned) return 'pinned';
  if (tab.audible) return 'audio';
  if (now - lastSeen(tab, seen, now) < settings.staleDays * DAY) return 'recent';
  return null;
}
