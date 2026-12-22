/**
 * Aniversários: a pessoa não vem no sábado do aniversário e, se o aniversário cair numa sexta,
 * também não vem no sábado seguinte (para poder viajar). Ficam só na tela — nunca no papel.
 */
import type { Employee, ISODate, Snapshot, Unavailability } from './types';

const norm = (x: string) => x.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z ]/g, ' ').replace(/\s+/g, ' ').trim();
const STOP = new Set(['DA', 'DE', 'DO', 'DAS', 'DOS', 'E']);
/** Diferença de no máximo uma letra (troca, inclusão ou exclusão). */
function near(a: string, b: string) {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0, j = 0, diff = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++diff > 1) return false;
    if (a.length > b.length) i++; else if (b.length > a.length) j++; else { i++; j++; }
  }
  return diff + (a.length - i) + (b.length - j) <= 1;
}
const tokens = (x: string) => norm(x).split(' ').filter((t) => t && !STOP.has(t));

/** Lê linhas "NOME ... DD/MM" (cópia do relatório de aniversariantes) e casa com os colaboradores cadastrados. */
export function parseBirthdayList(text: string, employees: Employee[]) {
  const found: { employeeId: string; name: string; mmdd: string; source: string }[] = [];
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^(.*?)(\d{1,2})\/(\d{1,2})\b/);
    if (!m) continue;
    const listName = m[1].trim();
    if (tokens(listName).length < 2) continue;
    const dd = m[2].padStart(2, '0'), mo = m[3].padStart(2, '0');
    if (Number(mo) < 1 || Number(mo) > 12 || Number(dd) < 1 || Number(dd) > 31) continue;
    const lt = tokens(listName);
    // casa quando todas as palavras do nome cadastrado aparecem no nome da lista (ex.: "Jeisa Santos" ⊂ "JEISA SANTOS PORFIRIO"),
    // aceitando uma letra de diferença em palavras longas (ex.: "Victor" x "Vitor")
    const has = (t: string) => lt.some((x) => x === t || (t.length >= 5 && x.length >= 5 && near(x, t)));
    const cand = employees.filter((e) => {
      const et = tokens(e.fullName);
      if (et.length < 2 || et[0] !== lt[0]) return false;
      if (et.every(has)) return true;
      // nome da lista incompleto (ex.: faltou "JUNIOR"): todas as palavras da lista estão no cadastro, com pelo menos 3 palavras
      return lt.length >= 3 && lt.every((x) => et.some((t) => t === x || (t.length >= 5 && x.length >= 5 && near(x, t))));
    });
    if (cand.length === 1) found.push({ employeeId: cand[0].id, name: cand[0].fullName, mmdd: `${mo}-${dd}`, source: listName });
  }
  return found;
}

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const WD = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];

export interface BirthdayMark {
  employeeId: string;
  birthday: ISODate;
  weekday: string;
  /** Sábado da semana do aniversário (coluna da grade). */
  saturday: ISODate;
  /** true = não vem nesse sábado (aniversário no sábado ou na sexta). */
  blocks: boolean;
}

/** Aniversários que caem entre duas datas (inclusive), com o sábado da semana e se bloqueia. */
export function birthdayMarks(s: Snapshot, from: ISODate, to: ISODate): BirthdayMark[] {
  const b = s.settings.print?.birthdays ?? {};
  const out: BirthdayMark[] = [];
  const y0 = Number(from.slice(0, 4)), y1 = Number(to.slice(0, 4));
  for (const [employeeId, mmdd] of Object.entries(b)) {
    if (!/^\d{2}-\d{2}$/.test(mmdd)) continue;
    for (let y = y0 - 1; y <= y1; y++) {
      const d = new Date(`${y}-${mmdd}T12:00:00`);
      if (Number.isNaN(d.getTime()) || iso(d).slice(5) !== mmdd) continue; // 29/02 em ano comum
      const wd = d.getDay();
      const sat = new Date(d);
      // sábado da mesma semana; aniversário no domingo → o sábado da véspera
      sat.setDate(d.getDate() + (wd === 0 ? -1 : 6 - wd));
      const satIso = iso(sat);
      if (satIso < from || satIso > to) continue;
      out.push({ employeeId, birthday: iso(d), weekday: WD[wd], saturday: satIso, blocks: wd === 6 || wd === 5 });
    }
  }
  return out;
}

/** Folgas de aniversário como indisponibilidades (usadas só na geração; não são gravadas). */
export function birthdayUnavailability(s: Snapshot, from: ISODate, to: ISODate): Unavailability[] {
  return birthdayMarks(s, from, to)
    .filter((m) => m.blocks)
    .map((m) => ({ id: `aniv-${m.employeeId}-${m.saturday}`, employeeId: m.employeeId, startDate: m.saturday, endDate: m.saturday, reason: 'Aniversário' }));
}
