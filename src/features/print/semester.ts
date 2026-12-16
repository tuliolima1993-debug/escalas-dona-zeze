import { jsPDF } from 'jspdf';
import { fmtShift, fmtShort } from '@/domain/dates';
import { dayCoverage, mandatorySkills, semesterDays, semesterLabel, semesterMonths, type YM } from '@/domain/semester';
import type { Snapshot } from '@/domain/types';
import { GREEN, header, type DocModel } from './docs';
import { PERIOD_COLOR, periodOf } from './layout';

const MONTHS = ['JAN', 'FEV', 'MAR', 'ABR', 'MAI', 'JUN', 'JUL', 'AGO', 'SET', 'OUT', 'NOV', 'DEZ'];
const hex = (c: string): [number, number, number] => {
  const n = parseInt(c.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
const isVacancy = (name: string) => /^vaga\b/i.test(name.trim());

/** PDF do semestre (A4 paisagem): grade pessoas x sábados + "Minhas datas" de cada colaborador. */
export function renderSemesterPdf(s: Snapshot, start: YM) {
  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'landscape' });
  const label = semesterLabel(start.year, start.month).toUpperCase();
  doc.setProperties({ title: `Escala semestral — ${label}` });
  const W = 297, H = 210, m = 10;
  const days = semesterDays(s, start).filter((d) => d.members.length || d.kind !== 'extra');
  const people = s.employees
    .filter((e) => e.status === 'active' || days.some((d) => d.members.some((x) => x.employeeId === e.id)))
    .sort((a, b) => Number(isVacancy(a.shortName)) - Number(isVacancy(b.shortName)) || a.fullName.localeCompare(b.fullName));
  const regular = days.filter((d) => d.kind !== 'extra');
  const mand = mandatorySkills(s);
  const mainSkill = mand[0]?.skill;
  const AMBER: [number, number, number] = [219, 39, 119]; // rosa: distinto das cores de período
  const shifts = Array.from(new Set(regular.map((d) => fmtShift(d.startTime, d.endTime))));
  const common = shifts.length === 1 ? shifts[0] : '';
  const model = { org: 'ESCALA SEMESTRAL — SÁBADOS', monthText: label, shift: common } as unknown as DocModel;
  const unavailable = (id: string, date: string) => {
    const e = s.employees.find((x) => x.id === id);
    return (e?.admissionDate && date < e.admissionDate) || s.unavailability.some((u) => u.employeeId === id && date >= u.startDate && date <= u.endDate);
  };

  // ---------- Folha 1: grade ----------
  header(doc, W, m, 'Cultivo Dona Zezé Conde', model, 22);
  let y = m + 25;
  y = timeBanner(y) + 2;
  const nameW = 58, totW = 0; // sem coluna de total no PDF (fica só na tela)
  const colW = (W - 2 * m - nameW - totW) / days.length;
  const monthH = 6.5, dayH = 7.5;
  const legendH = 8;
  const rowH = Math.min(9, (H - m - legendH - 3 - (y + monthH + dayH)) / Math.max(people.length + (mainSkill ? 1.2 : 0) + 0.3, 1));
  const x0 = m + nameW;
  const uniform = (w: number, start: number) => {
    doc.setFont('helvetica', 'bold');
    let pt = start;
    for (const e of people) { doc.setFontSize(pt); while (pt > 6.5 && doc.getTextWidth(e.fullName) > w) { pt -= 0.25; doc.setFontSize(pt); } }
    return pt;
  };
  const namePt = uniform(nameW - 7.5, Math.min(11, rowH * 1.45));

  // meses
  let i = 0;
  while (i < days.length) {
    const mo = days[i].ym.month;
    let n = 0;
    while (i + n < days.length && days[i + n].ym.month === mo) n++;
    doc.setFillColor(...GREEN);
    doc.rect(x0 + i * colW + 0.3, y, n * colW - 0.6, monthH, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(255, 255, 255);
    doc.text(`${MONTHS[mo - 1]} ${days[i].ym.year}`, x0 + (i + n / 2) * colW, y + monthH / 2, { align: 'center', baseline: 'middle' });
    i += n;
  }
  y += monthH + 0.8;
  days.forEach((d, k) => {
    const c = hex(PERIOD_COLOR[periodOf(d.startTime)]);
    doc.setFillColor(...c);
    doc.roundedRect(x0 + k * colW + 0.5, y, colW - 1, dayH - 1, 1, 1, 'F');
    if (d.kind === 'extra') { doc.setDrawColor(220, 38, 38); doc.setLineWidth(0.5); doc.roundedRect(x0 + k * colW + 0.5, y, colW - 1, dayH - 1, 1, 1, 'S'); }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(Math.min(10, colW * 1.3));
    doc.setTextColor(255, 255, 255);
    doc.text(d.date.slice(8), x0 + (k + 0.5) * colW, y + (dayH - 1) / 2, { align: 'center', baseline: 'middle' });
  });
  y += dayH;

  people.forEach((e, r) => {
    const vac = isVacancy(e.shortName);
    const ry = y + r * rowH;
    if (r % 2 === 1) { doc.setFillColor(248, 250, 252); doc.rect(m, ry, W - 2 * m, rowH, 'F'); }
    doc.setFont('helvetica', vac ? 'bolditalic' : 'bold');
    doc.setTextColor(...(vac ? [91, 33, 182] as [number, number, number] : [15, 23, 42] as [number, number, number]));
    doc.setFontSize(namePt);
    const apt = mainSkill && e.skillIds.includes(mainSkill.id);
    if (apt) {
      doc.setFillColor(...AMBER);
      doc.circle(m + 3, ry + rowH / 2, 2, 'F');
      doc.setTextColor(255, 255, 255);
      doc.setFontSize(7);
      doc.text(mainSkill!.name[0], m + 3, ry + rowH / 2, { align: 'center', baseline: 'middle' });
      doc.setFontSize(namePt);
      doc.setTextColor(...(vac ? [91, 33, 182] as [number, number, number] : [15, 23, 42] as [number, number, number]));
    }
    doc.text(e.fullName, m + 6, ry + rowH / 2, { baseline: 'middle' });
    let n = 0;
    days.forEach((d, k) => {
      const mem = d.members.find((x) => x.employeeId === e.id);
      const on = !!mem;
      const cx = x0 + k * colW;
      if (on) {
        if (d.kind !== 'extra') n++;
        const isMand = !!mem?.activityId && mand.some((r) => r.skillId === mem.activityId);
        doc.setFillColor(...(isMand ? AMBER : vac ? [139, 92, 246] as [number, number, number] : [5, 150, 105] as [number, number, number]));
        doc.roundedRect(cx + 0.8, ry + 0.9, colW - 1.6, rowH - 1.8, 1, 1, 'F');
        if (isMand) {
          const sk = mand.find((r) => r.skillId === mem!.activityId)!.skill;
          doc.setFont('helvetica', 'bold');
          doc.setFontSize(Math.min(9, rowH * 1.2));
          doc.setTextColor(255, 255, 255);
          doc.text(sk.name[0], cx + colW / 2, ry + rowH / 2, { align: 'center', baseline: 'middle' });
        }
      } else if (unavailable(e.id, d.date)) {
        doc.setFillColor(226, 232, 240);
        doc.rect(cx + 0.8, ry + 0.9, colW - 1.6, rowH - 1.8, 'F');
      }
    });
    void n;
  });
  let gy = y + people.length * rowH;
  if (mainSkill) {
    const cy = gy + 0.6;
    const ch = rowH * 1.1;
    doc.setFillColor(253, 242, 248);
    doc.rect(m, cy, W - 2 * m, ch, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(Math.min(10, ch * 1.3));
    doc.setTextColor(...AMBER);
    doc.text(`${mainSkill.name.toUpperCase()} COBERTA`, m + 1.5, cy + ch / 2, { baseline: 'middle' });
    days.forEach((d, k) => {
      if (!d.members.length) return;
      const ok = dayCoverage(s, d).length === 0;
      const cx = x0 + (k + 0.5) * colW, my = cy + ch / 2;
      doc.setLineWidth(0.7);
      if (ok) {
        doc.setDrawColor(5, 150, 105);
        doc.line(cx - 1.6, my, cx - 0.4, my + 1.3);
        doc.line(cx - 0.4, my + 1.3, cx + 1.8, my - 1.5);
      } else {
        doc.setFillColor(220, 38, 38);
        doc.roundedRect(cx - 2.2, my - 2.2, 4.4, 4.4, 0.8, 0.8, 'F');
        doc.setDrawColor(255, 255, 255);
        doc.line(cx - 1.1, my - 1.1, cx + 1.1, my + 1.1);
        doc.line(cx + 1.1, my - 1.1, cx - 1.1, my + 1.1);
      }
    });
    doc.setDrawColor(244, 114, 182);
    doc.setLineWidth(0.4);
    doc.rect(m, cy, W - 2 * m, ch);
    gy = cy + ch;
  }
  const gridBottom = y + people.length * rowH;
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.2);
  for (let r = 0; r <= people.length; r++) doc.line(m, y + r * rowH, W - m, y + r * rowH);
  for (let k = 0; k <= days.length; k++) doc.line(x0 + k * colW, y, x0 + k * colW, gridBottom);
  // divisões entre meses mais fortes
  doc.setDrawColor(100, 116, 139);
  doc.setLineWidth(0.5);
  days.forEach((d, k) => { if (k > 0 && days[k - 1].ym.month !== d.ym.month) doc.line(x0 + k * colW, y - dayH, x0 + k * colW, gridBottom); });

  // legenda
  const ly = gy + 3 + legendH / 2;
  let lx = m;
  const chip = (color: [number, number, number], text: string, round = false) => {
    doc.setFillColor(...color);
    round ? doc.roundedRect(lx, ly - 2.5, 5, 5, 1, 1, 'F') : doc.rect(lx, ly - 2.5, 5, 5, 'F');
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(51, 65, 85);
    doc.text(text, lx + 6.5, ly, { baseline: 'middle' });
    lx += 6.5 + doc.getTextWidth(text) + 6;
  };
  chip([5, 150, 105], 'vem no sábado', true);
  if (mainSkill) chip(AMBER, `${mainSkill.name[0]} = faz ${mainSkill.name} (bolinha no nome = apto)`, true);
  if (people.some((e) => isVacancy(e.shortName))) chip([139, 92, 246], 'vaga a contratar', true);
  chip([226, 232, 240], 'indisponível (treinamento, férias)');
  for (const per of ['MANHÃ', 'TARDE', 'NOITE']) chip(hex(PERIOD_COLOR[per]), per.toLowerCase(), true);

  // ---------- Folha 2: minhas datas ----------
  doc.addPage('a4', 'landscape');
  header(doc, W, m, 'Cultivo Dona Zezé Conde', { ...model, org: 'MINHAS DATAS — ESCALA SEMESTRAL' } as DocModel, 22);
  y = timeBanner(m + 25) + 2;
  const months = semesterMonths(start.year, start.month);
  const nW = 64, tW = 0;
  const mW = (W - 2 * m - nW - tW) / 6;
  doc.setFillColor(...GREEN);
  doc.rect(m, y, W - 2 * m, 8, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(255, 255, 255);
  doc.text('NOME', m + 2, y + 4, { baseline: 'middle' });
  months.forEach((mo, k) => doc.text(`${MONTHS[mo.month - 1]}/${String(mo.year).slice(2)}`, m + nW + (k + 0.5) * mW, y + 4, { align: 'center', baseline: 'middle' }));
  y += 8;
  const rh = Math.min(10.5, (H - m - 14 - y) / Math.max(people.length, 1));
  const namePt2 = uniform(nW - 3, Math.min(12, rh * 1.3));
  people.forEach((e, r) => {
    const ry = y + r * rh;
    if (r % 2 === 1) { doc.setFillColor(248, 250, 252); doc.rect(m, ry, W - 2 * m, rh, 'F'); }
    const vac = isVacancy(e.shortName);
    doc.setFont('helvetica', vac ? 'bolditalic' : 'bold');
    doc.setTextColor(...(vac ? [91, 33, 182] as [number, number, number] : [15, 23, 42] as [number, number, number]));
    doc.setFontSize(namePt2);
    doc.text(e.fullName, m + 2, ry + rh / 2, { baseline: 'middle' });
    let total = 0;
    months.forEach((mo, k) => {
      const mine = days.filter((d) => d.ym.month === mo.month && d.ym.year === mo.year && d.members.some((x) => x.employeeId === e.id));
      total += mine.filter((d) => d.kind !== 'extra').length;
      // cada data como etiqueta colorida pelo período
      let cx = m + nW + k * mW + 1.5;
      doc.setFontSize(Math.min(10, rh * 1.15));
      for (const d of mine) {
        const t = d.date.slice(8);
        const w = doc.getTextWidth(t) + 2.6;
        doc.setFillColor(...hex(PERIOD_COLOR[periodOf(d.startTime)]));
        doc.roundedRect(cx, ry + rh / 2 - 2.6, w, 5.2, 1.2, 1.2, 'F');
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(255, 255, 255);
        doc.text(t, cx + w / 2, ry + rh / 2, { align: 'center', baseline: 'middle' });
        cx += w + 1.2;
      }
    });
    void total;
  });
  const by = y + people.length * rh;
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.2);
  for (let r = 0; r <= people.length; r++) doc.line(m, y + r * rh, W - m, y + r * rh);
  for (let k = 0; k <= 6; k++) doc.line(m + nW + k * mW, y - 8, m + nW + k * mW, by);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(71, 85, 105);
  const times = Array.from(new Set(days.map((d) => fmtShift(d.startTime, d.endTime))));
  doc.text(`Dia do mês em cada etiqueta; cor = período (azul manhã, laranja tarde, roxo noite). Horário: ${times.join(' · ')}. Trocas só com aviso ao responsável.`, m, H - m - 4);
  void fmtShort;
  return doc;

  /** Faixa com o horário dos sábados, bem visível. */
  function timeBanner(top: number) {
    const h = 9;
    const items = common
      ? [{ text: `SÁBADOS DAS ${common.toUpperCase()}`, start: regular[0]?.startTime ?? '06:00' }]
      : Array.from(new Map(regular.map((d) => [fmtShift(d.startTime, d.endTime), d.startTime])).entries()).map(([t, st]) => ({ text: t.toUpperCase(), start: st }));
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(71, 85, 105);
    doc.text(common ? 'HORÁRIO' : 'HORÁRIOS (cor do dia)', m, top + h / 2, { baseline: 'middle' });
    let x = m + doc.getTextWidth(common ? 'HORÁRIO' : 'HORÁRIOS (cor do dia)') + 3;
    for (const it of items) {
      const per = periodOf(it.start);
      const t = `${per}  ·  ${it.text}`;
      doc.setFontSize(13);
      const w = doc.getTextWidth(t) + 10;
      doc.setFillColor(...hex(PERIOD_COLOR[per]));
      doc.roundedRect(x, top, w, h, h / 2, h / 2, 'F');
      doc.setTextColor(255, 255, 255);
      doc.text(t, x + w / 2, top + h / 2, { align: 'center', baseline: 'middle' });
      x += w + 3;
    }
    return top + h;
  }
}
