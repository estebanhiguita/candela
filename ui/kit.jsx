// Small pieces shared by every screen.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { postponedTo } from '../extension/lib/items.js';

export const KIND = { hacer: 'Hacer', consultar: 'Consultar', leer: 'Leer' };
export const plural = (n, one, many) => `${n.toLocaleString('es')} ${n === 1 ? one : many}`;
const DATE = new Intl.DateTimeFormat('es', { weekday: 'long', day: 'numeric', month: 'long' });
const SHORT = new Intl.DateTimeFormat('es', { day: 'numeric', month: 'short' });
/** "martes, 6 de enero" reads better here without its comma. */
export const longDate = (time) => DATE.format(time).replace(',', '');
export const shortDate = (time) => SHORT.format(time);
/** What a postponed page says. */
export const postponed = (settings) => `Pospuesta hasta el ${longDate(postponedTo(Date.now(), settings.morningHour))}.`;
export const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

const WORDS = ['', 'una', 'dos', 'tres', 'cuatro', 'cinco', 'seis', 'siete', 'ocho', 'nueve', 'diez', 'once', 'doce', 'trece',
  'catorce', 'quince', 'dieciséis', 'diecisiete', 'dieciocho', 'diecinueve', 'veinte'];
export const inWords = (n) => WORDS[n] ?? n.toLocaleString('es');
const DOES = { hacer: 'Lo haces', leer: 'Lo lees', consultar: 'Lo consultas' };
const FOR = { hacer: 'Para hacer', leer: 'Para leer', consultar: 'Para consultar' };
export const effort = ({ kind, minutes }) => (minutes > 0 ? `${DOES[kind]} en ${plural(minutes, 'minuto', 'minutos')}` : FOR[kind]);
export function waited(since) {
  const days = Math.floor((Date.now() - since) / 86_400_000);
  return days > 0 ? plural(days, 'día', 'días') : 'hoy';
}

export function ago(time) {
  const hours = Math.floor((Date.now() - time) / 3_600_000);
  return hours < 24 ? `hace ${plural(Math.max(1, hours), 'hora', 'horas')}` : `hace ${waited(time)}`;
}

/** One solid button per screen; the others are plain words. The key is told by the tooltip and to assistive technology. */
export function Button({ children, keys, primary, quiet, disabled, onPress, ...rest }) {
  const busy = useRef(false);
  const press = async (event) => {
    // After a decision something else takes this place, so a second quick
    // click would land on another page.
    if (disabled || busy.current || event.detail > 1) return;
    const focused = document.activeElement === event.currentTarget;
    busy.current = true;
    try {
      await onPress(event);
    } finally {
      busy.current = false;
      // If the button is gone, the keyboard continues from the start of the screen.
      requestAnimationFrame(() => {
        if (focused && document.activeElement === document.body) document.querySelector('main').focus({ preventScroll: true });
      });
    }
  };
  // Holding enter presses again and again, by then on another page.
  const hold = (event) => event.repeat && event.key === 'Enter' && event.preventDefault();
  return (
    <button type="button" class={primary ? 'go' : quiet ? 'word quiet' : 'word'} aria-keyshortcuts={keys || undefined}
      title={keys ? `Tecla ${keys.replace('Meta+Enter', '⌘ Intro').replace('Enter', 'Intro')}` : undefined}
      // Unlike the disabled attribute, this keeps the focus.
      aria-disabled={disabled || undefined} onKeyDown={hold} onClick={press} {...rest}>
      {children}
    </button>
  );
}

export function Choice({ label, value, options, onChange }) {
  return (
    <div class="choice" role="group" aria-label={label}>
      {options.map(([id, text, count]) => (
        <button key={id} type="button" aria-pressed={value === id} onClick={() => onChange(id)}>
          {text}{count !== undefined && <span class="count">{count}</span>}
        </button>
      ))}
    </div>
  );
}

/**
 * The shape of a book: as thick as its reading time, up to a limit, and a bit
 * out of line. That depends on the page alone, so a book keeps its look. `crowd`
 * makes large piles thinner, and `above` puts each book over the ones below.
 */
export function shape(id, minutes, crowd, above) {
  const [base, step, most] = crowd > 30 ? [28, 0.8, 12] : crowd > 12 ? [30, 1.4, 14] : [32, 3.2, 14];
  let mix = 7;
  for (const char of id) mix = (mix * 31 + char.charCodeAt(0)) % 9973;
  const width = 90 + (mix % 11);
  return {
    '--h': `${Math.round(base + Math.min(minutes > 0 ? minutes : 3, most) * step)}px`,
    '--w': `${width}%`, '--x': `${(mix >> 4) % (101 - width)}%`, 'z-index': above,
  };
}

