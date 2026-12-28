// Candela, the bedside lamp. What she says is chosen in lib/candela.js; here is
// how she looks, where she stands and when it is her turn to speak.
import { createContext } from 'preact';
import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { alarm, answer, changeCandela, emptyCandela, obsidian, remark, told, TOUR, wasTold } from '../extension/lib/candela.js';
import { Button, Lamp, useMedia } from './kit.jsx';

/** Null when she was removed: then the plain lamp stays where it was. */
export const Her = createContext(null);

/**
 * Whose turn it is. In order: something that just happened, what the owner asked
 * her, the memory of the Mac, and a remark on the section. `seen` says whether she
 * is on screen; if not, the notices are shown as if she were not there.
 */
export function useCandela({ first, route, state, memory, idle, news, busy, popup, perform }) {
  const [candela, setCandela] = useState(first);
  const [talk, setTalk] = useState(() => (first.shown && !first.asleep && !first.met ? { id: 'hello' } : null));
  const [comment, setComment] = useState(null);
  // Null until she is measured, which is before the first painting: a notice above
  // would push her down before knowing whether she had room.
  const [seen, setSeen] = useState(null);
  useEffect(() => setSeen((now) => now ?? false), []);
  // What the screen took over, because she was out of sight or her words did not fit.
  const [handed, setHanded] = useState(null);
  const [visible, setVisible] = useState(() => document.visibilityState === 'visible');
  const [spoken, setSpoken] = useState('');
  const roomy = useMedia('(min-width: 560px)');
  const before = useRef(new Set());
  // The next words take the place of the button just pressed, so they get the focus.
  const held = useRef(false);
  // Greeted here: the words stay until the owner answers or leaves.
  const greeted = useRef(false);
  const awake = candela.shown && !candela.asleep;
  const latest = useRef(news);
  latest.current = news;
  /** Answering the owner comes before a message that was already there, which the screen then shows. */
  const speak = (id, arg) => setTalk({ id, arg, over: latest.current });
  const context = { route, state, memory, idle, popup, cord: !popup && roomy, candela, now: Date.now() };
  const change = (next) => {
    setCandela((old) => ({ ...old, ...next(old) }));
    return changeCandela(next);
  };

  useEffect(() => {
    const changed = (changes, area) => {
      if (area === 'session' && changes.tour?.newValue) begin();
      if (area !== 'local' || !changes.candela) return;
      const next = { ...emptyCandela(), ...changes.candela.newValue };
      setCandela(next);
      // Put to sleep, removed or greeted in another window.
      if (!next.shown || (next.asleep && next.offered)) setTalk((now) => (now?.id === 'bye' ? now : null));
      else if (!next.asleep) setTalk((now) => (now?.id === 'bye' ? null : now));
      if (next.met && !greeted.current) setTalk((now) => (now?.id === 'hello' ? null : now));
    };
    const look = () => {
      setVisible(document.visibilityState === 'visible');
      begin();
    };
    /** The tour asked from the popup, which is too small for it. */
    const begin = async () => {
      if (popup || document.visibilityState !== 'visible' || !(await chrome.storage.session.get('tour')).tour) return;
      // With several windows, it is for the one brought to the front, and for one only.
      if (!document.hasFocus()) await new Promise((resolve) => { setTimeout(resolve, 800); });
      const mine = await navigator.locks.request('tour', async () => {
        const { tour } = await chrome.storage.session.get('tour');
        await chrome.storage.session.remove('tour');
        return tour;
      });
      if (mine) latestAct.current({ run: 'tour', arg: 0 });
    };
    chrome.storage.onChanged.addListener(changed);
    document.addEventListener('visibilitychange', look);
    // The popup comes to the screen while it is still being drawn.
    look();
    return () => {
      chrome.storage.onChanged.removeListener(changed);
      document.removeEventListener('visibilitychange', look);
    };
  }, []);

  // Moving to another section ends whatever she was saying, except the tour, which leads there.
  const place = useRef(route);
  useLayoutEffect(() => {
    if (place.current === route) return;
    place.current = route;
    setComment(null);
    setHanded(null);
    if (talk?.id === 'hello') change(() => ({ met: true }));
    if (talk && !(talk.id === 'tour' && TOUR[talk.arg] === route)) setTalk(null);
  });
  // Greeting once is enough, even without an answer.
  useEffect(() => {
    if (talk?.id !== 'hello' || !visible) return undefined;
    const timer = setTimeout(() => {
      greeted.current = true;
      changeCandela(() => ({ met: true }));
    }, 10_000);
    return () => clearTimeout(timer);
  }, [talk, visible]);
  useEffect(() => {
    if (!news) return;
    // What just happened takes the place of a remark, but not of a problem that goes on.
    setComment((now) => (now === 'obsidian' ? now : null));
    setTalk((now) => (['hello', 'tour', 'bye'].includes(now?.id) ? now : null));
  }, [news]);

  const warning = awake ? alarm(context) : null;
  // A problem that goes on is not silenced by a message: the screen shows that one.
  // About to be told: its notice is not drawn meanwhile.
  const coming = awake && comment === null && !talk && !news && !busy && !warning && remark(context) === obsidian;
  const matter = warning?.key ?? (comment === 'obsidian' || coming ? 'obsidian' : news);
  const tells = awake && seen !== false && handed?.matter !== matter;
  const tellsNews = tells && Boolean(news) && talk?.over !== news && !warning && comment !== 'obsidian';
  const fresh = awake && comment !== null ? remark(comment === 'obsidian' ? { ...context, candela: emptyCandela() } : context) : null;
  const still = fresh?.key === comment ? fresh : null;
  useLayoutEffect(() => {
    if (!awake || !visible) return;
    if (warning && !talk && tells && !wasTold(candela, warning.key, state, context.now)) change((old) => told(old, warning.key, state, context.now));
    if (comment !== null && !still) setComment(null);
    else if (comment === null && !talk && !news && !busy && !warning) {
      const next = remark(context);
      if (!next || wasTold(candela, next.key, state, context.now)) return;
      setComment(next.key);
      change((old) => told(old, next.key, state, context.now));
    }
  });

  let said = null;
  if (tellsNews) {
    said = { mood: news.mood ?? 'glad', text: news.text, acts: news.undo ? [{ label: 'Deshacer', run: 'undo' }] : [] };
  } else if (awake && busy) said = { mood: 'calm', text: 'Las estoy durmiendo. Tarda unos segundos.', acts: [] };
  else if (talk && (talk.id === 'bye' ? candela.shown && candela.asleep : awake)) said = { ...answer(talk, context), asked: true };
  else if (warning) said = tells ? { ...warning, alarm: true } : null;
  else said = comment === 'obsidian' && !tells ? null : still;

  // Read out once. The same words coming back after a message are not news.
  const words = said?.text ?? '';
  useEffect(() => {
    // Emptied, so that the same result is read again the next time.
    if (!words) setSpoken('');
    if (!words || !visible || (!said.asked && !news && before.current.has(words))) return;
    before.current.add(words);
    setSpoken(words);
  }, [words, visible]);

  const sleep = () => {
    const offer = !candela.offered;
    setComment(null);
    if (offer) speak('bye');
    else setTalk(null);
    change(() => ({ asleep: true, offered: true, met: true }));
  };
  const wake = () => {
    speak('awake');
    change(() => ({ asleep: false }));
  };
  const act = ({ run, arg }) => {
    held.current = Boolean(document.activeElement?.closest('.light'));
    if (run === 'hush') {
      if (talk?.id === 'hello') change(() => ({ met: true }));
      setTalk(null);
      setComment(null);
    } else if (run === 'ask' || run === 'answer') speak(run, arg);
    else if (run === 'sleep') sleep();
    else if (run === 'tour') {
      change(() => ({ met: true, shown: true, asleep: false }));
      if (popup) perform({ run: 'full' });
      else {
        speak('tour', arg);
        perform({ run: 'go', arg: TOUR[arg] });
      }
    } else if (run === 'begin') {
      setTalk(null);
      held.current = false;
      perform({ run: 'go', arg: 'hoy' });
    } else if (run === 'remove') {
      setTalk(null);
      held.current = false;
      change(() => ({ shown: false }));
      return perform({ run, arg });
    } else {
      if (run === 'go') held.current = false;
      if (run !== 'sync') setComment(null);
      return Promise.resolve(perform({ run, arg })).finally(() => requestAnimationFrame(() => { held.current = false; }));
    }
    return undefined;
  };
  /**
   * Whether she can be read whole. What matters goes to the screen as soon as she
   * cannot, and comes back only if the owner moves the page: words that come and go
   * also move her, and she would never settle. `fresh` words that do not fit stay there.
   */
  const measured = (whole, { fresh, moved, resized } = {}) => {
    setSeen(whole);
    if (whole) {
      if (moved || resized) setHanded((now) => (now?.final && !resized ? now : null));
    } else if (matter && !talk) setHanded((now) => (now?.matter === matter && (now.final || !fresh) ? now : { matter, final: Boolean(fresh) }));
  };
  const latestAct = useRef(act);
  latestAct.current = act;
  const touch = () => {
    if (candela.asleep) wake();
    else if (talk && talk.id !== 'hello') act({ run: 'hush' });
    else {
      if (talk) change(() => ({ met: true }));
      act({ run: 'ask' });
    }
  };
  const short = memory.state === 'tight' || memory.state === 'limit';
  return {
    candela, awake, said, spoken, act, touch, held, measured, cord: context.cord, talking: Boolean(talk),
    mood: said?.mood ?? (candela.asleep ? 'off' : short ? 'worry' : 'calm'),
    toggle: () => (candela.asleep ? wake() : sleep()),
    /** With a change from Ajustes, which takes effect in every window at once. */
    show: (shown) => {
      if (shown) speak('awake');
      else setTalk(null);
      if (shown) perform({ run: 'back' });
      return change(() => (shown ? { shown, asleep: false } : { shown }));
    },
    /** What she is telling herself, so that nobody else does. */
    tellsNews,
    tells: (what) => tells && !talk && (what === 'memory' ? !idle || Boolean(warning) : (comment === 'obsidian' || coming) && !warning),
  };
}

