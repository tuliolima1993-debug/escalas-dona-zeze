import { describe, expect, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { buildGenerateInput, resultToCommit } from '../src/domain/generate-input';
import { commitMonth, saveExtraDay } from '../src/domain/mutations';
import { generateSchedule } from '../src/domain/scheduler';
import { seedSnapshot } from '../src/domain/seed';
import { buildDocModel, renderAttendancePdf, renderTermPdf } from '../src/features/print/docs';

function month(y: number, m: number, extra = false) {
  let s = seedSnapshot();
  s.settings.maxPerMonth = 3;
  if (extra) s = saveExtraDay(s, { date: `${y}-${String(m).padStart(2, '0')}-02`, label: 'Feriado — rega', startTime: '07:00', endTime: '09:00', idealSize: 2, countsInQuota: true, requirements: [] });
  const r = generateSchedule(buildGenerateInput(s, y, m));
  return commitMonth(s, resultToCommit(r, y, m));
}

describe('documentos: lista de presença e termo de ciência', () => {
  for (const [label, y, m, extra] of [['4 sábados', 2026, 12, false], ['5 sábados + data extra', 2026, 11, true]] as const) {
    it(`cabem em uma página (${label})`, () => {
      const s = month(y, m, extra);
      // autorizados sem escala + nomes longos
      s.employees.push({ ...s.employees[0], id: 'em-aut', fullName: 'Maria Aparecida dos Santos Albuquerque Ferreira', shortName: 'Maria A.' });
      const model = buildDocModel(s, y, m, ['em-aut']);
      expect(model.people.some((p) => p.authorizedOnly)).toBe(true);
      const a = renderAttendancePdf(model);
      expect(a.doc.getNumberOfPages()).toBe(1);
      expect(a.bottom).toBeLessThanOrEqual(a.limit + 0.01);
      expect(a.rowH).toBeGreaterThanOrEqual(7);
      const t = renderTermPdf(model);
      expect(t.doc.getNumberOfPages()).toBe(1);
      expect(t.bottom).toBeLessThanOrEqual(t.limit + 0.01);
      expect(t.rowH).toBeGreaterThanOrEqual(8);
      // termo só com escalados
      expect(t.people).toBe(model.people.filter((p) => !p.authorizedOnly).length + 1);
      mkdirSync('test-output', { recursive: true });
      writeFileSync(`test-output/presenca-${m}.pdf`, Buffer.from(a.doc.output('arraybuffer')));
      writeFileSync(`test-output/termo-${m}.pdf`, Buffer.from(t.doc.output('arraybuffer')));
    });
  }

  it('não inclui observações internas', () => {
    const s = month(2026, 12);
    s.employees.forEach((e) => { e.adminNotes = 'SEGREDO'; e.restrictions = 'RESTRITO'; });
    const json = JSON.stringify(buildDocModel(s, 2026, 12));
    expect(json).not.toMatch(/SEGREDO|RESTRITO/);
  });
});
