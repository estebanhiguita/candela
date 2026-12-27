// Turns untrusted page data into short plain text, with rules used without AI.
import { hostOf } from './url.js';

export const KINDS = ['leer', 'hacer', 'consultar'];

/** One line of visible text without control or direction-changing characters. */
export function oneLine(value, limit) {
  if (typeof value !== 'string') return '';
  const text = value.slice(0, limit * 8).replace(/\s+/gu, ' ')
    .replace(/(?!\u200d)[\p{Cc}\p{Cf}\p{Cs}\p{Co}]/gu, '').trim();
  const chars = Array.from(text);
  return chars.length <= limit ? text : `${chars.slice(0, limit - 1).join('').trimEnd()}…`;
}

const DO = /\b(carrito|checkout|cart|comprar|inscr[ií]b\w*|inscripci[oó]n|reg[ií]str\w*|formulario|form|apply|aplicar|postul\w*|convocatoria|pagar|reserv\w*|booking|encuesta|survey|solicitud|matr[ií]cula)\b/i;
const LOOKUP = /\b(docs?|documentaci[oó]n|documentation|reference|referencia|api|wiki\w*|manual|precios|pricing|tarifas|horarios?|calculadora|diccionario)\b/i;

export function guess({ url, title, words }) {
  const label = `${title} ${hostOf(url)} ${new URL(url).pathname}`.replace(/[-_./]/g, ' ');
  const kind = DO.test(label) ? 'hacer' : LOOKUP.test(label) ? 'consultar' : 'leer';
  return {
    kind,
    task: kind === 'hacer' ? oneLine(`Terminar lo pendiente en «${oneLine(title, 80)}»`, 120) : '',
    minutes: kind === 'leer' ? readingMinutes(words) : kind === 'hacer' ? 15 : 5,
  };
}

export function readingMinutes(words) {
  return Math.min(60, Math.max(2, Math.ceil((Number(words) || 0) / 200)));
}

/** Accept a model answer only if it has exactly the expected shape. */
export function checkAnswer(raw) {
  let data;
  try {
    data = typeof raw === 'string' ? JSON.parse(raw) : raw;
  } catch {
    return null;
  }
  if (!data || !KINDS.includes(data.tipo)) return null;
  const task = data.tipo === 'hacer' ? oneLine(data.tarea, 120) : '';
  if (data.tipo === 'hacer' && !task) return null;
  const minutes = Number.isInteger(data.minutos) ? Math.min(240, Math.max(1, data.minutos)) : null;
  return { kind: data.tipo, task, minutes, summary: oneLine(data.resumen, 280) };
}