const EYES = [64, 106].map((x) => (
  <g key={x}>
    <g class="open">
      <circle cx={x} cy="74" r="15" fill="#fff" />
      <g class="pupil"><circle class="dark" cx={x} cy="75" r="7.500" /><circle cx={x + 2.6} cy="72" r="2.200" fill="#fff" /></g>
      <path class="line" d={`M${x - 15} 70a15.500 15.500 0 0 1 30 0M${x - 13} 64l-6-6M${x} 58.500v-9M${x + 13} 64l6-6`} />
    </g>
    <path class="line shut" d={`M${x - 15} 74q15 13 30 0M${x - 11} 78l-5 7M${x} 81v9M${x + 11} 78l5 7`} />
    <path class="line merry" d={`M${x - 15} 80q15 -20 30 0M${x - 12} 73l-6-5M${x} 69.500v-9M${x + 12} 73l6-5`} />
  </g>
));

/** Eyes and head follow the pointer, and she blinks. Only while somebody can see it. */
function useLife(svg, awake) {
  const still = useMedia('(prefers-reduced-motion: reduce)');
  useEffect(() => {
    if (still || !awake) return undefined;
    const el = svg.current;
    const head = el.querySelector('.head');
    const pupils = [...el.querySelectorAll('.pupil')];
    let frame = 0;
    let timer = 0;
    let at = null;
    // Read once and after a change of size or place, not with every movement.
    let box = null;
    const look = () => {
      frame = 0;
      box ??= el.getBoundingClientRect();
      const dx = at.x - (box.left + box.width / 2);
      const dy = at.y - (box.top + box.height / 3);
      const far = Math.hypot(dx, dy) || 1;
      const step = Math.min(1, far / 90) * 6;
      const move = `translate(${(dx / far * step).toFixed(1)}px, ${(dy / far * step).toFixed(1)}px)`;
      const turn = `rotate(${Math.max(-6, Math.min(6, dx / 70)).toFixed(1)}deg)`;
      if (pupils[0].style.transform !== move) for (const pupil of pupils) pupil.style.transform = move;
      if (head.style.transform !== turn) head.style.transform = turn;
    };
    const follow = (event) => {
      at = { x: event.clientX, y: event.clientY };
      frame ||= requestAnimationFrame(look);
    };
    const moved = () => { box = null; };
    const blink = () => {
      el.classList.add('blink');
      timer = setTimeout(() => {
        el.classList.remove('blink');
        timer = setTimeout(blink, 2600 + Math.random() * 3200);
      }, 130);
    };
    const stop = () => {
      clearTimeout(timer);
      cancelAnimationFrame(frame);
      frame = 0;
      el.classList.remove('blink');
      removeEventListener('pointermove', follow);
    };
    const start = () => {
      stop();
      if (document.visibilityState !== 'visible') return;
      addEventListener('pointermove', follow, { passive: true });
      timer = setTimeout(blink, 2200);
    };
    start();
    document.addEventListener('visibilitychange', start);
    addEventListener('resize', moved);
    addEventListener('scroll', moved, { passive: true, capture: true });
    const size = new ResizeObserver(moved);
    size.observe(document.body);
    return () => {
      stop();
      document.removeEventListener('visibilitychange', start);
      removeEventListener('resize', moved);
      removeEventListener('scroll', moved, { capture: true });
      size.disconnect();
      head.style.transform = '';
      for (const pupil of pupils) pupil.style.transform = '';
    };
  }, [still, awake]);
}

