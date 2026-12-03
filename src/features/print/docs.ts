/**
 * Documentos de apoio, em PDF de uma página:
 *  - Lista de presença dos sábados (A4 paisagem): nomes × datas do mês, com entrada, saída e rubrica.
 *  - Termo de ciência da escala (A4 retrato): declaração + linha de assinatura por colaborador.
 * Somente informações operacionais (nunca observações internas).
 */
import { jsPDF } from 'jspdf';
import { format } from 'date-fns';
import { ptBR } from 'date-fns/locale';
import { fmtFull, fmtShift, fmtShort, fromISO, monthLabel } from '@/domain/dates';
import { dayViewsFor } from '@/domain/stats';
import { commonShift, headerShiftText } from './model';
import { periodOf } from './layout';

const PERIOD_RGB: Record<string, [number, number, number]> = { 'MANHÃ': [21, 94, 117], TARDE: [180, 83, 9], NOITE: [67, 56, 202] };
import type { Snapshot } from '@/domain/types';

const GREEN: [number, number, number] = [6, 78, 59];
const LIGHT: [number, number, number] = [236, 253, 245];
const GRID: [number, number, number] = [148, 163, 184];

export interface DocPerson {
  id: string;
  name: string;
  shortName: string;
  sector: string;
  dates: string[]; // datas em que está escalado(a) no mês
  authorizedOnly: boolean; // incluído(a) por autorização prévia, sem escala
}

export interface DocModel {
  org: string;
  year: number;
  month: number;
  monthText: string; // "DEZEMBRO DE 2026"
  shift: string; // "06h às 09h" — vazio quando as datas têm horários diferentes
  days: { date: string; label: string; extra: boolean; shift: string; start: string }[];
  people: DocPerson[];
  /** Todos os colaboradores ativos (nome na escala), para documentos de jornada. */
  activeNames: { id: string; name: string }[];
}

export function buildDocModel(s: Snapshot, year: number, month: number, authorizedIds: string[] = []): DocModel {
  const days = dayViewsFor(s, year, month);
  const sector = new Map(s.sectors.map((x) => [x.id, x.name]));
  const byEmp = new Map<string, string[]>();
  for (const d of days) for (const m of d.members) if (m.employeeId) byEmp.set(m.employeeId, [...(byEmp.get(m.employeeId) ?? []), d.date]);
  const people: DocPerson[] = s.employees
    .filter((e) => byEmp.has(e.id) || authorizedIds.includes(e.id))
    .map((e) => ({
      id: e.id,
      name: e.fullName || e.shortName,
      shortName: e.shortName,
      sector: sector.get(e.sectorId ?? '') ?? '',
      dates: byEmp.get(e.id) ?? [],
      authorizedOnly: !byEmp.has(e.id),
    }))
    .sort((a, b) => Number(a.authorizedOnly) - Number(b.authorizedOnly) || a.name.localeCompare(b.name));
  return {
    org: s.settings.orgName.toUpperCase(),
    year,
    month,
    monthText: monthLabel(year, month).toUpperCase(),
    shift: commonShift(days.map((d) => fmtShift(d.startTime, d.endTime)), fmtShift(s.settings.startTime, s.settings.endTime)),
    days: days.map((d) => ({
      date: d.date,
      extra: d.kind === 'extra',
      shift: fmtShift(d.startTime, d.endTime),
      start: d.startTime,
      label: `${format(fromISO(d.date), 'EEE', { locale: ptBR }).replace('.', '').toUpperCase()} ${fmtShort(d.date)}`,
    })),
    people,
    activeNames: s.employees.filter((e) => e.status === 'active').map((e) => ({ id: e.id, name: e.fullName || e.shortName })).sort((a, b) => a.name.localeCompare(b.name)),
  };
}

const titleCase = (t: string) =>
  t.toLowerCase().split(' ').map((w, i) => (i > 0 && ['de', 'da', 'do', 'das', 'dos', 'e'].includes(w) ? w : w.charAt(0).toUpperCase() + w.slice(1))).join(' ');

/** Reduz a fonte até o texto caber na largura. */
function fitText(doc: jsPDF, text: string, maxW: number, start: number, min = 6) {
  let pt = start;
  doc.setFontSize(pt);
  while (pt > min && doc.getTextWidth(text) > maxW) doc.setFontSize((pt -= 0.25));
  return pt;
}

