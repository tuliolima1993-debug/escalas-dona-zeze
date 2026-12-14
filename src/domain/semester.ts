/**
 * Escala semestral: gera os 6 meses de uma vez, mês a mês, usando o mesmo motor da escala mensal
 * (mesmas regras: Clonagem, transporte, férias, sábados seguidos). O equilíbrio é feito no semestre
 * inteiro: cada mês considera quantas vezes cada pessoa já foi escalada nos meses anteriores do semestre.
 */
import { monthStart, saturdaysOfMonth } from './dates';
import { buildGenerateInput, resultToCommit } from './generate-input';
import { commitMonth, type CommitPayload } from './mutations';
import { generateSchedule } from './scheduler';
import { dayViewsFor, lastWorkedBefore, pastParticipations } from './stats';
import { validateMonth, type Issue } from './validate';
import type { ISODate, Snapshot } from './types';

export interface YM { year: number; month: number }

export const semesterMonths = (year: number, month: number): YM[] =>
  Array.from({ length: 6 }, (_, i) => {
    const d = new Date(year, month - 1 + i, 1);
    return { year: d.getFullYear(), month: d.getMonth() + 1 };
  });

export const semesterLabel = (year: number, month: number) => {
  const ms = semesterMonths(year, month);
  const n = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
  const a = ms[0], b = ms[5];
  return `${n[a.month - 1]}/${a.year} a ${n[b.month - 1]}/${b.year}`;
};

/** Semestres (janeiro e julho) que ainda não terminaram, a partir de hoje. */
export function upcomingSemesters(today: ISODate, count = 3): YM[] {
  const y = Number(today.slice(0, 4)), m = Number(today.slice(5, 7));
  const out: YM[] = [];
  for (let yy = y; out.length < count; yy++) {
    for (const mm of [1, 7]) {
      const endKey = yy * 12 + mm + 5, nowKey = y * 12 + m;
      if (endKey - nowKey >= 1 && out.length < count) out.push({ year: yy, month: mm });
    }
  }
  return out;
}

const isClosed = (s: Snapshot, ym: YM) => s.schedules.find((x) => x.year === ym.year && x.month === ym.month)?.status === 'closed';

/**
 * Simula o semestre inteiro. Meses encerrados e sábados bloqueados ficam como estão.
 * Devolve um snapshot "rascunho" com os 6 meses preenchidos (nada é salvo).
 */
export function generateSemester(s: Snapshot, start: YM, perDay: number): Snapshot {
  const months = semesterMonths(start.year, start.month);
  const semStart = monthStart(start.year, start.month);
  let sim: Snapshot = structuredClone(s);
  // no rascunho o semestre é a referência; cotas mensais antigas não se aplicam
  for (const sc of sim.schedules) if (months.some((m) => m.year === sc.year && m.month === sc.month)) sc.useQuotas = false;
  for (const ym of months) {
    if (isClosed(sim, ym)) continue;
    const ideal = Math.min(perDay, sim.settings.maxPerDay);
    let best: Snapshot | null = null;
    // se o limite mensal por pessoa não permitir completar os sábados, aceita uma vez a mais (até 5)
    for (let cap = sim.settings.maxPerMonth; cap <= 5; cap++) {
      const input = buildGenerateInput(sim, ym.year, ym.month, { idealPerDay: ideal, maxPerMonth: cap, quotas: undefined });
      input.history = [
        ...pastParticipations(sim, monthStart(ym.year, ym.month), 0).filter((p) => p.date >= semStart),
        ...catchUp(sim, semStart, monthStart(ym.year, ym.month), ideal),
      ];
      const next = commitMonth(sim, resultToCommit(generateSchedule(input), ym.year, ym.month));
      best = next;
      const short = dayViewsFor(next, ym.year, ym.month).some(
        (d) => d.kind !== 'extra' && !d.locked && d.members.filter((m) => m.employeeId).length < ideal,
      );
      if (!short) break;
    }
    sim = best!;
  }
  return sim;
}

/**
 * Quem ficou indisponível no começo do semestre (admissão, treinamento, férias) recebe participações
 * "fictícias" equivalentes à média do período — assim divide o semestre de forma proporcional ao tempo
 * disponível, em vez de compensar tudo de uma vez nos meses seguintes.
 */