/**
 * She in one of three places: "scene", as the lamp beside the books; "side",
 * standing on the table at the right of a tall pile; or "sill", peeking from it.
 */
export function Candela({ place = 'scene', popup }) {
  const her = useContext(Her);
  // In the popup she peeks from the bottom instead.
  if (her && popup) return null;
  if (!her) return place === 'scene' ? <Lamp /> : null;
  return <Figure her={her} place={place} />;
}

/** The table under the screens that have none, so that she has where to peek from. */
export function Sill({ solid }) {
  const her = useContext(Her);
  // She stands in front of the wall, but never in front of something to read.
  const [text, setText] = useState(false);
  useEffect(() => {
    if (solid || !her) return undefined;
    const observer = new IntersectionObserver(([entry]) => setText(entry.isIntersecting), { rootMargin: `${72 - innerHeight}px 0px 0px 0px` });
    for (const el of document.querySelectorAll('.say')) observer.observe(el);
    return () => observer.disconnect();
  }, [solid, !her, her?.said]);
  if (!her) return null;
  return <div class={`table foot lone${solid || her.said ? '' : text ? ' clear full' : ' clear'}`}><Figure her={her} place="sill" /></div>;
}

function Figure({ her, place }) {
  const { said, mood, awake, candela, held, act } = her;
  const svg = useRef();
  const who = useRef();
  const light = useRef();
  const [pull, setPull] = useState(0);
  const sill = place === 'sill';
  const cord = !sill || her.cord;
  useLife(svg, awake);

  // Measured with every change, before it is painted, and when the page moves.
  const words = said?.text;
  const last = useRef();
  const measure = useRef();
  measure.current = (why) => {
    // In the lower part of the window the table covers what is behind it.
    const table = who.current.closest('.foot') ? null : document.querySelector('.foot');
    const end = Math.min(innerHeight, table?.getBoundingClientRect().top ?? innerHeight);
    const el = light.current ?? who.current;
    // Her words grow from their lower edge when they appear.
    const { bottom } = el.getBoundingClientRect();
    const top = bottom - el.offsetHeight;
    // Peeking, a part of her is always behind the table. Her words are read whole.
    const enough = light.current ? 0.9 : 0.7;
    her.measured(Math.min(bottom, end) - Math.max(top, 0) >= el.offsetHeight * enough, why);
  };
  useLayoutEffect(() => {
    const fresh = Boolean(words) && last.current !== words;
    last.current = words;
    measure.current({ fresh });
  });
  useEffect(() => {
    let frame = 0;
    const why = {};
    const soon = (reason) => () => {
      why[reason] = true;
      frame ||= requestAnimationFrame(() => {
        frame = 0;
        measure.current({ ...why });
        why.moved = why.resized = false;
      });
    };
    const [moved, resized, shifted] = ['moved', 'resized', 'shifted'].map(soon);
    addEventListener('scroll', moved, { passive: true });
    addEventListener('resize', resized);
    // A notice above, or the pile, may push her.
    const size = new ResizeObserver(shifted);
    for (const el of [document.body, ...document.querySelectorAll('main, main > *')]) size.observe(el);
    return () => {
      cancelAnimationFrame(frame);
      removeEventListener('scroll', moved);
      removeEventListener('resize', resized);
      size.disconnect();
    };
  }, []);

  useLayoutEffect(() => {
    if (!held.current) return;
    held.current = false;
    // Unless the owner moved on to something else meanwhile.
    if (document.activeElement !== document.body && !document.activeElement.closest('.candela')) return;
    (light.current?.querySelector('button') ?? who.current.querySelector('.touch')).focus({ preventScroll: true });
  }, [said?.text]);

  const escape = (event) => {
    if (event.key !== 'Escape' || !her.talking) return;
    event.preventDefault();
    who.current.querySelector('.touch').focus({ preventScroll: true });
    act({ run: 'hush' });
  };
  return (
    <div class={`candela ${place}`} onKeyDown={escape}>
      <div class="who" ref={who}>
        <svg class="lamp her" data-mood={mood} ref={svg} viewBox={!sill ? '0 0 170 244' : cord ? '18 8 176 144' : '18 8 134 144'} aria-hidden="true">
          {!sill && <circle class="glow" cx="85" cy="86" r="132" />}
          <path class="post" d={sill ? 'M79 100h12v60H79z' : 'M79 100h12v130H79zM36 244a49 26 0 0 1 98 0z'} />
          {cord && (
            <g class="string" key={pull} data-pulled={pull > 0 || undefined}>
              <path class="post" d={sill ? 'M139 100h30v3h-30zM168 100h3v32h-3z' : 'M116 114h3v34h-3z'} />
              <circle class="post" cx={sill ? 169.5 : 117.5} cy={sill ? 135 : 151} r="6" />
            </g>
          )}
          <g class="head">
            <path class="shade" d="M53 22a10 10 0 0 1 10-8h44a10 10 0 0 1 10 8l27 84a8 8 0 0 1-8 10H34a8 8 0 0 1-8-10z" />
            {EYES}
            <path class="line smile" d="M77 97q8 6 16 0" />
            <path class="dark laugh" d="M74 94h22a11 11 0 0 1-22 0z" />
            <ellipse class="dark gasp" cx="85" cy="100" rx="5" ry="6" />
            <path class="line brow" d="M52 47l12-6M118 47l-12-6" />
          </g>
        </svg>
        <Button class="touch" aria-expanded={awake ? her.talking : undefined} aria-label={candela.asleep ? 'Despertar a Candela' : 'Preguntarle a Candela'} onPress={her.touch} />
        {cord && <Button class="cord" aria-label={candela.asleep ? 'Encender a Candela' : 'Apagar a Candela'} onPress={() => { setPull(pull + 1); her.toggle(); }} />}
      </div>
      {said && (
        <div class="light" role="group" aria-label="Candela dice" ref={light}>
          <p>{said.text}</p>
          {said.acts.length > 0 && (
            <div class={said.list ? 'questions' : 'replies'}>
              {said.acts.map((entry) => <Button key={entry.label} onPress={() => act(entry)}>{entry.label}</Button>)}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