function header(doc: jsPDF, W: number, m: number, title: string, model: DocModel, h = 20) {
  doc.setFillColor(...GREEN);
  doc.roundedRect(m, m, W - 2 * m, h, 3, 3, 'F');
  doc.setTextColor(167, 243, 208);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text(model.org, m + 6, m + h * 0.33, { baseline: 'middle', charSpace: 0.4 });
  doc.setTextColor(255, 255, 255);
  fitText(doc, title, (W - 2 * m) * 0.62, 16, 10);
  doc.text(title, m + 6, m + h * 0.7, { baseline: 'middle' });
  doc.setFontSize(16);
  doc.text(model.monthText, W - m - 6, m + h * 0.38, { baseline: 'middle', align: 'right' });
  doc.setFontSize(10);
  doc.setTextColor(167, 243, 208);
  doc.text(headerShiftText(model.shift), W - m - 6, m + h * 0.75, { baseline: 'middle', align: 'right' });
}

/** Lista de presença dos sábados — A4 paisagem, uma página. */
export function renderAttendancePdf(model: DocModel, blankRows = 2) {
  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'landscape' });
  doc.setProperties({ title: `Lista de presença — ${model.monthText}` });
  const W = 297, H = 210, m = 10;
  header(doc, W, m, 'LISTA DE PRESENÇA — SÁBADOS', model);

  const top = m + 26;
  const footerH = 16;
  const numW = 7, nameW = 62, sectorW = 24;
  const daysW = W - 2 * m - numW - nameW - sectorW;
  const nDays = Math.max(1, model.days.length);
  const dayW = daysW / nDays;
  const sub = ['Entrada', 'Saída', 'Rubrica'];
  const subW = [dayW * 0.28, dayW * 0.28, dayW * 0.44];
  const head1 = 12, head2 = 6;
  const rows = model.people.length + blankRows;
  const avail = H - m - footerH - (top + head1 + head2);
  const rowH = Math.min(11, avail / Math.max(rows, 1));
  const namePt = Math.max(6.5, Math.min(10, rowH * 1.25));

  // Cabeçalho da tabela
  const x0 = m;
  doc.setDrawColor(...GRID);
  doc.setLineWidth(0.25);
  doc.setFillColor(...LIGHT);
  doc.rect(x0, top, W - 2 * m, head1 + head2, 'FD');
  doc.setTextColor(2, 44, 34);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.text('Nº', x0 + numW / 2, top + (head1 + head2) / 2, { align: 'center', baseline: 'middle' });
  doc.text('COLABORADOR', x0 + numW + 2, top + (head1 + head2) / 2, { baseline: 'middle' });
  doc.text('SETOR', x0 + numW + nameW + 2, top + (head1 + head2) / 2, { baseline: 'middle' });
  model.days.forEach((d, i) => {
    const dx = x0 + numW + nameW + sectorW + i * dayW;
    doc.setFont('helvetica', 'bold');
    const dayHead = d.extra ? `${d.label} (EXTRA)` : d.label;
    fitText(doc, dayHead, dayW - 2, 8.5, 5.5);
    doc.text(dayHead, dx + dayW / 2, top + 3.4, { align: 'center', baseline: 'middle' });
    // horário em destaque, com a cor do período
    const pc = PERIOD_RGB[periodOf(d.start)];
    const pillText = `${periodOf(d.start)} · ${d.shift}`;
    fitText(doc, pillText, dayW - 4, 8.5, 5.5);
    const pw = Math.min(dayW - 2, doc.getTextWidth(pillText) + 4);
    doc.setFillColor(...pc);
    doc.roundedRect(dx + (dayW - pw) / 2, top + 5.6, pw, 5, 2.5, 2.5, 'F');
    doc.setTextColor(255, 255, 255);
    doc.text(pillText, dx + dayW / 2, top + 8.1, { align: 'center', baseline: 'middle' });
    doc.setTextColor(2, 44, 34);
    doc.setFont('helvetica', 'normal');
    let sx = dx;
    sub.forEach((t, j) => {
      fitText(doc, t, subW[j] - 1, 7, 5);
      doc.text(t, sx + subW[j] / 2, top + head1 + head2 / 2, { align: 'center', baseline: 'middle' });
      sx += subW[j];
    });
  });

  // Linhas
  const bodyTop = top + head1 + head2;
  const all = [...model.people, ...Array.from({ length: blankRows }, () => null)];
  all.forEach((p, r) => {
    const y = bodyTop + r * rowH;
    if (r % 2 === 1) {
      doc.setFillColor(248, 250, 252);
      doc.rect(x0, y, W - 2 * m, rowH, 'F');
    }
    doc.setTextColor(15, 23, 42);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.text(String(r + 1), x0 + numW / 2, y + rowH / 2, { align: 'center', baseline: 'middle' });
    if (p) {
      doc.setFont('helvetica', 'bold');
      fitText(doc, p.name, nameW - 3, namePt, 6);
      doc.text(p.name, x0 + numW + 2, y + rowH / 2, { baseline: 'middle' });
      doc.setFont('helvetica', 'normal');
      const sectorText = p.authorizedOnly ? 'Autorizado(a)' : p.sector;
      fitText(doc, sectorText, sectorW - 3, 8, 5.5);
      doc.text(sectorText, x0 + numW + nameW + 2, y + rowH / 2, { baseline: 'middle' });
    }
    model.days.forEach((d, i) => {
      const dx = x0 + numW + nameW + sectorW + i * dayW;
      const scheduled = p?.dates.includes(d.date);
      if (scheduled) {
        // destaca as datas em que a pessoa está escalada
        doc.setFillColor(...LIGHT);
        doc.rect(dx, y, dayW, rowH, 'F');
        doc.setTextColor(4, 120, 87);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(5.5);
        doc.text('ESCALADO', dx + dayW - 1, y + 1.2, { align: 'right', baseline: 'top' });
      }
    });
  });

  // Grade
  doc.setDrawColor(...GRID);
  doc.setLineWidth(0.2);
  const bottom = bodyTop + all.length * rowH;
  for (let r = 0; r <= all.length; r++) doc.line(x0, bodyTop + r * rowH, W - m, bodyTop + r * rowH);
  const vlines = [x0, x0 + numW, x0 + numW + nameW, x0 + numW + nameW + sectorW];
  model.days.forEach((_, i) => {
    const dx = x0 + numW + nameW + sectorW + i * dayW;
    vlines.push(dx);
    doc.setDrawColor(203, 213, 225);
    doc.line(dx + subW[0], top + head1, dx + subW[0], bottom);
    doc.line(dx + subW[0] + subW[1], top + head1, dx + subW[0] + subW[1], bottom);
    doc.setDrawColor(...GRID);
  });
  vlines.push(W - m);
  doc.setLineWidth(0.35);
  for (const vx of vlines) doc.line(vx, top, vx, bottom);
  doc.line(x0 + numW + nameW + sectorW, top + head1, W - m, top + head1);
  doc.rect(x0, top, W - 2 * m, bottom - top);

  // Rodapé
  const fy = H - m - 4;
  doc.setTextColor(71, 85, 105);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.text('Responsável pela conferência: ____________________________________', m, fy);
  doc.text('Assinatura: ______________________________', W / 2 + 10, fy);
  doc.setFontSize(7.5);
  doc.text('Células destacadas = data em que o colaborador está escalado. Registre o horário de entrada e de saída e rubrique.', m, fy - 6);
  return { doc, rowH, rows: all.length, bottom, limit: H - m - footerH };
}

