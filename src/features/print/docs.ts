/**
 * Documentos de apoio, em PDF de uma página:
 *  - Lista de presença dos sábados (A4 paisagem): nomes × datas do mês, com entrada, saída e rubrica.
 *  - Termo de ciência da escala (A4 retrato): declaração + linha de assinatura por colaborador.
 * Somente informações operacionais (nunca observações internas).
 */
import { LOGO_MARK, LOGO_MARK_RATIO } from '../../lib/logo';
import { PERIOD_COLOR, periodOf } from './layout';
import { jsPDF } from 'jspdf';
import { format } from 'date-fns';
import { ptBR } from 'date-fns/locale';
import { fmtFull, fmtShift, fmtShort, fromISO, monthLabel } from '@/domain/dates';
import { dayViewsFor } from '@/domain/stats';
import { commonShift, headerShiftText } from './model';

const PERIOD_RGB: Record<string, [number, number, number]> = { 'MANHÃ': [21, 94, 117], TARDE: [180, 83, 9], NOITE: [67, 56, 202] };
import type { Snapshot } from '@/domain/types';

export const GREEN: [number, number, number] = [6, 78, 59];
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
export function fitText(doc: jsPDF, text: string, maxW: number, start: number, min = 6) {
  let pt = start;
  doc.setFontSize(pt);
  while (pt > min && doc.getTextWidth(text) > maxW) doc.setFontSize((pt -= 0.25));
  return pt;
}

function hex(c: string): [number, number, number] {
  const n = parseInt(c.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function header(doc: jsPDF, W: number, m: number, title: string, model: DocModel, h = 20) {
  doc.setFillColor(...GREEN);
  doc.roundedRect(m, m, W - 2 * m, h, 3, 3, 'F');
  // Símbolo da marca à esquerda
  const lh = h * 0.72, lw = lh * LOGO_MARK_RATIO;
  doc.addImage(LOGO_MARK, 'PNG', m + 4, m + (h - lh) / 2, lw, lh);
  const tx = m + 4 + lw + 4;
  doc.setDrawColor(255, 255, 255);
  doc.setLineWidth(0.2);
  doc.line(tx - 2, m + 3.5, tx - 2, m + h - 3.5);
  // mês à direita (mede antes, para o título não encostar)
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  const monthW = doc.getTextWidth(model.monthText);
  const textMax = W - m - 6 - monthW - 5 - tx;
  doc.setTextColor(167, 243, 208);
  fitText(doc, model.org, textMax, 10, 6);
  doc.text(model.org, tx + 1, m + h * 0.33, { baseline: 'middle', charSpace: 0.3 });
  doc.setTextColor(255, 255, 255);
  fitText(doc, title, textMax, 16, 9);
  doc.text(title, tx + 1, m + h * 0.7, { baseline: 'middle' });
  doc.setFontSize(16);
  doc.text(model.monthText, W - m - 6, m + h * (model.shift === null ? 0.5 : 0.38), { baseline: 'middle', align: 'right' });
  doc.setFontSize(10);
  doc.setTextColor(167, 243, 208);
  // shift === null: cabeçalho sem horário
  if (model.shift !== null) doc.text(headerShiftText(model.shift), W - m - 6, m + h * 0.75, { baseline: 'middle', align: 'right' });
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
      return { saturday: d.date, shift: d.shift, start: d.start, weekStart: start, weekEnd: iso(fri), scheduled, others };
    });
}

/** Intervalos da jornada 5x2 (Unidade do Conde) — A4 retrato, letra grande.
 *  Uma caixa por semana (escalados x não escalados). Se não couber, continua na folha seguinte,
 *  sem partir uma semana ao meio. */
