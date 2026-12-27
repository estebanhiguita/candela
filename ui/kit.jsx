// Small pieces shared by every screen.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';

export const KIND = { hacer: 'Hacer', consultar: 'Consultar', leer: 'Leer' };
export const plural = (n, one, many) => `${n.toLocaleString('es')} ${n === 1 ? one : many}`;
export const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** The hint is drawn for the eyes; assistive technology gets aria-keyshortcuts. */
export function Button({ children, hint, keys, primary, quiet, onPress, ...rest }) {
  const busy = useRef(false);
  const press = async (event) => {
    // After a decision something else takes this place, so a second quick
    // click would land on another page.
    if (busy.current || event.detail > 1) return;
    busy.current = true;
    try {
      await onPress(event);
    } finally {
      busy.current = false;
    }
  };
  return (
    <button type="button" class={`btn${primary ? ' primary' : ''}${quiet ? ' quiet' : ''}`} aria-keyshortcuts={keys} onClick={press} {...rest}>
      {children}{hint && <kbd aria-hidden="true">{hint}</kbd>}
    </button>
  );
}

export function Kind({ kind }) {
  return <span class={`kind ${kind}`}>{KIND[kind]}</span>;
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

export function Empty({ title, children }) {
  return (
    <div class="empty">
      <div class="empty-sheets" aria-hidden="true"><i /><i /><i /></div>
      <h2>{title}</h2>
      {children}
    </div>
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
  const at = rows.indexOf(document.activeElement);
  if (at < 0) return;
  event.preventDefault();
  const next = rows[Math.min(rows.length - 1, Math.max(0, at + step))];
  next.focus();
  next.scrollIntoView({ block: 'nearest' });
}

/** When the focused row leaves the list, the one that took its place gets the focus. */
export function useKeepFocus(ref) {
  const last = useRef(-1);
  useLayoutEffect(() => {
    const rows = [...(ref.current?.querySelectorAll('[data-row]') ?? [])];
    if (last.current >= 0 && document.activeElement === document.body && rows.length) {
      rows[Math.min(last.current, rows.length - 1)].focus();
    }
  });
  return {
    onFocusIn: (event) => {
      last.current = [...ref.current.querySelectorAll('[data-row]')].indexOf(event.target);
    },
    onFocusOut: (event) => {
      // A removed element also loses the focus; only forget when it went elsewhere.
      if (event.relatedTarget) last.current = -1;
    },
  };
}