/** Termo de ciência e concordância com a escala do mês — A4 retrato, uma página. */
export function renderTermPdf(model: DocModel, blankRows = 1) {
  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait' });
  doc.setProperties({ title: `Termo de ciência — ${model.monthText}` });
  const W = 210, H = 297, m = 12;
  header(doc, W, m, 'TERMO DE CIÊNCIA DA ESCALA', model, 22);

  // Declaração
  let y = m + 32;
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10.5);
  const monthHuman = monthLabel(model.year, model.month).toLowerCase();
  const text =
    `Nós, colaboradores abaixo identificados, declaramos que tomamos conhecimento da escala de trabalho aos sábados ` +
    `do ${titleCase(model.org)} referente a ${monthHuman}, ${model.shift ? `no horário de ${model.shift}` : 'nos horários indicados para cada data'}, ` +
    `e que estamos cientes e de acordo com as datas em que fomos escalados, conforme relacionado abaixo. ` +
    `Eventuais trocas ou substituições serão comunicadas previamente à coordenação.`;
  const lines = doc.splitTextToSize(text, W - 2 * m);
  doc.text(lines, m, y, { lineHeightFactor: 1.45 });
  y += lines.length * 10.5 * 0.3528 * 1.45 + 4;

  // Resumo da escala (datas e equipes)
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(4, 120, 87);
  doc.text('ESCALA DO MÊS', m, y);
  y += 2;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(51, 65, 85);
  for (const d of model.days) {
    const team = model.people.filter((p) => p.dates.includes(d.date)).map((p) => p.shortName);
    const line = `${d.label}${d.extra ? ' (extra)' : ''} · ${d.shift}: ${team.length ? team.join(', ') : '—'}`;
    const wrapped = doc.splitTextToSize(line, W - 2 * m);
    y += 4.2;
    doc.text(wrapped, m, y);
    y += (wrapped.length - 1) * 3.6;
  }
  y += 6;

  // Tabela de assinaturas
  const people = model.people.filter((p) => !p.authorizedOnly);
  const cols = [8, 60, 36, 50, W - 2 * m - 8 - 60 - 36 - 50]; // Nº, nome, datas, assinatura, data
  const heads = ['Nº', 'NOME COMPLETO', 'DATAS ESCALADAS', 'ASSINATURA', 'DATA'];
  const headH = 8;
  const footerH = 22;
  const rows = people.length + blankRows;
  const rowH = Math.min(14, Math.max(8, (H - m - footerH - y - headH) / Math.max(rows, 1)));
  doc.setFillColor(...LIGHT);
  doc.setDrawColor(...GRID);
  doc.setLineWidth(0.3);
  doc.rect(m, y, W - 2 * m, headH, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(2, 44, 34);
  let x = m;
  heads.forEach((h, i) => {
    doc.text(h, x + (i === 0 ? cols[i] / 2 : 2), y + headH / 2, { baseline: 'middle', align: i === 0 ? 'center' : 'left' });
    x += cols[i];
  });
  const tableTop = y;
  y += headH;
  const all = [...people, ...Array.from({ length: blankRows }, () => null)];
  all.forEach((p, r) => {
    const ry = y + r * rowH;
    doc.setTextColor(15, 23, 42);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.text(String(r + 1), m + cols[0] / 2, ry + rowH / 2, { align: 'center', baseline: 'middle' });
    if (p) {
      doc.setFont('helvetica', 'bold');
      fitText(doc, p.name, cols[1] - 3, 9.5, 6.5);
      doc.text(p.name, m + cols[0] + 2, ry + rowH / 2, { baseline: 'middle' });
      doc.setFont('helvetica', 'normal');
      const dates = p.dates.map(fmtShort).join(', ');
      fitText(doc, dates, cols[2] - 3, 9, 6);
      doc.text(dates, m + cols[0] + cols[1] + 2, ry + rowH / 2, { baseline: 'middle' });
    }
    doc.setFontSize(8.5);
    doc.setTextColor(148, 163, 184);
    doc.text('___/___/_____', m + W - 2 * m - cols[4] + 2, ry + rowH / 2 + 1, { baseline: 'middle' });
  });
  const bottom = y + all.length * rowH;
  doc.setDrawColor(...GRID);
  doc.setLineWidth(0.25);
  for (let r = 0; r <= all.length; r++) doc.line(m, y + r * rowH, W - m, y + r * rowH);
  x = m;
  for (let i = 0; i <= cols.length; i++) {
    doc.line(x, tableTop, x, bottom);
    x += cols[i] ?? 0;
  }

  // Rodapé
  const fy = H - m - 6;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(51, 65, 85);
  doc.text('Local e data: ______________________, ____/____/______', m, fy - 8);
  doc.text('Responsável pela escala: _____________________________   Assinatura: _____________________', m, fy);
  return { doc, rowH, bottom, limit: H - m - footerH, people: all.length };
}


