// The address of a page. Touching it offers to go to its tab, or to open the
// page when it has none. It is always a control of its own, next to the book's.
import { createContext } from 'preact';
import { useContext, useEffect, useRef, useState } from 'preact/hooks';
import { hostOf } from '../extension/lib/url.js';
import { Button } from './kit.jsx';

/** How to ask the worker and to speak, given once by the app. */
export const Tabs = createContext(null);

/** Only one is open at a time, in the whole screen. */
let closeOther = () => {};

/** `open` replaces the plain way of opening, for pages that keep count of it. */
export function Address({ keys, url, title, open }) {
  const { ask, say, popup } = useContext(Tabs);
  const [shown, setShown] = useState(false);
  // Whether it has a tab: null until the answer arrives.
  const [there, setThere] = useState(null);
  const root = useRef();
  const turn = useRef(0);
  const host = hostOf(url).replace(/^www\./, '');
  const page = { keys: keys.filter(Boolean), title };

  const close = () => {
    turn.current += 1;
    setShown(false);
    setThere(null);
  };
  const toggle = async () => {
    if (shown) {
      close();
      return;
    }
    closeOther();
    closeOther = close;
    setShown(true);
    const mine = turn.current += 1;
    const reply = await ask({ type: 'locate', page });
    if (turn.current !== mine) return;
    if (reply) setThere(reply.value);
    else close();
  };
  useEffect(() => {
    if (!shown) return undefined;
    const outside = (event) => !root.current.contains(event.target) && close();
    const escape = (event) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      if (root.current.contains(document.activeElement)) root.current.querySelector('.address').focus();
      close();
    };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('keydown', escape, true);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('keydown', escape, true);
    };
  }, [shown]);

  const go = async () => {
    const reply = await ask({ type: 'visit', page });
    if (!reply) return;
    if (reply.value) {
      close();
      if (popup) window.close();
      return;
    }
    setThere(false);
    say('Esa pestaña ya no está abierta. Puedes abrir la página.');
  };
  const reopen = async () => {
    if (open) await open();
    else await ask({ type: 'open', url });
    close();
  };
  return (
    // Nothing moves until the action takes the place, or a double click would land on the book.
    <span class="where" data-open={(shown && there !== null) || undefined} ref={root}>
      <button type="button" class="address" aria-expanded={shown} aria-label={`${host}, dirección de ${title}`} title={host} onClick={(event) => event.detail < 2 && toggle()}>{host}</button>
      {shown && there !== null && (there
        ? <Button key="go" class="jump" onPress={go}>Ir a la pestaña</Button>
        : <Button key="open" class="jump" onPress={reopen}>Abrir la página</Button>)}
      <span class="sr" role="status">{shown && there !== null && (there ? 'Su pestaña está abierta.' : 'No tiene una pestaña abierta.')}</span>
    </span>
  );
}
