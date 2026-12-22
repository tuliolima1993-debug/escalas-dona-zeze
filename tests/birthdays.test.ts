import { describe, expect, it } from 'vitest';
import { birthdayMarks, parseBirthdayList } from '../src/domain/birthdays';
import { seedSnapshot } from '../src/domain/seed';
import { generateSemester, semesterDays } from '../src/domain/semester';

// dados fictícios (os reais ficam só no banco do sistema)
const LIST = `
Funcionário                                Aniversário   Cargo
TATIANA ALMEIDA DA SILVA                   09/01         ASSISTENTE
DAVID VITOR DA SILVA ANDRADE               25/04         AUXILIAR
EDIANE MACEDO PAZ DE LIMA                  19/03         AUXILIAR
FULANO DE TAL QUE NAO ESTA NO SISTEMA      10/04         PEDREIRO
`;

describe('aniversários', () => {
  it('reconhece só quem está cadastrado', () => {
    const s = seedSnapshot();
    const f = parseBirthdayList(LIST, s.employees);
    expect(f.map((x) => x.employeeId)).toEqual(expect.arrayContaining(['em-tatiana', 'em-ediane']));
    expect(f.some((x) => /David/.test(x.name) && x.mmdd === '04-25')).toBe(true); // "Vitor" x "Victor"
    expect(f.length).toBe(3);
  });
  it('sábado e sexta bloqueiam o sábado; o gerador respeita', () => {
    let s = seedSnapshot();
    s = { ...s, settings: { ...s.settings, print: { ...s.settings.print, birthdays: { 'em-tatiana': '01-09', 'em-ediane': '03-19' } } } };
    const marks = birthdayMarks(s, '2027-01-01', '2027-06-30');
    expect(marks).toEqual(expect.arrayContaining([
      expect.objectContaining({ employeeId: 'em-tatiana', saturday: '2027-01-09', weekday: 'sáb', blocks: true }),
      expect.objectContaining({ employeeId: 'em-ediane', birthday: '2027-03-19', saturday: '2027-03-20', weekday: 'sex', blocks: true }),
    ]));
    const d = generateSemester(s, { year: 2027, month: 1 }, 4);
    const day = (iso: string) => semesterDays(d, { year: 2027, month: 1 }).find((x) => x.date === iso)!;
    expect(day('2027-01-09').members.some((m) => m.employeeId === 'em-tatiana')).toBe(false);
    expect(day('2027-03-20').members.some((m) => m.employeeId === 'em-ediane')).toBe(false);
  });
});

it('aniversário no domingo: só aviso, no sábado da véspera', () => {
  const s = seedSnapshot();
  s.settings.print.birthdays = { 'em-tatiana': '04-25' };
  expect(birthdayMarks(s, '2027-04-01', '2027-04-30')).toEqual([expect.objectContaining({ saturday: '2027-04-24', weekday: 'dom', blocks: false })]);
});

it('aceita nome da lista incompleto, se for inconfundível', () => {
  const s = seedSnapshot();
  const f = parseBirthdayList('EDIANE MACEDO PAZ   20/03\nTATIANA   09/01', s.employees);
  expect(f.map((x) => x.employeeId)).toEqual(['em-ediane']); // "TATIANA" sozinho é pouco para ter certeza
});
