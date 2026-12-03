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

/** Intervalos da jornada 5x2 (Unidade do Conde) — A4 retrato, uma página, letra grande:
 *  uma linha por pessoa, uma coluna por semana, e na célula o intervalo daquela semana. */
export function renderIntervalPdf(model: DocModel, opt: IntervalOptions) {
  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait' });
  doc.setProperties({ title: `Intervalos 5x2 — ${model.monthText}` });
  const W = 210, H = 297, m = 10;
  header(doc, W, m, 'INTERVALOS — JORNADA 5x2', model, 22);
  let y = m + 30;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(4, 120, 87);
  doc.text(`UNIDADE DO CONDE — a partir de ${fmtFull(opt.from)}`, m, y);
  y += 6.5;

  // Legenda grande com as duas regras
  const LONG: [number, number, number] = [180, 83, 9];
  const SHORT: [number, number, number] = [21, 94, 117];
  const LONG_BG: [number, number, number] = [254, 243, 199];
  const SHORT_BG: [number, number, number] = [224, 242, 254];
  const legend: [string, string, [number, number, number], [number, number, number]][] = [
    [opt.longBreak, `de intervalo por dia (seg. a sex.) — semana em que a pessoa trabalha no sábado`, LONG, LONG_BG],
    [opt.shortBreak, `de intervalo por dia (seg. a sex.) — semana sem sábado`, SHORT, SHORT_BG],
  ];
  for (const [tag, text, fg, bg] of legend) {
    doc.setFillColor(...bg);
    doc.setDrawColor(...fg);
    doc.setLineWidth(0.4);
    doc.roundedRect(m, y, 30, 8, 1.5, 1.5, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13);
    doc.setTextColor(...fg);
    doc.text(tag, m + 15, y + 4.2, { align: 'center', baseline: 'middle' });
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(30, 41, 59);
    fitText(doc, text, W - 2 * m - 34, 11.5, 8);
    doc.text(text, m + 33, y + 4.2, { baseline: 'middle' });
    y += 10;
  }
  y += 2;

  const weeks = intervalWeeks(model, opt.from);
  const footerH = 14;
  const limit = H - m - footerH;
  if (!weeks.length) {
    doc.setFontSize(13);
    doc.text(`Nenhum sábado do mês a partir de ${fmtFull(opt.from)}.`, m, y + 6);
    return { doc, bottom: y + 6, limit, weeks };
  }

  const rotation = model.activeNames.map((p) => p.name);
  const outside = (opt.outsideNames ?? []).map((n) => n.trim()).filter(Boolean)
    .filter((n) => !rotation.includes(n)).sort((a, b) => a.localeCompare(b));

  // Colunas
  const numW = 8;
  const weekW = Math.min(30, Math.max(22, (W - 2 * m - numW - 72) / weeks.length));
  const nameW = W - 2 * m - numW - weekW * weeks.length;
  const headH = 15;
  const groupH = 8;
  const groups = 1 + (outside.length ? 1 : 0);
  const rows = rotation.length + outside.length;
  const rowH = Math.max(6, Math.min(11, (limit - y - headH - groups * groupH) / Math.max(rows, 1)));
  // letra grande e igual para todos; nomes longos quebram em duas linhas
  const namePt = Math.max(11, Math.min(14, rowH * 1.4));
  const cellPt = Math.max(10, Math.min(14, rowH * 1.35));
  const x0 = m;
  const xWeek = (i: number) => x0 + numW + nameW + i * weekW;

  // Cabeçalho da tabela
  doc.setFillColor(...GREEN);
  doc.rect(x0, y, W - 2 * m, headH, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.text('NOME', x0 + numW + 2, y + headH / 2, { baseline: 'middle' });
  weeks.forEach((w, i) => {
    const cx = xWeek(i) + weekW / 2;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    const t1 = `${fmtShort(w.weekStart)} a ${fmtShort(w.weekEnd)}`;
    fitText(doc, t1, weekW - 2, 10.5, 7);
    doc.text(t1, cx, y + 5.2, { align: 'center', baseline: 'middle' });
    doc.setFont('helvetica', 'normal');
    const t2 = `sáb. ${fmtShort(w.saturday)}`;
    fitText(doc, t2, weekW - 2, 9.5, 7);
    doc.setTextColor(209, 250, 229);
    doc.text(t2, cx, y + 10.5, { align: 'center', baseline: 'middle' });
    doc.setTextColor(255, 255, 255);
  });
  y += headH;
  const tableTop = y;

  const bars: [number, number][] = [];
  const groupBar = (label: string) => {
    doc.setFillColor(226, 232, 240);
    doc.rect(x0, y, W - 2 * m, groupH, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(30, 41, 59);
    fitText(doc, label, W - 2 * m - 4, 11, 8);
    doc.text(label, x0 + 2, y + groupH / 2, { baseline: 'middle' });
    bars.push([y, y + groupH]);
    y += groupH;
  };
  let n = 0;
  const row = (name: string, cell: (i: number) => boolean) => {
    n++;
    if (n % 2 === 0) { doc.setFillColor(248, 250, 252); doc.rect(x0, y, numW + nameW, rowH, 'F'); }
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(Math.min(10, namePt));
    doc.setTextColor(100, 116, 139);
    doc.text(String(n), x0 + numW / 2, y + rowH / 2, { align: 'center', baseline: 'middle' });
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(15, 23, 42);
    doc.setFontSize(namePt);
    if (doc.getTextWidth(name) <= nameW - 3) {
      doc.text(name, x0 + numW + 2, y + rowH / 2, { baseline: 'middle' });
    } else {
      let pt = namePt;
      let lines: string[] = [];
      do {
        doc.setFontSize(pt);
        lines = doc.splitTextToSize(name, nameW - 3) as string[];
        if (lines.length <= 2 && (lines.length * pt * 0.40) <= rowH - 0.6) break;
        pt -= 0.25;
      } while (pt > 7);
      const lh = pt * 0.40;
      lines.slice(0, 2).forEach((ln, k) => doc.text(ln, x0 + numW + 2, y + rowH / 2 + (k - (lines.length - 1) / 2) * lh, { baseline: 'middle' }));
    }
    weeks.forEach((_, i) => {
      const long = cell(i);
      const [fg, bg] = long ? [LONG, LONG_BG] : [SHORT, SHORT_BG];
      doc.setFillColor(...bg);
      doc.rect(xWeek(i), y, weekW, rowH, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(...fg);
      const t = long ? opt.longBreak : opt.shortBreak;
      fitText(doc, t, weekW - 2, cellPt, 7);
      doc.text(t, xWeek(i) + weekW / 2, y + rowH / 2, { align: 'center', baseline: 'middle' });
    });
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.2);
    doc.line(x0, y + rowH, W - m, y + rowH);
    y += rowH;
  };

  groupBar('AUXILIARES DE CULTIVO — RODÍZIO DE SÁBADO');
  for (const name of rotation) row(name, (i) => weeks[i].scheduled.includes(name));
  if (outside.length) {
    groupBar(`FORA DA ESCALA DE SÁBADO — ${opt.shortBreak} em todas as semanas`);
    for (const name of outside) row(name, () => false);
  }

  // Grade
  doc.setDrawColor(100, 116, 139);
  doc.setLineWidth(0.3);
  // linhas verticais só nos trechos de nomes (não cortam as faixas de título)
  const segs: [number, number][] = [[tableTop - headH, tableTop]];
  let cur = tableTop;
  for (const [a, b] of bars) { if (a > cur) segs.push([cur, a]); cur = b; }
  if (y > cur) segs.push([cur, y]);
  for (const [a, b] of segs) {
    for (let i = 0; i <= weeks.length; i++) doc.line(xWeek(i), a, xWeek(i), b);
    doc.line(x0 + numW, a, x0 + numW, b);
  }
  for (const [a, b] of bars) { doc.line(x0, a, W - m, a); doc.line(x0, b, W - m, b); }
  doc.rect(x0, tableTop - headH, W - 2 * m, y - tableTop + headH);

  // Rodapé
  const fy = H - m - 2;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(71, 85, 105);
  doc.text('Gerado a partir da escala de sábados. Em caso de troca ou substituição, gere o documento novamente.', m, fy - 6.5);
  doc.text('Responsável: ______________________________   Assinatura: ______________________   Data: ___/___/_____', m, fy);
  return { doc, bottom: y, limit, weeks };
}
