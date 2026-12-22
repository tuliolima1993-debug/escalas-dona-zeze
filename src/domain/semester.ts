/**
 * Escala semestral: gera os 6 meses de uma vez, mês a mês, usando o mesmo motor da escala mensal
 * (mesmas regras: Clonagem, transporte, férias, sábados seguidos). O equilíbrio é feito no semestre
 * inteiro: cada mês considera quantas vezes cada pessoa já foi escalada nos meses anteriores do semestre.
 */
import { birthdayUnavailability } from './birthdays';
import { monthStart, saturdaysOfMonth } from './dates';
import { buildGenerateInput, resultToCommit } from './generate-input';
import { commitMonth, updateWorkDay, type CommitPayload } from './mutations';
import { generateSchedule } from './scheduler';
import { dayViewsFor, lastWorkedBefore, pastParticipations } from './stats';
import { countActivities, dayRequirements, validateMonth, type DayView, type Issue } from './validate';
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

/** Regras escolhidas na hora de gerar o semestre. */
export interface SemesterRules {
  perDay: number;
  /** Considerar férias e indisponibilidades já registradas. */
  considerUnavailability: boolean;
  /** Mínimo / máximo de sábados por pessoa no semestre (proporcional para quem entra depois). */
  minPerPerson: number | null;
  maxPerPerson: number | null;
  maxPerMonth: number;
  avoidConsecutive: boolean;
  /** Semanas mínimas entre dois sábados da mesma pessoa (0 = sem regra). */
  minGapWeeks: number;
  /** Horário dos sábados gerados (datas extras mantêm o próprio horário). */
  startTime: string;
  endTime: string;
}

export const defaultRules = (s: Snapshot, perDay = s.settings.idealPerDay): SemesterRules => ({
  perDay,
  considerUnavailability: true,
  minPerPerson: null,
  maxPerPerson: null,
  maxPerMonth: s.settings.maxPerMonth,
  avoidConsecutive: s.settings.avoidConsecutive,
  minGapWeeks: s.settings.minGapWeeks ?? 0,
  startTime: s.settings.startTime,
  endTime: s.settings.endTime,
});

export interface SemesterReport {
  below: { employeeId: string; name: string; count: number; min: number }[];
  above: { employeeId: string; name: string; count: number; max: number }[];
  short: ISODate[];
}

/** Compat: gera com as regras padrão. */
export function generateSemester(s: Snapshot, start: YM, perDay: number): Snapshot {
  return generateSemesterWithRules(s, start, defaultRules(s, perDay)).draft;
}

/** Limite proporcional ao tempo disponível no semestre (quem entra em fevereiro tem limite menor). */
function scaled(s: Snapshot, start: YM, id: string, v: number | null, round: (n: number) => number) {
  if (v == null) return null;
  const sats = semesterMonths(start.year, start.month).reduce((n, m) => n + saturdaysOfMonth(m.year, m.month).length, 0);
  return round((v * availableSaturdays(s, start, id)) / Math.max(sats, 1));
}

/**
 * Simula o semestre inteiro com as regras escolhidas. Meses encerrados e sábados bloqueados ficam
 * como estão. Devolve o rascunho (nada é salvo) e um relatório do que não foi possível cumprir.
 */
