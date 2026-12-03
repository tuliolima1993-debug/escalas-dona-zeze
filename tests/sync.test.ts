import { describe, expect, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { buildGenerateInput, resultToCommit } from '../src/domain/generate-input';
import { commitMonth, swapAssignments, updateWorkDay, replaceAssignment } from '../src/domain/mutations';
import { generateSchedule } from '../src/domain/scheduler';
import { seedSnapshot } from '../src/domain/seed';
import { dayViewsFor } from '../src/domain/stats';
import { buildDocModel, intervalWeeks, renderIntervalPdf } from '../src/features/print/docs';
import { buildPrintModel } from '../src/features/print/model';
import type { Snapshot } from '../src/domain/types';

function month(y: number, m: number) {
  const s = seedSnapshot();
  s.settings.maxPerMonth = 3;
  return commitMonth(s, resultToCommit(generateSchedule(buildGenerateInput(s, y, m)), y, m));
}

/** Confere que escala impressa, lista/termo (assinaturas) e 5x2 mostram as mesmas pessoas e horários. */
function assertInSync(s: Snapshot, y: number, m: number, from: string) {
  const short = new Map(s.employees.map((e) => [e.fullName || e.shortName, e.shortName]));
  const pm = buildPrintModel(s, y, m, 'A4');
  const dm = buildDocModel(s, y, m);
  const weeks = intervalWeeks(dm, from);
  expect(pm.days.map((d) => d.date)).toEqual(dm.days.map((d) => d.date));
  for (const d of pm.days) {
    const onPrint = d.members.filter((x) => !x.pending).map((x) => x.name).sort();
    const onDocs = dm.people.filter((p) => p.dates.includes(d.date)).map((p) => short.get(p.name)!).sort();
    expect(onDocs, `assinaturas x escala em ${d.date}`).toEqual(onPrint);
    const dd = dm.days.find((x) => x.date === d.date)!;
    expect(d.shift ?? dd.shift).toBe(dd.shift);
    const w = weeks.find((x) => x.saturday === d.date);
    if (w) {
      expect(w.scheduled.map((n) => short.get(n)!).sort(), `5x2 x escala em ${d.date}`).toEqual(onPrint);
      expect(w.shift).toBe(dd.shift);
      expect(w.scheduled.length + w.others.length).toBe(dm.activeNames.length);
    }
  }
}

describe('sincronização: escala x assinaturas x 5x2', () => {
  it('logo após gerar o mês', () => {
    assertInSync(month(2026, 12), 2026, 12, '2026-12-16');
  });
  it('depois de troca, substituição e mudança de horário (tarde)', () => {
    let s = month(2027, 1);
    const days = dayViewsFor(s, 2027, 1);
    const a = days[0].members.find((x) => x.employeeId)!;
    const b = days[1].members.find((x) => x.employeeId && !days[0].members.some((y) => y.employeeId === x.employeeId))!;
    s = swapAssignments(s, a.key, b.key);
    s = updateWorkDay(s, days[2].date, { startTime: '14:00', endTime: '16:00' });
    const used = new Set(dayViewsFor(s, 2027, 1)[3].members.map((x) => x.employeeId));
    const free = s.employees.find((e) => e.status === 'active' && !used.has(e.id))!;
    const target = dayViewsFor(s, 2027, 1)[3].members.find((x) => x.employeeId)!;
    s = replaceAssignment(s, target.key, free.id, null);
    assertInSync(s, 2027, 1, '2026-12-16');
    const dm = buildDocModel(s, 2027, 1);
    expect(intervalWeeks(dm, '2026-12-16')[2].shift).toBe('14h às 16h');
    mkdirSync('test-output', { recursive: true });
    const r = renderIntervalPdf(dm, { from: '2026-12-16', longBreak: '2 horas', shortBreak: '1h36min', outsideNames: ['Givaldo', 'Valdenice Tavares', 'Felipe Francisco'] });
    writeFileSync('test-output/intervalos-sync.pdf', Buffer.from(r.doc.output('arraybuffer')));
  });
});
