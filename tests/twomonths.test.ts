import { describe, expect, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { seedSnapshot } from '../src/domain/seed';
import { generateSemester } from '../src/domain/semester';
import { buildPrintModel } from '../src/features/print/model';
import { renderTwoMonthsPdf } from '../src/features/print/twomonths';

describe('2 meses por folha', () => {
  it('gera uma folha com os dois meses (e aceita mês sem escala)', () => {
    const s = generateSemester(seedSnapshot(), { year: 2027, month: 1 }, 4);
    mkdirSync('test-output', { recursive: true });
    for (const paper of ['A4', 'A3'] as const) {
      const doc = renderTwoMonthsPdf([buildPrintModel(s, 2027, 1, paper), buildPrintModel(s, 2027, 2, paper)], paper);
      expect(doc.getNumberOfPages()).toBe(1);
      writeFileSync(`test-output/dois-meses-${paper}.pdf`, Buffer.from(doc.output('arraybuffer')));
    }
    const empty = renderTwoMonthsPdf([buildPrintModel(s, 2027, 6, 'A4'), buildPrintModel(s, 2027, 7, 'A4')], 'A4');
    expect(empty.getNumberOfPages()).toBe(1);
    writeFileSync('test-output/dois-meses-vazio.pdf', Buffer.from(empty.output('arraybuffer')));
  });
});