function catchUp(s: Snapshot, from: ISODate, before: ISODate, perDay: number) {
  const active = s.employees.filter((e) => e.status === 'active');
  const sats: ISODate[] = [];
  for (let d = new Date(from + 'T12:00:00'); ; d.setMonth(d.getMonth() + 1)) {
    const k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
    if (k >= before) break;
    sats.push(...saturdaysOfMonth(d.getFullYear(), d.getMonth() + 1));
  }
  const out: { employeeId: string; date: ISODate }[] = [];
  for (const e of active) {
    const off = sats.filter((d) => (e.admissionDate && d < e.admissionDate) || s.unavailability.some((u) => u.employeeId === e.id && d >= u.startDate && d <= u.endDate));
    const n = Math.round((off.length * perDay) / Math.max(active.length, 1));
    for (let i = 0; i < n; i++) out.push({ employeeId: e.id, date: from });
  }
  return out;
}

/** Colunas do semestre: todos os sábados (e datas extras) dos 6 meses. */
export function semesterDays(s: Snapshot, start: YM) {
  return semesterMonths(start.year, start.month).flatMap((ym) =>
    dayViewsFor(s, ym.year, ym.month).map((d) => ({ ...d, ym })),
  );
}

/** Quantos sábados cada pessoa pode fazer no semestre (descontando férias, treinamento, admissão). */
export function availableSaturdays(s: Snapshot, start: YM, employeeId: string): number {
  const sats = semesterMonths(start.year, start.month).flatMap((m) => saturdaysOfMonth(m.year, m.month));
  const emp = s.employees.find((e) => e.id === employeeId);
  return sats.filter(
    (d) =>
      !(emp?.admissionDate && d < emp.admissionDate) &&
      !s.unavailability.some((u) => u.employeeId === employeeId && d >= u.startDate && d <= u.endDate),
  ).length;
}

/** Sugestão de quantos sábados cada pessoa deve fazer, proporcional à disponibilidade. */
export function semesterTargets(s: Snapshot, start: YM, perDay: number): Record<string, number> {
  const active = s.employees.filter((e) => e.status === 'active');
  const sats = semesterMonths(start.year, start.month).reduce((n, m) => n + saturdaysOfMonth(m.year, m.month).length, 0);
  const slots = sats * Math.min(perDay, s.settings.maxPerDay);
  const avail = Object.fromEntries(active.map((e) => [e.id, availableSaturdays(s, start, e.id)]));
  const total = Object.values(avail).reduce((a, b) => a + b, 0) || 1;
  return Object.fromEntries(active.map((e) => [e.id, (slots * avail[e.id]) / total]));
}

/** Validação mês a mês (mesmas regras da tela Escalas). */
export function semesterIssues(s: Snapshot, start: YM, today: ISODate): { ym: YM; issues: Issue[] }[] {
  return semesterMonths(start.year, start.month).map((ym) => ({
    ym,
    issues: validateMonth(dayViewsFor(s, ym.year, ym.month), {
      employees: s.employees, skills: s.skills, unavailability: s.unavailability, requirements: s.requirements,
      settings: { ...s.settings }, lastWorkedBefore: lastWorkedBefore(s, monthStart(ym.year, ym.month)), today,
    }),
  }));
}

/** O que salvar: para cada mês não encerrado, todos os sábados não bloqueados com a equipe do rascunho. */
export function semesterCommits(draft: Snapshot, start: YM): CommitPayload[] {
  return semesterMonths(start.year, start.month)
    .filter((ym) => !isClosed(draft, ym))
    .map((ym) => ({
      year: ym.year,
      month: ym.month,
      days: dayViewsFor(draft, ym.year, ym.month)
        .filter((d) => !d.locked && (d.workDay || d.members.length))
        .map((d) => ({
          date: d.date,
          startTime: d.startTime,
          endTime: d.endTime,
          members: d.members.map((m) => ({ employeeId: m.employeeId, activityId: m.activityId, reservedLabel: m.reservedLabel, requiredSkillId: m.requiredSkillId })),
        })),
    }));
}
