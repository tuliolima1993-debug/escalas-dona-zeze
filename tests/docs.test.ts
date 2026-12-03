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

describe('intervalos da jornada 5x2', () => {
  it('separa escalados (2h) e demais (1h36) por semana a partir de 16/12, em uma página', async () => {
    const { renderIntervalPdf, intervalWeeks } = await import('../src/features/print/docs');
    const s = month(2026, 12);
    s.employees.push({ ...s.employees[0], id: 'em-mariana', fullName: 'Mariana Serrão', shortName: 'Mariana Serrão' });
    const model = buildDocModel(s, 2026, 12);
    const weeks = intervalWeeks(model, '2026-12-16');
    expect(weeks.map((w) => w.saturday)).toEqual(['2026-12-19', '2026-12-26']);
    expect(weeks[0].weekStart).toBe('2026-12-16'); // regra começa numa quarta
    expect(weeks[0].weekEnd).toBe('2026-12-18');
    expect(weeks[1].weekStart).toBe('2026-12-21');
    for (const w of weeks) {
      expect(w.scheduled.length + w.others.length).toBe(model.activeNames.length);
      expect(w.others).toContain('Mariana Serrão');
    }
    const r = renderIntervalPdf(model, { from: '2026-12-16', longBreak: '2 horas', shortBreak: '1h36min', outsideNames: ['Luiz Carlos Sales de Oliveira', 'Paulo André Pereira de França', 'Givaldo', 'Felipe Francisco', 'Ruan Christian Sobral Sales', 'Valdice Deodata de Araujo', 'Valdenice Tavares'] });
    expect(r.doc.getNumberOfPages()).toBe(2); // semanas + calendário
    expect(r.bottom).toBeLessThanOrEqual(r.limit + 0.01);
    writeFileSync('test-output/intervalos-12.pdf', Buffer.from(r.doc.output('arraybuffer')));
  });
  it('mês inteiro na regra (5 sábados): letra grande, no máximo 2 folhas, sem cortar semana', async () => {
    const { renderIntervalPdf } = await import('../src/features/print/docs');
    const s = month(2027, 1);
    const outsideNames = ['Luiz Carlos Sales de Oliveira', 'Paulo André Pereira de França', 'Givaldo', 'Felipe Francisco', 'Ruan Christian Sobral Sales', 'Valdice Deodata de Araujo', 'Valdenice Tavares', 'Responsável Administrativo'];
    const r = renderIntervalPdf(buildDocModel(s, 2027, 1), { from: '2026-12-16', longBreak: '2 horas', shortBreak: '1h36min', outsideNames });
    expect(r.weeks).toHaveLength(5);
    expect(r.doc.getNumberOfPages()).toBeLessThanOrEqual(3); // semanas (até 2) + calendário
    expect(r.bottom).toBeLessThanOrEqual(r.limit + 0.01);
    writeFileSync('test-output/intervalos-01.pdf', Buffer.from(r.doc.output('arraybuffer')));
  });
});