export function Lamp() {
  return (
    <svg class="lamp" viewBox="0 0 170 244" aria-hidden="true">
      <circle class="glow" cx="85" cy="86" r="132" />
      <path class="post" d="M79 100h12v130H79zM36 244a49 26 0 0 1 98 0zM116 114h3v34h-3z" />
      <circle class="post" cx="117.500" cy="151" r="6" />
      <path class="shade" d="M53 22a10 10 0 0 1 10-8h44a10 10 0 0 1 10 8l27 84a8 8 0 0 1-8 10H34a8 8 0 0 1-8-10z" />
    </svg>
  );
}

/** Rows slide to their new place when others leave, so the eye does not lose them. */
export function useSlide(ref) {
  const places = useRef(new Map());
  useLayoutEffect(() => {
    const next = new Map();
    const still = calm();
    for (const el of ref.current?.querySelectorAll('[data-slide]') ?? []) {
      const id = el.dataset.slide;
      const top = el.offsetTop;
      const before = places.current.get(id);
      next.set(id, top);
      if (!still && before !== undefined && before !== top && Math.abs(before - top) < 800) {
        el.animate([{ transform: `translateY(${before - top}px)` }, { transform: 'none' }], { duration: 220, easing: 'cubic-bezier(.2,.8,.3,1)' });
      }
    }
    places.current = next;
  });
}

export function useMedia(query) {
  const [match, setMatch] = useState(() => matchMedia(query).matches);
  useEffect(() => {
    const media = matchMedia(query);
    const change = () => setMatch(media.matches);
    media.addEventListener('change', change);
    return () => media.removeEventListener('change', change);
  }, [query]);
  return match;
}

/** Runs when the owner comes back to this window or tab. */
export function useReturn(action) {
  const latest = useRef(action);
  latest.current = action;
  useEffect(() => {
    const back = () => document.visibilityState === 'visible' && latest.current();
    document.addEventListener('visibilitychange', back);
    addEventListener('focus', back);
    return () => {
      document.removeEventListener('visibilitychange', back);
      removeEventListener('focus', back);
    };
  }, []);
}

const typing = (el) => el?.matches('input:not([type=checkbox]), textarea, select, [contenteditable]');

/**
 * Keyboard shortcuts for a screen. `map` goes from key to action. Keys never
 * fire while writing, with a modifier, when held down, or behind a dialog.
 */
export function useKeys(map, enabled) {
  const latest = useRef(map);
  latest.current = map;
  const listen = useCallback((event) => {
    if (event.defaultPrevented || event.repeat || event.altKey || event.ctrlKey) return;
    if (document.querySelector('dialog[open]')) return;
    const command = event.metaKey;
    const name = `${command ? 'cmd+' : ''}${event.key.length === 1 ? event.key.toLowerCase() : event.key}`;
    const action = Object.hasOwn(latest.current, name) ? latest.current[name] : null;
    if (!action || (typing(event.target) && !command)) return;
    // Enter and space already press whatever has the focus.
    if ((name === 'Enter' || name === ' ') && event.target.closest('button, a, summary, input')) return;
    // Single letters can be turned off; other keys are always available.
    if (name.length === 1 && !enabled) return;
    event.preventDefault();
    action(event);
  }, [enabled]);
  useEffect(() => {
    addEventListener('keydown', listen);
    return () => removeEventListener('keydown', listen);
  }, [listen]);
}

/** Arrow keys inside a list of controls marked with data-row. */
export function moveRow(event) {
  const step = { ArrowDown: 1, ArrowUp: -1, Home: -Infinity, End: Infinity }[event.key];
  if (!step || event.metaKey || event.altKey || event.ctrlKey) return;
  const rows = [...event.currentTarget.querySelectorAll('[data-row]')];
  // From the address of a book, too.
  const from = document.activeElement.closest('.book')?.querySelector('[data-row]');
  const at = rows.indexOf(from);
  if (at < 0) return;
  event.preventDefault();
  const next = rows[Math.min(rows.length - 1, Math.max(0, at + step))];
  next.focus();
  next.scrollIntoView({ block: 'nearest' });
}

/** When the row with the focus leaves the list, the one that took its place gets it. */
export function useKeepFocus(ref) {
  const last = useRef(null);
  const rows = () => [...(ref.current?.querySelectorAll('[data-slide]') ?? [])];
  useLayoutEffect(() => {
    if (!last.current || document.activeElement !== document.body) return;
    const now = rows();
    if (!now.length) {
      last.current = null;
      document.querySelector('main').focus({ preventScroll: true });
      return;
    }
    if (now.some((row) => row.dataset.slide === last.current.id)) return;
    now[Math.min(last.current.at, now.length - 1)].querySelector('[data-row]').focus();
  });
  return {
    onFocusIn: (event) => {
      const row = event.target.closest('[data-slide]');
      last.current = row && { id: row.dataset.slide, at: rows().indexOf(row) };
    },
    onFocusOut: ({ target }) => {
      // Losing the focus while still there means it went elsewhere on purpose.
      queueMicrotask(() => {
        if (target.isConnected && !ref.current?.contains(document.activeElement)) last.current = null;
      });
    },
  };
}
