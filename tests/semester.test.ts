import { describe, expect, it } from 'vitest';
import { seedSnapshot } from '../src/domain/seed';
import { generateSemester, semesterCommits, semesterDays, semesterIssues, semesterTargets } from '../src/domain/semester';
import { hasErrors } from '../src/domain/validate';
import { commitMonth } from '../src/domain/mutations';

function withVacancies() {
  const s = seedSnapshot();
  for (let i = 1; i <= 3; i++)
    s.employees.push({ id: `vaga-${i}`, fullName: `Vaga G&P ${i}`, shortName: `Vaga G&P ${i}`, registration: null, sectorId: s.sectors[0].id, skillIds: [], admissionDate: '2027-02-01', status: 'active', restrictions: null, maxPerMonth: null, adminNotes: null });
  return s;
}

describe('escala semestral', () => {
  const start = { year: 2027, month: 1 };
  it('preenche os 26 sábados, equilibra o semestre e respeita a data de início das vagas', () => {
    const s = withVacancies();
    const d = generateSemester(s, start, 4);
    const days = semesterDays(d, start).filter((x) => x.kind !== 'extra');
    expect(days.length).toBe(26);
    for (const x of days) expect(x.members.filter((m) => m.employeeId).length).toBe(4);
    const count = new Map<string, number>();
    for (const x of days) for (const m of x.members) if (m.employeeId) count.set(m.employeeId, (count.get(m.employeeId) ?? 0) + 1);
    const targets = semesterTargets(d, start, 4);
    for (const [id, t] of Object.entries(targets)) expect(Math.abs((count.get(id) ?? 0) - t), id).toBeLessThanOrEqual(1.1);
    for (const x of days.filter((y) => y.date < '2027-02-01')) expect(x.members.some((m) => m.employeeId?.startsWith('vaga'))).toBe(false);
    for (const r of semesterIssues(d, start, '2026-12-14')) expect(hasErrors(r.issues), `${r.ym.month}`).toBe(false);
    // salvar = aplicar os commits sobre o original produz a mesma escala
    let saved = s;
    for (const p of semesterCommits(d, start)) saved = commitMonth(saved, p);
    expect(semesterDays(saved, start).map((x) => x.members.map((m) => m.employeeId).join())).toEqual(semesterDays(d, start).map((x) => x.members.map((m) => m.employeeId).join()));

  });
});

describe('PDF do semestre', () => {
  it('gera grade + minhas datas', async () => {
    const { renderSemesterPdf } = await import('../src/features/print/semester');
    const { mkdirSync, writeFileSync } = await import('node:fs');
    const s = withVacancies();
    const { generateSemesterWithRules, defaultRules } = await import('../src/domain/semester');
    const d = generateSemesterWithRules(s, { year: 2027, month: 1 }, { ...defaultRules(s, 4), startTime: '14:00', endTime: '16:00' }).draft;
    expect(semesterDays(d, { year: 2027, month: 1 }).every((x) => x.startTime === '14:00' && x.endTime === '16:00')).toBe(true);
    const doc = renderSemesterPdf(d, { year: 2027, month: 1 });
    expect(doc.getNumberOfPages()).toBe(2);
    mkdirSync('test-output', { recursive: true });
    writeFileSync('test-output/semestre.pdf', Buffer.from(doc.output('arraybuffer')));
  });
});

describe('férias registradas depois da escala salva', () => {
  it('ao gerar de novo, a pessoa sai dos sábados das férias', () => {
    const start = { year: 2027, month: 1 };
    let s = generateSemester(seedSnapshot(), start, 4);
    const t = s.employees.find((e) => e.shortName.startsWith('Tatiana'))!;
    const inMarch = (x: typeof s) => semesterDays(x, start).filter((d) => d.date.startsWith('2027-03') && d.members.some((m) => m.employeeId === t.id)).length;
    expect(inMarch(s)).toBeGreaterThan(0);
    s = { ...s, unavailability: [...s.unavailability, { id: 'f', employeeId: t.id, startDate: '2027-03-01', endDate: '2027-03-31', reason: 'Férias' }] };
    expect(inMarch(generateSemester(s, start, 4))).toBe(0);
  });
});

describe('regras do semestre', () => {
  it('respeita mínimo e máximo por pessoa e pode ignorar férias', async () => {
    const { generateSemesterWithRules, defaultRules } = await import('../src/domain/semester');
    const start = { year: 2027, month: 1 };
    const s = withVacancies();
    const t = s.employees.find((e) => e.shortName.startsWith('Tatiana'))!;
    s.unavailability.push({ id: 'f', employeeId: t.id, startDate: '2027-03-01', endDate: '2027-03-31', reason: 'Férias' });
    const r = generateSemesterWithRules(s, start, { ...defaultRules(s, 4), minPerPerson: 8, maxPerPerson: 9 });
    expect(r.report.below).toEqual([]);
    expect(r.report.above).toEqual([]);
    const inMarch = (x: typeof s) => semesterDays(x, start).filter((d) => d.date.startsWith('2027-03') && d.members.some((m) => m.employeeId === t.id)).length;
    expect(inMarch(r.draft)).toBe(0);
    const r2 = generateSemesterWithRules(s, start, { ...defaultRules(s, 4), considerUnavailability: false });
    expect(r2.draft.unavailability.length).toBe(s.unavailability.length);
  });
});

describe('horário do semestre', () => {
  it('muda o horário de todos os sábados sem mexer nas pessoas', async () => {
    const { setSemesterTime } = await import('../src/domain/semester');
    const start = { year: 2027, month: 1 };
    const d = generateSemester(seedSnapshot(), start, 4);
    const t = setSemesterTime(d, start, '14:00', '16:00');
    expect(semesterDays(t, start).every((x) => x.startTime === '14:00' && x.endTime === '16:00')).toBe(true);
    expect(semesterDays(t, start).map((x) => x.members.map((m) => m.employeeId).join())).toEqual(semesterDays(d, start).map((x) => x.members.map((m) => m.employeeId).join()));
    let saved = seedSnapshot();
    for (const p of semesterCommits(t, start)) saved = commitMonth(saved, p);
    expect(semesterDays(saved, start).every((x) => x.startTime === '14:00')).toBe(true);
  });
});

describe('Clonagem no semestre', () => {
  it('todo sábado gerado tem a atividade obrigatória coberta', async () => {
    const { dayCoverage, mandatorySkills } = await import('../src/domain/semester');
    const s = withVacancies();
    expect(mandatorySkills(s).length).toBeGreaterThan(0);
    const d = generateSemester(s, { year: 2027, month: 1 }, 4);
    for (const day of semesterDays(d, { year: 2027, month: 1 })) expect(dayCoverage(d, day), day.date).toEqual([]);
  });
});
