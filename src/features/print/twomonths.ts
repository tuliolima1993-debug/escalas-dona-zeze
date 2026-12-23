import { jsPDF } from 'jspdf';
import { LOGO_MARK } from '../../lib/logo';
import { tint } from '@/lib/utils';
import { PERIOD_COLOR, PT_TO_MM, type Paper, type PrintModel } from './layout';
import { pdfMeasure } from './model';

const rgb = (hex: string): [number, number, number] => {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
const rgbStr = (s: string): [number, number, number] => {
  if (s.startsWith('#')) return rgb(s);
  const m = s.match(/\d+/g)!.map(Number);
  return [m[0], m[1], m[2]];
};
const FOREST = '#064e3b';
const GREEN = '#047857';

/**
 * Escala de 2 meses numa folha (paisagem): mês 1 na metade de cima, mês 2 na de baixo.
 * Um cartão por sábado, mostrando só quem está escalado (sem linhas em branco).
 */
export function renderTwoMonthsPdf(months: [PrintModel, PrintModel], paper: Paper) {
  const s = paper === 'A3' ? Math.SQRT2 : 1;
  const W = 297 * s, H = 210 * s, m = 8 * s, gap = 3 * s;
  const doc = new jsPDF({ unit: 'mm', format: paper.toLowerCase(), orientation: 'landscape', compress: true });
  const [a, b] = months;
  const shortMonth = (x: PrintModel) => x.monthLabel.split(' ')[0];
  const sameYear = a.monthLabel.split(' ').pop() === b.monthLabel.split(' ').pop();
  const title = sameYear ? `${shortMonth(a)} E ${shortMonth(b)} ${a.monthLabel.split(' ').pop()}` : `${a.monthLabel} E ${b.monthLabel}`;
  doc.setProperties({ title: `Escala ${title}`, creator: 'Cultivo Dona Zezé Conde' });

  // ---------- cabeçalho ----------
  const headerH = 18 * s;
  doc.setFillColor(...rgb(FOREST));
  doc.roundedRect(m, m, W - 2 * m, headerH, 3 * s, 3 * s, 'F');
  const lh = headerH * 0.74;
  doc.addImage(LOGO_MARK, 'PNG', m + 4 * s, m + (headerH - lh) / 2, lh, lh);
  const tx = m + 4 * s + lh + 4 * s;
  doc.setDrawColor(255, 255, 255);
  doc.setLineWidth(0.2 * s);
  doc.line(tx - 2 * s, m + 3 * s, tx - 2 * s, m + headerH - 3 * s);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9 * s);
  doc.setTextColor(167, 243, 208);
  doc.text('ESCALA DE TRABALHO — SÁBADOS', tx, m + headerH * 0.33, { baseline: 'middle', charSpace: 0.4 * s });
  doc.setFontSize(15 * s);
  doc.setTextColor(255, 255, 255);
  doc.text('Cultivo Dona Zezé Conde', tx, m + headerH * 0.7, { baseline: 'middle' });
  doc.setFontSize(17 * s);
  doc.text(title, W - m - 5 * s, m + headerH / 2, { baseline: 'middle', align: 'right' });

  // ---------- medidas comuns às duas metades (mesmo tamanho de letra) ----------
  const footer = (a.footer || '').trim();
  const top0 = m + headerH + 3 * s;
  const bottom = H - m - (footer ? 5 * s : 0);
  const halfGap = 4 * s;
  const halfH = (bottom - top0 - halfGap) / 2;
  const bandH = 8 * s;
  const cardH = halfH - bandH - 2 * s;
  const cols = Math.max(4, a.days.length, b.days.length);
  const cardW = (W - 2 * m - gap * (cols - 1)) / cols;
  const pad = 3 * s;
  const headH = 15 * s;
  const hasNote = [...a.days, ...b.days].some((d) => d.note);
  const noteH = hasNote ? 5 * s : 0;
  const maxRows = Math.max(1, ...[...a.days, ...b.days].map((d) => d.members.length));
  const rowH = Math.min(12 * s, (cardH - headH - noteH - pad * 1.2) / maxRows);
  const dot = Math.min(3.4 * s, rowH * 0.36);
  const innerW = cardW - 2 * pad;
  const all = [...a.days, ...b.days].flatMap((d) => d.members);
  const longestName = all.map((x) => x.name).reduce((p, c) => (c.length > p.length ? c : p), 'Colaborador');
  const longestAct = all.map((x) => x.activity.toUpperCase()).reduce((p, c) => (c.length > p.length ? c : p), '');
  let namePt = Math.min((rowH * 0.58) / PT_TO_MM, 16 * s);
  while (namePt > 6.5) {
    const actPt = Math.max(5.5, namePt * 0.58);
    if (dot + 2.2 * s + pdfMeasure(longestName, namePt, true) + 4 * s + pdfMeasure(longestAct, actPt, true) <= innerW * 0.94) break;
    namePt -= 0.25;
  }
  const actPt = Math.max(5.5, namePt * 0.58);
  let datePt = Math.min((headH * 0.4) / PT_TO_MM, 15 * s);
  const longestDate = [...a.days, ...b.days].map((d) => d.dayLabel).reduce((p, c) => (c.length > p.length ? c : p), '');
  while (datePt > 7 && pdfMeasure(longestDate, datePt, true) > innerW * 0.58) datePt -= 0.25;
  const weekdayPt = Math.min(datePt * 0.55, 8.5 * s);
  const longestShift = [...a.days, ...b.days].map((d) => d.shift).reduce((p, c) => (c.length > p.length ? c : p), '00h às 00h');
  let pillPt = Math.min(datePt * 0.9, 11 * s);
  while (pillPt > 6 && pdfMeasure(longestShift, pillPt, true) + 4 * s > innerW * 0.42) pillPt -= 0.25;
  const pillH = pillPt * PT_TO_MM * 1.55;

  [a, b].forEach((mo, half) => {
    const hy = top0 + half * (halfH + halfGap);
    // faixa do mês
    doc.setFillColor(...rgbStr(tint(GREEN, 0.88)));
    doc.roundedRect(m, hy, W - 2 * m, bandH, 2 * s, 2 * s, 'F');
    doc.setFillColor(...rgb(GREEN));
    doc.roundedRect(m, hy, 4 * s, bandH, 1.5 * s, 1.5 * s, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13 * s);
    doc.setTextColor(...rgb('#022c22'));
    doc.text(mo.monthLabel, m + 7 * s, hy + bandH / 2, { baseline: 'middle', charSpace: 0.3 * s });
    doc.setFontSize(9 * s);
    doc.setTextColor(...rgb(GREEN));
    const nSat = mo.days.filter((d) => d.weekday === 'SÁBADO').length;
    doc.text(mo.days.length ? `${nSat} sábado(s)${mo.days.length > nSat ? ` + ${mo.days.length - nSat} data(s) extra(s)` : ''}` : '', W - m - 4 * s, hy + bandH / 2, { baseline: 'middle', align: 'right' });

    const cy0 = hy + bandH + 2 * s;
    if (!mo.days.length || mo.days.every((d) => !d.members.length)) {
      doc.setDrawColor(203, 213, 225);
      doc.setLineDashPattern([1.5 * s, 1.5 * s], 0);
      doc.roundedRect(m, cy0, W - 2 * m, cardH, 3 * s, 3 * s, 'S');
      doc.setLineDashPattern([], 0);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(12 * s);
      doc.setTextColor(148, 163, 184);
      doc.text('Escala deste mês ainda não foi gerada', W / 2, cy0 + cardH / 2, { align: 'center', baseline: 'middle' });
      return;
    }
    const offset = ((cols - mo.days.length) * (cardW + gap)) / 2;
    mo.days.forEach((d, i) => {
      const x = m + offset + i * (cardW + gap), y = cy0;
      doc.setDrawColor(203, 213, 225);
      doc.setLineWidth(0.35 * s);
      doc.setFillColor(255, 255, 255);
      doc.roundedRect(x, y, cardW, cardH, 3 * s, 3 * s, 'FD');
      doc.setFillColor(...rgbStr(tint(GREEN, 0.9)));
      doc.roundedRect(x, y, cardW, headH, 3 * s, 3 * s, 'F');
      doc.rect(x, y + headH - 3 * s, cardW, 3 * s, 'F');
      doc.setDrawColor(...rgb(GREEN));
      doc.setLineWidth(0.7 * s);
      doc.line(x, y + headH, x + cardW, y + headH);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(weekdayPt);
      doc.setTextColor(...rgb(GREEN));
      doc.text(d.weekday, x + pad, y + headH * 0.3, { baseline: 'middle', charSpace: 0.3 * s });
      doc.setFontSize(datePt);
      doc.setTextColor(...rgb('#022c22'));
      doc.text(d.dayLabel, x + pad, y + headH * 0.68, { baseline: 'middle' });
      // horário em destaque
      const pc = PERIOD_COLOR[d.period ?? 'MANHÃ'] ?? '#155e75';
      doc.setFontSize(pillPt);
      const pw = pdfMeasure(d.shift, pillPt, true) + 4 * s;
      const px = x + cardW - pad - pw, py = y + headH * 0.62 - pillH / 2;
      doc.setFillColor(...rgb(pc));
      doc.roundedRect(px, py, pw, pillH, pillH / 2, pillH / 2, 'F');
      doc.setTextColor(255, 255, 255);
      doc.text(d.shift, px + pw / 2, py + pillH / 2, { align: 'center', baseline: 'middle' });
      if (d.period) {
        doc.setFontSize(Math.min(weekdayPt, pillPt * 0.62));
        doc.setTextColor(...rgb(pc));
        doc.text(d.period, px + pw / 2, py - 0.9 * s, { align: 'center', baseline: 'bottom', charSpace: 0.3 * s });
      }
      // só quem está escalado
      const rowsTop = y + headH + pad * 0.6;
      d.members.forEach((mm, k) => {
        const ry = rowsTop + rowH * (k + 0.5);
        if (k > 0) {
          doc.setDrawColor(226, 232, 240);
          doc.setLineWidth(0.2 * s);
          doc.line(x + pad, rowsTop + rowH * k, x + cardW - pad, rowsTop + rowH * k);
        }
        doc.setFillColor(...rgb(mm.color));
        if (mm.pending) {
          doc.setDrawColor(...rgb(mm.color));
          doc.setLineWidth(0.4 * s);
          doc.circle(x + pad + dot / 2, ry, dot / 2, 'S');
        } else doc.circle(x + pad + dot / 2, ry, dot / 2, 'F');
        doc.setFont('helvetica', mm.pending ? 'normal' : 'bold');
        doc.setFontSize(namePt);
        doc.setTextColor(...(mm.pending ? [100, 116, 139] as [number, number, number] : rgb('#0f172a')));
        doc.text(mm.name, x + pad + dot + 2.2 * s, ry, { baseline: 'middle' });
        if (mm.activity) {
          doc.setFont('helvetica', 'bold');
          doc.setFontSize(actPt);
          doc.setTextColor(...rgb(mm.color));
          doc.text(mm.activity.toUpperCase(), x + cardW - pad, ry, { baseline: 'middle', align: 'right' });
        }
      });
      if (d.note) {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7.5 * s);
        doc.setTextColor(71, 85, 105);
        doc.text(d.note, x + pad, y + cardH - 2.8 * s, { baseline: 'middle', maxWidth: cardW - 2 * pad });
      }
    });
  });

  if (footer) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5 * s);
    doc.setTextColor(100, 116, 139);
    doc.text(footer, W / 2, H - m - 1.5 * s, { align: 'center', baseline: 'middle' });
  }
  return doc;
}