export function generateSemesterWithRules(s: Snapshot, start: YM, rules: SemesterRules): { draft: Snapshot; report: SemesterReport } {
  const months = semesterMonths(start.year, start.month);
  const semStart = monthStart(start.year, start.month);
  let sim: Snapshot = structuredClone(s);
  for (const sc of sim.schedules) if (months.some((m) => m.year === sc.year && m.month === sc.month)) sc.useQuotas = false;
  // sem considerar férias: o motor não enxerga as indisponibilidades (a data de admissão continua valendo)
  const realUnav = sim.unavailability;
  if (!rules.considerUnavailability) sim.unavailability = [];
  const active = sim.employees.filter((e) => e.status === 'active');
  const maxOf = Object.fromEntries(active.map((e) => [e.id, scaled(sim, start, e.id, rules.maxPerPerson, Math.round)]));
  const ideal = Math.min(rules.perDay, sim.settings.maxPerDay);

  for (const ym of months) {
    if (isClosed(sim, ym)) continue;
    const used = new Map<string, number>();
    for (const p of pastParticipations(sim, monthStart(ym.year, ym.month), 0)) if (p.date >= semStart) used.set(p.employeeId, (used.get(p.employeeId) ?? 0) + 1);
    let best: Snapshot | null = null;
    for (let cap = Math.max(1, rules.maxPerMonth); cap <= 5; cap++) {
      const quotas = rules.maxPerPerson != null
        ? Object.fromEntries(active.map((e) => [e.id, Math.max(0, Math.min(cap, (maxOf[e.id] ?? cap) - (used.get(e.id) ?? 0)))]))
        : undefined;
      const input = buildGenerateInput(sim, ym.year, ym.month, {
        idealPerDay: ideal, maxPerMonth: cap, quotas, avoidConsecutive: rules.avoidConsecutive, minGapWeeks: rules.minGapWeeks,
        startTime: rules.startTime || sim.settings.startTime, endTime: rules.endTime || sim.settings.endTime,
      });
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

  if (rules.minPerPerson != null) sim = enforceMin(sim, start, rules);
  sim.unavailability = realUnav;
  return { draft: sim, report: semesterReport(sim, start, rules) };
}

const countIn = (s: Snapshot, start: YM) => {
  const c = new Map<string, number>();
  for (const d of semesterDays(s, start)) if (d.kind !== 'extra') for (const m of d.members) if (m.employeeId) c.set(m.employeeId, (c.get(m.employeeId) ?? 0) + 1);
  return c;
};

/** Garante o mínimo: troca, em sábados livres, alguém que tem sobra por quem está abaixo do mínimo. */
function enforceMin(prev: Snapshot, start: YM, rules: SemesterRules): Snapshot {
  const s = structuredClone(prev);
  const active = s.employees.filter((e) => e.status === 'active');
  const minOf = Object.fromEntries(active.map((e) => [e.id, scaled(s, start, e.id, rules.minPerPerson, Math.floor) ?? 0]));
  const wd = new Map(s.workDays.map((w) => [w.id, w]));
  const closed = new Set(s.schedules.filter((x) => x.status === 'closed').map((x) => x.id));
  const isAvail = (id: string, date: ISODate) => {
    const e = s.employees.find((x) => x.id === id)!;
    if (e.admissionDate && date < e.admissionDate) return false;
    if (birthdayUnavailability(s, date, date).some((u) => u.employeeId === id)) return false;
    return !rules.considerUnavailability || !s.unavailability.some((u) => u.employeeId === id && date >= u.startDate && date <= u.endDate);
  };
  const gap = Math.max(rules.avoidConsecutive ? 2 : 1, rules.minGapWeeks || 0);
  for (let iter = 0; iter < 400; iter++) {
    const count = countIn(s, start);
    const under = active.filter((e) => (count.get(e.id) ?? 0) < minOf[e.id]).sort((a, b) => (count.get(a.id) ?? 0) - (count.get(b.id) ?? 0));
    if (!under.length) break;
    let moved = false;
    for (const p of under) {
      const sd = semesterDays(s, start);
      const semDates = new Set(sd.map((d) => d.date));
      const mine = sd.filter((d) => d.members.some((m) => m.employeeId === p.id)).map((d) => d.date);
      const farEnough = (date: ISODate) => mine.every((x) => Math.abs((Date.parse(x) - Date.parse(date)) / 6048e5) >= gap - 0.01);
      for (const a of s.assignments) {
        if (a.status !== 'active' || !a.employeeId || a.employeeId === p.id) continue;
        const w = wd.get(a.workDayId);
        if (!w || w.locked || w.kind === 'extra' || closed.has(w.scheduleId)) continue;
        if (!semDates.has(w.date)) continue;
        const cm = count.get(a.employeeId) ?? 0;
        if (cm <= (minOf[a.employeeId] ?? 0) || cm <= (count.get(p.id) ?? 0) + 1) continue;
        if (a.activityId && !p.skillIds.includes(a.activityId)) continue;
        if (a.requiredSkillId && !p.skillIds.includes(a.requiredSkillId)) continue;
        if (!isAvail(p.id, w.date) || !farEnough(w.date)) continue;
        if (s.assignments.some((x) => x.status === 'active' && x.workDayId === w.id && x.employeeId === p.id)) continue;
        a.employeeId = p.id;
        moved = true;
        break;
      }
      if (moved) break;
    }
    if (!moved) break;
  }
  return s;
}

export function semesterReport(s: Snapshot, start: YM, rules: SemesterRules): SemesterReport {
  const count = countIn(s, start);
  const active = s.employees.filter((e) => e.status === 'active');
  const below: SemesterReport['below'] = [], above: SemesterReport['above'] = [];
  for (const e of active) {
    const n = count.get(e.id) ?? 0;
    const mn = scaled(s, start, e.id, rules.minPerPerson, Math.floor);
    const mx = scaled(s, start, e.id, rules.maxPerPerson, Math.round);
    if (mn != null && n < mn) below.push({ employeeId: e.id, name: e.shortName, count: n, min: mn });
    if (mx != null && n > mx) above.push({ employeeId: e.id, name: e.shortName, count: n, max: mx });
  }
  const ideal = Math.min(rules.perDay, s.settings.maxPerDay);
  const short = semesterDays(s, start).filter((d) => d.kind !== 'extra' && !d.locked && d.members.filter((m) => m.employeeId).length < ideal).map((d) => d.date);
  return { below, above, short };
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

/** Muda o horário de todos os sábados do semestre (exceto bloqueados, meses encerrados e datas extras), sem mexer nas pessoas. */
export function setSemesterTime(prev: Snapshot, start: YM, startTime: string, endTime: string): Snapshot {
  let s = prev;
  for (const d of semesterDays(prev, start)) {
    if (d.kind === 'extra' || d.locked || isClosed(prev, d.ym)) continue;
    s = updateWorkDay(s, d.date, { startTime, endTime });
  }
  return s;
}

/** Atividades obrigatórias (ex.: Clonagem) com o nome e a cor. */
export function mandatorySkills(s: Snapshot) {
  return s.requirements
    .filter((r) => r.mandatory && r.minCount > 0)
    .map((r) => ({ ...r, skill: s.skills.find((k) => k.id === r.skillId) }))
    .filter((r): r is typeof r & { skill: NonNullable<typeof r.skill> } => !!r.skill);
}

/** Cobertura das atividades obrigatórias num sábado: o que falta (vazio = coberto). */
export function dayCoverage(s: Snapshot, d: DayView): { skillId: string; name: string; have: number; need: number }[] {
  const counts = countActivities(d);
  return dayRequirements(d, s.requirements)
    .filter((r) => r.mandatory && r.minCount > 0)
    .map((r) => ({ skillId: r.skillId, name: s.skills.find((k) => k.id === r.skillId)?.name ?? 'Atividade', have: counts[r.skillId]?.confirmed ?? 0, need: r.minCount }))
    .filter((x) => x.have < x.need);
}