export interface IntervalOptions {
  from: string; // data de início da regra (ex.: 2026-12-16)
  longBreak: string; // "2 horas"
  shortBreak: string; // "1h36min"
  /** Pessoas da unidade fora da escala de sábado: sempre com o intervalo reduzido. */
  outsideNames?: string[];
}

/** Semanas (seg–sex) ligadas a cada sábado regular do mês, a partir da data de início da regra. */
export function intervalWeeks(model: DocModel, from: string) {
  const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return model.days
    .filter((d) => !d.extra && d.date >= from)
    .map((d) => {
      const sat = fromISO(d.date);
      const mon = new Date(sat); mon.setDate(sat.getDate() - 5);
      const fri = new Date(sat); fri.setDate(sat.getDate() - 1);
      const start = iso(mon) < from ? from : iso(mon);
      const scheduled = model.people.filter((p) => p.dates.includes(d.date)).map((p) => p.name).sort((a, b) => a.localeCompare(b));
      const ids = new Set(model.people.filter((p) => p.dates.includes(d.date)).map((p) => p.id));
      const others = model.activeNames.filter((p) => !ids.has(p.id)).map((p) => p.name);
      return { saturday: d.date, shift: d.shift, weekStart: start, weekEnd: iso(fri), scheduled, others };
    });
}