export function renderIntervalPdf(model: DocModel, opt: IntervalOptions) {
  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait' });
  doc.setProperties({ title: `Intervalos 5x2 — ${model.monthText}` });
  const W = 210, H = 297, m = 10;
  const footerH = 16;
  const limit = H - m - footerH;
  const LONG: [number, number, number] = [180, 83, 9];
  const SHORT: [number, number, number] = [21, 94, 117];
  const NAME_PT = 12.5;
  const ROW = 6.6;

  const top = { ...model, org: 'INTERVALOS — JORNADA 5x2' };
  header(doc, W, m, 'Cultivo Dona Zezé Conde', top, 22);
  let y = m + 31;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12.5);
  doc.setTextColor(4, 120, 87);
  doc.text(`Jornada 5x2 a partir de ${fmtFull(opt.from)} (42 horas semanais)`, m, y);
  y += 6.5;
  doc.setFontSize(11.5);
  const rules: [string, string, [number, number, number]][] = [
    ['Escalados para o sábado:', `intervalo de ${opt.longBreak} por dia (seg. a sex.) e 2 horas de trabalho no sábado.`, LONG],
    ['Não escalados para o sábado:', `intervalo de ${opt.shortBreak} por dia (seg. a sex.).`, SHORT],
  ];
  for (const [b, t, c] of rules) {
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(...c);
    doc.text(`•  ${b}`, m + 1, y);
    const bw = doc.getTextWidth(`•  ${b} `);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(30, 41, 59);
    doc.text(t, m + 1 + bw, y);
    y += 6;
  }
  y += 2;

  // Bloco fixo: quem não participa da escala de sábado
  const outside = (opt.outsideNames ?? []).map((n) => n.trim()).filter(Boolean).sort((a, b) => a.localeCompare(b));
  if (outside.length) {
    const cols = 2;
    const perCol = Math.ceil(outside.length / cols);
    const boxH = 12 + perCol * ROW + 1;
    doc.setDrawColor(100, 116, 139);
    doc.setLineWidth(0.35);
    doc.setFillColor(241, 245, 249);
    doc.roundedRect(m, y, W - 2 * m, boxH, 2, 2, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.setTextColor(...SHORT);
    doc.text(`FORA DA ESCALA DE SÁBADO — intervalo de ${opt.shortBreak} em todas as semanas`, m + 4, y + 6, { baseline: 'middle' });
    const cw = (W - 2 * m - 8) / cols;
    outside.forEach((n, i) => {
      const cx = m + 4 + Math.floor(i / perCol) * cw;
      const cy = y + 12.5 + (i % perCol) * ROW;
      doc.setFillColor(...SHORT);
      doc.circle(cx + 1.3, cy, 1.1, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(15, 23, 42);
      fitText(doc, n, cw - 7, NAME_PT, 8);
      doc.text(n, cx + 4, cy, { baseline: 'middle' });
    });
    y += boxH + 5;
  }

  const weeks = intervalWeeks(model, opt.from);
  if (!weeks.length) {
    doc.setFontSize(13);
    doc.text(`Nenhum sábado do mês a partir de ${fmtFull(opt.from)}.`, m, y + 6);
    footer(true);
    return { doc, bottom: y + 6, limit, weeks };
  }

  const colW = (W - 2 * m - 4) / 2;
  const head = 8.5;   // faixa com a semana
  const titles = 9;   // títulos das colunas
  for (const w of weeks) {
    const rows = Math.max(w.scheduled.length, w.others.length, 1);
    const boxH = head + titles + rows * ROW + 2.5;
    if (y + boxH > limit) {
      footer(false);
      doc.addPage();
      header(doc, W, m, 'Cultivo Dona Zezé Conde', { ...top, org: 'INTERVALOS — JORNADA 5x2 (CONTINUAÇÃO)' }, 22);
      y = m + 30;
    }
    doc.setDrawColor(148, 163, 184);
    doc.setLineWidth(0.35);
    doc.roundedRect(m, y, W - 2 * m, boxH, 2, 2, 'S');
    doc.setFillColor(...GREEN);
    doc.roundedRect(m, y, W - 2 * m, head, 2, 2, 'F');
    doc.rect(m, y + head - 2, W - 2 * m, 2, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12.5);
    doc.setTextColor(255, 255, 255);
    doc.text(`Semana de ${fmtShort(w.weekStart)} a ${fmtShort(w.weekEnd)}`, m + 4, y + head / 2, { baseline: 'middle' });
    pill(W - m - 3, y + 1.2, head - 2.4, `SÁBADO ${fmtShort(w.saturday)}`, w.start, w.shift);

    const cols = [
      { x: m + 2, title: `VÊM NO SÁBADO ${fmtShort(w.saturday)} — intervalo de ${opt.longBreak} na semana`, color: LONG, names: w.scheduled },
      { x: m + 2 + colW + 2, title: `NÃO VÊM NO SÁBADO — intervalo de ${opt.shortBreak}`, color: SHORT, names: w.others },
    ];
    for (const c of cols) {
      const ty = y + head + titles / 2 + 0.3;
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(...c.color);
      fitText(doc, c.title, colW - 4, 11, 7);
      doc.text(c.title, c.x + 2, ty, { baseline: 'middle' });
      doc.setDrawColor(...c.color);
      doc.setLineWidth(0.6);
      doc.line(c.x + 2, y + head + titles - 1, c.x + colW - 2, y + head + titles - 1);
      c.names.forEach((n, i) => {
        const ny = y + head + titles + i * ROW + ROW / 2 + 0.4;
        doc.setFillColor(...c.color);
        doc.circle(c.x + 3.4, ny, 1.1, 'F');
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(15, 23, 42);
        fitText(doc, n, colW - 9, NAME_PT, 8);
        doc.text(n, c.x + 6.2, ny, { baseline: 'middle' });
      });
      if (!c.names.length) {
        doc.setFontSize(12);
        doc.setTextColor(148, 163, 184);
        doc.text('—', c.x + 6, y + head + titles + ROW / 2, { baseline: 'middle' });
      }
    }
    // divisória entre as colunas
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.3);
    doc.line(m + 2 + colW + 1, y + head + 1.5, m + 2 + colW + 1, y + boxH - 1.5);
    y += boxH + 4;
  }
  footer(true);
  const result = { doc, bottom: y - 4, limit, weeks };
  calendarPage();
  return result;

  /** Etiqueta "SÁBADO dd/mm | MANHÃ 06h às 09h" alinhada à direita em xr. */
  function pill(xr: number, py: number, ph: number, label: string, start: string, shift: string) {
    const per = periodOf(start || '06:00');
    const col = hex(PERIOD_COLOR[per]);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    const t2 = `${per}  ${shift}`;
    const w2 = doc.getTextWidth(t2) + 6;
    const w1 = doc.getTextWidth(label) + 6;
    doc.setFillColor(...col);
    doc.roundedRect(xr - w2, py, w2, ph, ph / 2, ph / 2, 'F');
    doc.setTextColor(255, 255, 255);
    doc.text(t2, xr - w2 / 2, py + ph / 2, { align: 'center', baseline: 'middle' });
    doc.setFillColor(255, 255, 255);
    doc.roundedRect(xr - w2 - w1 - 1.5, py, w1, ph, ph / 2, ph / 2, 'F');
    doc.setTextColor(...GREEN);
    doc.text(label, xr - w2 - 1.5 - w1 / 2, py + ph / 2, { align: 'center', baseline: 'middle' });
  }

  /** Folha extra: calendário do mês (A4 paisagem) — semana com a regra do intervalo e o sábado com horário e nomes. */
  function calendarPage() {
    doc.addPage('a4', 'landscape');
    const CW = 297, CH = 210, cm = 10;
    header(doc, CW, cm, 'Cultivo Dona Zezé Conde', { ...model, org: 'CALENDÁRIO DO MÊS — JORNADA 5x2' }, 22);
    const top = cm + 27;
    const colsW = [29, 29, 29, 29, 29, 100, 0];
    colsW[6] = CW - 2 * cm - colsW.slice(0, 6).reduce((a, b) => a + b, 0);
    const xs: number[] = [];
    colsW.reduce((x, w) => (xs.push(x), x + w), cm);
    const names = ['SEG', 'TER', 'QUA', 'QUI', 'SEX', 'SÁBADO — QUEM VEM', 'DOM'];
    const hh = 8;
    doc.setFillColor(...GREEN);
    doc.rect(cm, top, CW - 2 * cm, hh, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.setTextColor(255, 255, 255);
    names.forEach((n, i) => doc.text(n, xs[i] + colsW[i] / 2, top + hh / 2, { align: 'center', baseline: 'middle' }));

    // semanas (segunda a domingo) que tocam o mês
    const first = new Date(model.year, model.month - 1, 1);
    const last = new Date(model.year, model.month, 0);
    const mon = new Date(first); mon.setDate(first.getDate() - ((first.getDay() + 6) % 7));
    const rowsStart: Date[] = [];
    for (const d = new Date(mon); d <= last; d.setDate(d.getDate() + 7)) rowsStart.push(new Date(d));
    const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const legendH = 9;
    const rowH = (CH - cm - legendH - 4 - (top + hh)) / rowsStart.length;
    const dayMap = new Map(model.days.map((d) => [d.date, d]));
    const whoOn = (date: string) => model.people.filter((p) => p.dates.includes(date)).map((p) => p.name).sort((a, b) => a.localeCompare(b));

    const bands: { ry: number; rule: boolean; satIso: string; showOld: boolean }[] = [];
    rowsStart.forEach((ws, r) => {
      const ry = top + hh + r * rowH;
      const sat = new Date(ws); sat.setDate(ws.getDate() + 5);
      const satIso = iso(sat);
      const rule = iso(new Date(ws.getTime() + 4 * 864e5)) >= opt.from; // a sexta já está na jornada nova
      const satDay = dayMap.get(satIso);
      // faixa seg–sex com a regra do intervalo
      if (rule && satDay && !satDay.extra) {
        doc.setFillColor(255, 247, 237);
        doc.rect(xs[0], ry, colsW.slice(0, 5).reduce((a, b) => a + b, 0), rowH, 'F');
      }
      for (let i = 0; i < 7; i++) {
        const d = new Date(ws); d.setDate(ws.getDate() + i);
        const di = iso(d);
        const inMonth = d.getMonth() === model.month - 1;
        const x = xs[i], cw = colsW[i];
        if (!inMonth) { doc.setFillColor(241, 245, 249); doc.rect(x, ry, cw, rowH, 'F'); }
        if (i === 6 && inMonth) { doc.setFillColor(248, 250, 252); doc.rect(x, ry, cw, rowH, 'F'); }
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(i === 5 ? 15 : 12);
        doc.setTextColor(...(inMonth ? [15, 23, 42] as [number, number, number] : [148, 163, 184] as [number, number, number]));
        doc.text(String(d.getDate()), x + 2.5, ry + 5.5, { baseline: 'middle' });
        const day = dayMap.get(di);
        if (i === 5 && day && inMonth) {
          pill(x + cw - 2.5, ry + 1.8, 7, 'SÁBADO', day.start, day.shift);
          const ppl = whoOn(di);
          const cols = ppl.length > 4 ? 2 : 1;
          const per = Math.ceil(ppl.length / cols);
          const lh = Math.min(5.6, (rowH - 12) / Math.max(per, 1));
          const colW2 = (cw - 6) / cols;
          ppl.forEach((n, k) => {
            const nx = x + 3 + Math.floor(k / per) * colW2;
            const ny = ry + 12 + (k % per) * lh;
            doc.setFillColor(180, 83, 9);
            doc.circle(nx + 1, ny, 0.9, 'F');
            doc.setFont('helvetica', 'bold');
            doc.setTextColor(15, 23, 42);
            fitText(doc, n, colW2 - 5, 10.5, 6.5);
            doc.text(n, nx + 3, ny, { baseline: 'middle' });
          });
          if (!ppl.length) { doc.setFontSize(10); doc.setTextColor(148, 163, 184); doc.text('Sem equipe definida', x + 3, ry + 12, { baseline: 'middle' }); }
        } else if (day && inMonth) {
          // data extra em dia de semana / domingo
          doc.setFillColor(254, 226, 226);
          doc.roundedRect(x + 1.5, ry + 9, cw - 3, rowH - 10.5, 1.5, 1.5, 'F');
          doc.setFont('helvetica', 'bold');
          doc.setFontSize(8.5);
          doc.setTextColor(153, 27, 27);
          doc.text('DATA EXTRA', x + 3, ry + 12.5, { baseline: 'middle' });
          doc.setFont('helvetica', 'normal');
          doc.text(day.shift, x + 3, ry + 16.5, { baseline: 'middle' });
          const n = whoOn(di).length;
          doc.text(`${n} pessoa(s)`, x + 3, ry + 20.5, { baseline: 'middle' });
        } else if (i === 6 && inMonth) {
          doc.setFont('helvetica', 'normal');
          doc.setFontSize(9);
          doc.setTextColor(148, 163, 184);
          doc.text('folga', x + cw / 2, ry + rowH / 2 + 2, { align: 'center', baseline: 'middle' });
        }
      }
      bands.push({ ry, rule: !!(rule && satDay && !satDay.extra), satIso, showOld: !rule });
    });
    const bandW = colsW.slice(0, 5).reduce((a, b) => a + b, 0);
    const drawBands = () => bands.forEach(({ ry, rule, satIso, showOld }) => {
      if (rule) {
        doc.setFillColor(255, 237, 213);
        doc.setDrawColor(251, 191, 36);
        doc.setLineWidth(0.3);
        doc.roundedRect(xs[0] + 1.5, ry + rowH - 13.5, bandW - 3, 12, 1.5, 1.5, 'FD');
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(9.5);
        doc.setTextColor(180, 83, 9);
        const t1 = `Quem vem no sábado ${fmtShort(satIso)}: intervalo de ${opt.longBreak} »`;
        fitText(doc, t1, bandW - 6, 10.5, 7);
        doc.text(t1, xs[0] + 3, ry + rowH - 9, { baseline: 'middle' });
        doc.setTextColor(21, 94, 117);
        const t2 = `Os demais: intervalo de ${opt.shortBreak}`;
        fitText(doc, t2, bandW - 6, 10.5, 7);
        doc.text(t2, xs[0] + 3, ry + rowH - 4, { baseline: 'middle' });
      } else if (showOld) {
        doc.setFillColor(255, 255, 255);
        doc.roundedRect(xs[0] + 1.5, ry + rowH - 8.5, bandW - 3, 7, 1.5, 1.5, 'F');
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(9);
        doc.setTextColor(148, 163, 184);
        doc.text(`Jornada anterior (a 5x2 começa em ${fmtShort(opt.from)})`, xs[0] + 3, ry + rowH - 5, { baseline: 'middle' });
      }
    });
    // grade
    const gb = top + hh + rowsStart.length * rowH;
    doc.setDrawColor(148, 163, 184);
    doc.setLineWidth(0.3);
    for (let r = 0; r <= rowsStart.length; r++) doc.line(cm, top + hh + r * rowH, CW - cm, top + hh + r * rowH);
    xs.forEach((x, i) => { if (i > 0) doc.line(x, top, x, gb); });
    doc.rect(cm, top, CW - 2 * cm, gb - top);
    doc.setDrawColor(...GREEN);
    doc.setLineWidth(0.8);
    doc.rect(xs[5], top, colsW[5], gb - top);
    drawBands();
    // legenda
    const ly = gb + 4 + legendH / 2;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    let lx = cm;
    for (const per of ['MANHÃ', 'TARDE', 'NOITE']) {
      doc.setFillColor(...hex(PERIOD_COLOR[per]));
      doc.roundedRect(lx, ly - 2.8, 16, 5.6, 2.8, 2.8, 'F');
      doc.setTextColor(255, 255, 255);
      doc.text(per, lx + 8, ly, { align: 'center', baseline: 'middle' });
      lx += 19;
    }
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(71, 85, 105);
    const outsideTxt = outside.length ? `  ·  Fora da escala de sábado: ${opt.shortBreak} em todas as semanas.` : '';
    const lt = `Período do sábado.  Laranja = semana de quem vem no sábado.${outsideTxt}`;
    fitText(doc, lt, CW - cm - lx - 2, 9.5, 6.5);
    doc.text(lt, lx + 1, ly, { baseline: 'middle' });
  }

  function footer(last: boolean) {
    const fy = H - m - 2;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);
    doc.setTextColor(71, 85, 105);
    if (last) {
      doc.text('Gerado a partir da escala de sábados. Em caso de troca ou substituição, gere o documento novamente.', m, fy - 7);
      doc.text('Responsável: ______________________________   Assinatura: ______________________   Data: ___/___/_____', m, fy);
    } else {
      doc.text('Continua na próxima folha.', W - m, fy, { align: 'right' });
    }
  }
}