/** Intervalos da jornada 5x2 (Unidade do Conde) — A4 retrato, uma página. */
export function renderIntervalPdf(model: DocModel, opt: IntervalOptions) {
  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait' });
  doc.setProperties({ title: `Intervalos 5x2 — ${model.monthText}` });
  const W = 210, H = 297, m = 12;
  header(doc, W, m, 'INTERVALOS — JORNADA 5x2', model, 22);
  let y = m + 30;

  // Regras (conforme comunicado da Gestão de Pessoas)
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(4, 120, 87);
  doc.text(`UNIDADE DO CONDE — a partir de ${fmtFull(opt.from)} (escala 5x2, 42 horas semanais)`, m, y);
  y += 5.5;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(30, 41, 59);
  const rules = [
    `Escalados para o sábado: intervalo diário de ${opt.longBreak} de segunda a sexta-feira e ${'2 horas'} de trabalho no sábado, conforme escala.`,
    `Não escalados para o sábado: intervalo diário reduzido para ${opt.shortBreak}, de segunda a sexta-feira.`,
  ];
  for (const r of rules) {
    const lines = doc.splitTextToSize(`•  ${r}`, W - 2 * m - 2);
    doc.text(lines, m + 1, y);
    y += lines.length * 4.4 + 1;
  }
  y += 3;

  // Bloco fixo: quem não participa da escala de sábado
  const outside = (opt.outsideNames ?? []).map((n) => n.trim()).filter(Boolean).sort((a, b) => a.localeCompare(b));
  if (outside.length) {
    const cols3 = outside.length > 6 ? 4 : 3;
    const perCol = Math.ceil(outside.length / cols3);
    const oRowH = 4.4;
    const boxH = 10.5 + perCol * oRowH + 0.5;
    doc.setDrawColor(100, 116, 139);
    doc.setLineWidth(0.3);
    doc.setFillColor(241, 245, 249);
    doc.roundedRect(m, y, W - 2 * m, boxH, 2, 2, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.8);
    doc.setTextColor(51, 65, 85);
    doc.text(`FORA DA ESCALA DE SÁBADO — intervalo de ${opt.shortBreak} em todas as semanas (${outside.length})`, m + 3, y + 4.6, { baseline: 'middle' });
    doc.setFont('helvetica', 'normal');
    const cw = (W - 2 * m - 6) / cols3;
    outside.forEach((n, i) => {
      const cx = m + 3 + Math.floor(i / perCol) * cw;
      const cy = y + 9.8 + (i % perCol) * oRowH;
      doc.setFillColor(100, 116, 139);
      doc.circle(cx + 1, cy, 0.8, 'F');
      doc.setTextColor(15, 23, 42);
      fitText(doc, n, cw - 6, 8.8, 6);
      doc.text(n, cx + 3.2, cy, { baseline: 'middle' });
    });
    y += boxH + 3;
  }

  const weeks = intervalWeeks(model, opt.from);
  if (!weeks.length) {
    doc.setFontSize(11);
    doc.text(`Nenhum sábado do mês a partir de ${fmtFull(opt.from)}.`, m, y + 6);
    return { doc, bottom: y + 6, limit: H - m - 14, weeks };
  }

  // Altura disponível por semana
  const footerH = 14;
  const colW = (W - 2 * m - 4) / 2;
  // nomes em duas subcolunas quando a lista é maior, para caber o mês inteiro
  const split = (n: number) => (n > 3 ? 2 : 1);
  const rowsOf = (w: (typeof weeks)[number]) => Math.max(Math.ceil(w.scheduled.length / split(w.scheduled.length)), Math.ceil(w.others.length / split(w.others.length)), 1);
  const totalRows = weeks.reduce((a, w) => a + rowsOf(w), 0);
  // compacta o cabeçalho das semanas quando o mês tem muitos sábados
  const roomy = H - m - footerH - y - weeks.length * 20 >= totalRows * 4.2;
  const sectionHead = roomy ? 14 : 12.4;
  const gap = roomy ? 4 : 2.6;
  const avail = H - m - footerH - y - weeks.length * (sectionHead + 2 + gap);
  const rowH = Math.max(3.4, Math.min(6.2, avail / Math.max(totalRows, 1)));
  const namePt = Math.min(10, rowH * 1.75);

  for (const w of weeks) {
    const rows = rowsOf(w);
    const boxH = sectionHead + rows * rowH + 2;
    // faixa da semana
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.3);
    doc.roundedRect(m, y, W - 2 * m, boxH, 2, 2, 'S');
    doc.setFillColor(...LIGHT);
    doc.roundedRect(m, y, W - 2 * m, 7, 2, 2, 'F');
    doc.rect(m, y + 4, W - 2 * m, 3, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(2, 44, 34);
    doc.text(`Semana de ${fmtShort(w.weekStart)} a ${fmtShort(w.weekEnd)}  ·  Sábado ${fmtShort(w.saturday)} (${w.shift})`, m + 3, y + 3.6, { baseline: 'middle' });
    // títulos das colunas
    const cols = [
      { x: m + 2, title: `INTERVALO DE ${opt.longBreak.toUpperCase()} — escalados para o sábado`, color: [180, 83, 9] as [number, number, number], names: w.scheduled },
      { x: m + 2 + colW + 2, title: `INTERVALO DE ${opt.shortBreak.toUpperCase()} — do rodízio, sem sábado nesta semana`, color: [21, 94, 117] as [number, number, number], names: w.others },
    ];
    for (const c of cols) {
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(...c.color);
      fitText(doc, c.title, colW - 3, 8.5, 6);
      doc.text(c.title, c.x + 1, y + sectionHead - 3.7, { baseline: 'middle' });
      doc.setDrawColor(...c.color);
      doc.setLineWidth(0.5);
      doc.line(c.x + 1, y + sectionHead - 1.8, c.x + colW - 2, y + sectionHead - 1.8);
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(15, 23, 42);
      const sc = split(c.names.length);
      const subW = (colW - 2) / sc;
      const perCol = Math.ceil(c.names.length / sc);
      c.names.forEach((n, i) => {
        const col = Math.floor(i / perCol), row = i % perCol;
        const nx = c.x + col * subW;
        const ny = y + sectionHead + row * rowH + rowH / 2;
        doc.setFillColor(...c.color);
        doc.circle(nx + 2.2, ny, 0.9, 'F');
        fitText(doc, n, subW - 6, sc > 1 ? Math.min(namePt, 8.5) : namePt, 5.5);
        doc.text(n, nx + 4.5, ny, { baseline: 'middle' });
      });
      if (!c.names.length) {
        doc.setFontSize(8.5);
        doc.setTextColor(148, 163, 184);
        doc.text('—', c.x + 5, y + sectionHead + rowH / 2, { baseline: 'middle' });
      }
    }
    y += boxH + gap;
  }

  // Rodapé
  const fy = H - m - 4;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  doc.text('Gerado a partir da escala de sábados. Em caso de troca ou substituição, gere o documento novamente.', m, fy - 6);
  doc.text('Responsável: _____________________________   Assinatura: _____________________   Data: ___/___/_____', m, fy);
  return { doc, bottom: y - gap, limit: H - m - footerH, weeks };
}
