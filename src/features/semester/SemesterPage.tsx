import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Cake, CalendarRange, FileDown, Info, Save, Sparkles, UserPlus, X } from 'lucide-react';
import { birthdayMarks, parseBirthdayList } from '@/domain/birthdays';
import { toast } from 'sonner';
import { useSnapshot } from '@/data/DataProvider';
import { fmtShift, fmtShort, saturdaysOfMonth } from '@/domain/dates';
import { addAssignment, DomainError, removeAssignment, uid } from '@/domain/mutations';
import {
  availableSaturdays, defaultRules, generateSemesterWithRules, semesterCommits, semesterDays, semesterIssues, semesterLabel, semesterMonths,
  dayCoverage, mandatorySkills, semesterTargets, setSemesterTime, upcomingSemesters, type SemesterReport, type SemesterRules, type YM,
} from '@/domain/semester';
import { hasErrors } from '@/domain/validate';
import type { Snapshot } from '@/domain/types';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/form';
import { Badge, PageHeader } from '@/components/ui/misc';
import { cn } from '@/lib/utils';
import { todayISO } from '@/features/schedule/lookups';
import { PERIOD_COLOR, periodOf } from '@/features/print/layout';
import { renderSemesterPdf } from '@/features/print/semester';

const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
export const isVacancy = (name: string) => /^vaga\b/i.test(name.trim());

/** Rascunho do semestre: as cotas mensais antigas não valem aqui (o semestre é a referência). */
function toDraft(s: Snapshot, start: YM): Snapshot {
  const d = structuredClone(s);
  const ms = semesterMonths(start.year, start.month);
  for (const sc of d.schedules) if (ms.some((m) => m.year === sc.year && m.month === sc.month)) sc.useQuotas = false;
  return d;
}

export function SemesterPage() {
  const { s, can, run, setPeriod } = useSnapshot();
  const today = todayISO();
  const options = useMemo(() => upcomingSemesters(today, 3), [today]);
  const [startKey, setStartKey] = useState(`${options[0].year}-${options[0].month}`);
  const start: YM = { year: Number(startKey.split('-')[0]), month: Number(startKey.split('-')[1]) };
  const [perDay, setPerDay] = useState(s.settings.idealPerDay);
  const [draft, setDraft] = useState<Snapshot | null>(null);
  const [vacOpen, setVacOpen] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [report, setReport] = useState<SemesterReport | null>(null);
  const [confirmShort, setConfirmShort] = useState(false);
  /** Saídas marcadas em vermelho: quem foi tirado de cada sábado e qual atividade fazia (para quem entrar no lugar). */
  const [removed, setRemoved] = useState<Record<string, { employeeId: string; name: string; activityId: string | null }[]>>({});
  const view = useMemo(() => (draft ? { ...draft, settings: s.settings } : s), [draft, s]);

  const days = useMemo(() => semesterDays(view, start), [view, startKey]);
  const people = useMemo(
    () =>
      view.employees
        .filter((e) => e.status === 'active' || days.some((d) => d.members.some((m) => m.employeeId === e.id)))
        .sort((a, b) => Number(isVacancy(a.shortName)) - Number(isVacancy(b.shortName)) || a.fullName.localeCompare(b.fullName)),
    [view, days],
  );
  const targets = useMemo(() => semesterTargets(view, start, perDay), [view, startKey, perDay]);
  const issues = useMemo(() => semesterIssues(view, start, today), [view, startKey, today]);
  const sats = semesterMonths(start.year, start.month).reduce((n, m) => n + saturdaysOfMonth(m.year, m.month).length, 0);
  const tvals = Object.values(targets);
  const avg = tvals.length ? tvals.reduce((a, b) => a + b, 0) / tvals.length : 0;
  const maxT = tvals.length ? Math.max(...tvals) : 0;
  const filled = days.some((d) => d.members.length);
  const closedMonths = semesterMonths(start.year, start.month).filter((m) => s.schedules.find((x) => x.year === m.year && x.month === m.month)?.status === 'closed');

  const countOf = (id: string) => days.reduce((n, d) => n + (d.kind !== 'extra' && d.members.some((m) => m.employeeId === id) ? 1 : 0), 0);
  // aniversários: só na tela (nunca no papel)
  // sempre os aniversários salvos (mesmo com um rascunho aberto de antes)
  const marks = useMemo(() => (days.length ? birthdayMarks({ ...view, settings: s.settings }, days[0].date, days[days.length - 1].date) : []), [view, s.settings, days]);
  const bdCount = Object.keys(s.settings.print?.birthdays ?? {}).length;
  const markOf = (id: string, date: string) => marks.find((m) => m.employeeId === id && m.saturday === date);
  const unavailable = (id: string, date: string) => {
    const e = view.employees.find((x) => x.id === id);
    return (e?.admissionDate && date < e.admissionDate) || !!markOf(id, date)?.blocks || view.unavailability.some((u) => u.employeeId === id && date >= u.startDate && date <= u.endDate);
  };
  const [bdOpen, setBdOpen] = useState(false);

  const mand = mandatorySkills(view);
  const mandIds = new Set(mand.map((r) => r.skillId));
  const mainSkill = mand[0]?.skill;
  const uncovered = days.filter((d) => d.members.length > 0 && dayCoverage(view, d).length > 0);
  const conflicts = days.flatMap((d) =>
    d.members
      .filter((m) => m.employeeId && unavailable(m.employeeId, d.date))
      .map((m) => ({ date: d.date, key: m.key, locked: d.locked, name: view.employees.find((e) => e.id === m.employeeId)?.shortName ?? '' })),
  );

  function fixConflicts() {
    let base = draft ?? toDraft(s, start);
    const locked = conflicts.filter((c) => c.locked);
    for (const c of conflicts.filter((x) => !x.locked)) {
      try { base = removeAssignment(base, c.key); } catch { /* mês encerrado: fica como está */ }
    }
    setDraft(base);
    toast.success('Retirado(s) dos sábados em que está indisponível. Gere uma nova sugestão ou complete clicando, e salve.');
    if (locked.length) toast.warning(`Sábado(s) bloqueado(s) não foram alterados: ${locked.map((c) => `${c.name} em ${fmtShort(c.date)}`).join(', ')}. Desbloqueie em Escalas para mudar.`, { duration: 12000 });
  }

  function generate(rules: SemesterRules) {
    try {
      const r = generateSemesterWithRules(toDraft(s, start), start, rules);
      setPerDay(rules.perDay);
      setDraft(r.draft);
      setReport(r.report);
      setRemoved({});
      setRulesOpen(false);
      toast.success('Sugestão pronta. Confira, ajuste clicando nas células e salve.');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Não foi possível gerar.');
    }
  }

  function toggle(empId: string, date: string) {
    if (!can.edit) return;
    const base = draft ?? toDraft(s, start);
    const day = semesterDays(base, start).find((d) => d.date === date)!;
    const m = day.members.find((x) => x.employeeId === empId);
    try {
      if (m) {
        setDraft(removeAssignment(base, m.key));
        const name = view.employees.find((e) => e.id === empId)?.shortName ?? '';
        setRemoved((r) => ({ ...r, [date]: [...(r[date] ?? []), { employeeId: empId, name, activityId: m.activityId }] }));
      } else {
        // se alguém saiu deste sábado, quem entra herda a atividade (ex.: Clonagem), quando tiver a habilidade
        const emp = view.employees.find((e) => e.id === empId);
        const out = (removed[date] ?? []).filter((x) => x.employeeId !== empId);
        const heir = out.find((x) => !x.activityId || emp?.skillIds.includes(x.activityId)) ?? out[0];
        let act = heir?.activityId && emp?.skillIds.includes(heir.activityId) ? heir.activityId : null;
        // se o sábado está sem Clonagem (ou outra atividade obrigatória) e a pessoa é apta, ela entra nessa atividade
        if (!act) act = dayCoverage(base, day).find((c) => emp?.skillIds.includes(c.skillId))?.skillId ?? null;
        setDraft(addAssignment(base, date, { employeeId: empId, activityId: act, reservedLabel: null, requiredSkillId: null }));
        setRemoved((r) => {
          const list = (r[date] ?? []).filter((x) => x.employeeId !== empId);
          const i = heir ? list.indexOf(heir) : -1;
          const next = i >= 0 ? [...list.slice(0, i), ...list.slice(i + 1)] : list.slice(1);
          const copy = { ...r };
          if (next.length) copy[date] = next; else delete copy[date];
          return copy;
        });
      }
    } catch (e) {
      toast.error(e instanceof DomainError ? e.message : 'Não foi possível alterar.');
    }
  }

  const regular = days.filter((d) => d.kind !== 'extra');
  const times = Array.from(new Set(regular.map((d) => `${d.startTime}|${d.endTime}`)));
  const common = times.length === 1 ? { startTime: times[0].split('|')[0], endTime: times[0].split('|')[1] } : undefined;
  const [timeOpen, setTimeOpen] = useState(false);
  const [tStart, setTStart] = useState('14:00');
  const [tEnd, setTEnd] = useState('16:00');
  function applyTime() {
    if (!tStart || !tEnd || tEnd <= tStart) return toast.error('O fim deve ser depois do início.');
    try {
      setDraft(setSemesterTime(draft ?? toDraft(s, start), start, tStart, tEnd));
      setTimeOpen(false);
      toast.success(`Horário ${fmtShift(tStart, tEnd)} aplicado a todos os sábados do semestre. Clique em "Salvar semestre".`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Não foi possível alterar o horário.');
    }
  }

  const shortDays = days.filter((d) => d.kind !== 'extra' && !d.locked && d.members.filter((m) => m.employeeId).length < Math.min(d.idealSize ?? perDay, s.settings.maxPerDay));

  async function save(force = false) {
    if (!draft) return;
    if (shortDays.length && !force) return setConfirmShort(true);
    setConfirmShort(false);
    const months = semesterMonths(start.year, start.month);
    const ok = await run(async (r) => {
      for (const m of months) {
        const sc = s.schedules.find((x) => x.year === m.year && x.month === m.month);
        if (sc?.useQuotas && sc.status !== 'closed') await r.setQuotas(m.year, m.month, {}, false);
      }
      for (const p of semesterCommits(draft, start)) await r.commitMonth(p);
    }, `Semestre ${semesterLabel(start.year, start.month)} salvo. Escalas, assinaturas e 5x2 já usam esta escala.`);
    if (ok) { setDraft(null); setRemoved({}); setReport(null); }
  }

  function pdf() {
    const doc = renderSemesterPdf(view, start);
    window.open(URL.createObjectURL(new Blob([doc.output('arraybuffer')], { type: 'application/pdf' })), '_blank');
  }

  // agrupamento de colunas por mês
  const groups: { label: string; n: number }[] = [];
  for (const d of days) {
    const lbl = MONTHS[d.ym.month - 1];
    const last = groups[groups.length - 1];
    if (last?.label === lbl) last.n++;
    else groups.push({ label: lbl, n: 1 });
  }

  return (
    <div>
      <PageHeader
        title="Semestre"
        description={
          <span className="flex flex-wrap items-center gap-2">
            Escala de sábados para os próximos 6 meses · {semesterLabel(start.year, start.month)}
            {draft ? <Badge className="bg-amber-100 text-amber-800">Rascunho não salvo</Badge> : filled ? <Badge className="bg-emerald-100 text-emerald-800">Salvo</Badge> : null}
          </span>
        }
        actions={
          <>
            <Button variant="outline" onClick={pdf} disabled={!filled}><FileDown className="h-4 w-4" />PDF do semestre</Button>
            {can.edit && <Button variant="outline" onClick={() => setBdOpen(true)}><Cake className="h-4 w-4" />Aniversários{bdCount ? ` (${bdCount})` : ' (nenhum)'}</Button>}
            {can.edit && <Button variant="outline" onClick={() => setVacOpen(true)}><UserPlus className="h-4 w-4" />Vagas a contratar</Button>}
            {can.edit && <Button variant={draft ? 'outline' : 'default'} onClick={() => setRulesOpen(true)}><Sparkles className="h-4 w-4" />{filled ? 'Gerar nova sugestão' : 'Gerar sugestão'}</Button>}
            {draft && <Button variant="ghost" onClick={() => { setDraft(null); setRemoved({}); setReport(null); }}><X className="h-4 w-4" />Descartar</Button>}
            {draft && <Button onClick={() => save()}><Save className="h-4 w-4" />Salvar semestre</Button>}
          </>
        }
      />

      <div className="mb-4 flex flex-wrap items-end gap-4">
        <Field label="Semestre" className="w-56">
          <Select value={startKey} onChange={(e) => { setStartKey(e.target.value); setDraft(null); setRemoved({}); setReport(null); }}>
            {options.map((o) => <option key={`${o.year}-${o.month}`} value={`${o.year}-${o.month}`}>{semesterLabel(o.year, o.month)}</option>)}
          </Select>
        </Field>
        <div className="rounded-xl border px-3 py-2 text-sm"><span className="text-muted-foreground">Pessoas por sábado: </span><b>{perDay}</b></div>
        <button
          type="button"
          disabled={!can.edit}
          onClick={() => { if (common) { setTStart(common.startTime); setTEnd(common.endTime); } setTimeOpen(true); }}
          className="rounded-xl border px-3 py-2 text-left text-sm hover:bg-muted"
          title="Mudar o horário de todos os sábados do semestre"
        >
          <span className="text-muted-foreground">Horário dos sábados: </span>
          <b className="rounded px-1.5 py-0.5 text-white" style={{ background: PERIOD_COLOR[periodOf(common?.startTime ?? regular[0]?.startTime ?? '06:00')] }}>
            {common ? fmtShift(common.startTime, common.endTime) : 'varia por data'}
          </b>
          {can.edit && <span className="ml-1 text-xs text-muted-foreground">(alterar)</span>}
        </button>
        <div className="grid flex-1 grid-cols-3 gap-3 min-w-[420px]">
          <Kpi label="Sábados no semestre" value={String(sats)} />
          <Kpi label="Sugestão por pessoa" value={`${Math.floor(avg)} a ${Math.ceil(maxT)}`} />
          <Kpi label="Frequência média" value={avg ? `a cada ${(sats / avg).toFixed(1).replace('.', ',')} sem.` : '—'} />
        </div>
      </div>

      {mainSkill && filled && (
        <div className={cn('mb-3 rounded-xl px-4 py-2.5 text-sm font-semibold', uncovered.length ? 'border-2 border-red-300 bg-red-50 text-red-800' : 'bg-emerald-50 text-emerald-800')}>
          {uncovered.length
            ? `${mainSkill.name} sem cobertura em: ${uncovered.map((d) => fmtShort(d.date)).join(', ')}. Coloque uma pessoa apta (bolinha "${mainSkill.name[0]}") nesses sábados.`
            : `✓ ${mainSkill.name} coberta em todos os ${days.filter((d) => d.members.length).length} sábados do semestre.`}
        </div>
      )}
      {Object.keys(removed).length > 0 && (
        <div className="mb-3 rounded-xl border-2 border-red-300 bg-red-50 px-4 py-3 text-sm text-red-800">
          <b>Trocas pendentes:</b>{' '}
          {Object.entries(removed).sort().map(([d, l]) => `${fmtShort(d)} (saiu ${l.map((x) => x.name).join(', ')})`).join(' · ')}
          <span className="block text-xs">Clique na casa de outra pessoa nesse mesmo sábado para colocá-la no lugar. Quem entra herda a atividade de quem saiu (ex.: Clonagem), se tiver a habilidade.</span>
        </div>
      )}
      {report && (report.below.length > 0 || report.above.length > 0 || report.short.length > 0) && (
        <div className="mb-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <b>Regras que não deu para cumprir totalmente:</b>
          {report.below.length > 0 && <div>Abaixo do mínimo: {report.below.map((x) => `${x.name} (${x.count}/${x.min})`).join(', ')}</div>}
          {report.above.length > 0 && <div>Acima do máximo: {report.above.map((x) => `${x.name} (${x.count}/${x.max})`).join(', ')}</div>}
          {report.short.length > 0 && <div>Sábados incompletos: {report.short.map(fmtShort).join(', ')} (faltou gente disponível com as regras escolhidas)</div>}
        </div>
      )}
      {conflicts.length > 0 && (
        <div className="mb-3 flex flex-wrap items-center gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          <span className="font-semibold">Escalado(a) durante férias/afastamento:</span>
          <span className="flex-1">{conflicts.map((c) => `${c.name} em ${fmtShort(c.date)}`).join(' · ')}</span>
          {can.edit && <Button size="sm" variant="outline" onClick={fixConflicts}>Tirar desses sábados</Button>}
        </div>
      )}
      {closedMonths.length > 0 && (
        <p className="mb-3 flex items-center gap-2 text-sm text-muted-foreground"><Info className="h-4 w-4" />Meses encerrados não são alterados: {closedMonths.map((m) => MONTHS[m.month - 1]).join(', ')}.</p>
      )}
      <div className="mb-3 flex flex-wrap gap-2 text-xs">
        {issues.map(({ ym, issues: is }) => {
          const err = hasErrors(is);
          const n = is.filter((i) => i.severity === 'error').length;
          return (
            <Link key={ym.month} to="/escalas" onClick={() => setPeriod(ym.year, ym.month)} className={cn('rounded-full px-2.5 py-1 font-semibold', err ? 'bg-red-100 text-red-700' : 'bg-emerald-50 text-emerald-800')}>
              {MONTHS[ym.month - 1]}: {err ? `${n} problema(s)` : 'ok'}
            </Link>
          );
        })}
        <span className="self-center text-muted-foreground">Mesmas regras da tela Escalas (Clonagem, transporte, férias). Atividades e detalhes de cada sábado continuam em Escalas.</span>
      </div>

      <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full border-collapse text-xs" style={{ minWidth: 220 + days.length * 30 }}>
          <thead>
            <tr>
              <th className="sticky left-0 z-10 bg-card" />
              {groups.map((g, i) => <th key={i} colSpan={g.n} className="border-l border-b px-1 py-1.5 text-sm font-bold capitalize">{g.label}</th>)}
              <th className="border-l border-b px-2">Total</th>
            </tr>
            <tr>
              <th className="sticky left-0 z-10 bg-card" />
              {days.map((d) => {
                const extra = d.kind === 'extra';
                const color = PERIOD_COLOR[periodOf(d.startTime)];
                return (
                  <th key={d.date} title={`${extra ? d.label ?? 'Data extra' : 'Sábado'} ${fmtShort(d.date)} · ${fmtShift(d.startTime, d.endTime)}`} className="border-l border-b px-0.5 py-1">
                    <div className={cn('mx-auto w-7 rounded py-0.5 font-bold text-white', extra && 'ring-2 ring-red-400')} style={{ background: color }}>{Number(d.date.slice(8))}</div>
                    {shortDays.some((x) => x.date === d.date) && <div className="mt-0.5 animate-pulse rounded bg-red-600 px-0.5 text-[9px] font-black leading-tight text-white">falta {Math.min(d.idealSize ?? perDay, s.settings.maxPerDay) - d.members.filter((m) => m.employeeId).length}</div>}
                  </th>
                );
              })}
              <th className="border-l border-b" />
            </tr>
          </thead>
          <tbody>
            {people.map((e, i) => {
              const vac = isVacancy(e.shortName);
              const n = countOf(e.id);
              const t = targets[e.id] ?? 0;
              const off = Math.abs(n - t) > 1.01 && filled;
              return (
                <tr key={e.id} className={cn(vac && i > 0 && !isVacancy(people[i - 1].shortName) && 'border-t-2 border-slate-400')}>
                  <td className={cn('sticky left-0 z-10 max-w-[200px] truncate border-b bg-card px-2 py-1 text-[13px] font-semibold', vac && 'italic text-violet-700')} title={e.fullName}>
                    {mand.filter((r) => e.skillIds.includes(r.skillId)).map((r) => (
                      <span key={r.skillId} title={`Apto(a) a ${r.skill.name}`} className="mr-1 inline-flex h-4 w-4 items-center justify-center rounded-full bg-pink-600 align-[-2px] text-[10px] font-black text-white">{r.skill.name[0]}</span>
                    ))}
                    {e.fullName}
                    {e.admissionDate && e.admissionDate > `${start.year}-${String(start.month).padStart(2, '0')}-01` && <span className="ml-1 text-[11px] font-normal text-muted-foreground">desde {fmtShort(e.admissionDate)}</span>}
                  </td>
                  {days.map((d) => {
                    const mem = d.members.find((m) => m.employeeId === e.id);
                    const on = !!mem;
                    const mandAct = mem?.activityId && mandIds.has(mem.activityId) ? mand.find((r) => r.skillId === mem.activityId)!.skill : null;
                    const na = unavailable(e.id, d.date);
                    const out = !on && (removed[d.date] ?? []).some((x) => x.employeeId === e.id);
                    const bd = markOf(e.id, d.date);
                    const bdText = bd ? `Aniversário de ${e.shortName}: ${bd.weekday} ${fmtShort(bd.birthday)}${bd.blocks ? ' — não vem neste sábado' : ''}` : '';
                    return (
                      <td key={d.date} className="relative border-b border-l p-0.5">
                        {bd && !bd.blocks && <Cake className="pointer-events-none absolute right-0.5 top-0.5 z-[1] h-3 w-3 text-red-600" aria-label={bdText} />}
                        <button
                          type="button"
                          disabled={!can.edit || d.locked || (na && !on)}
                          onClick={() => toggle(e.id, d.date)}
                          className={cn(
                            'block h-6 w-full rounded transition-colors',
                            out ? 'border-2 border-dashed border-red-500 bg-red-100 text-[11px] font-black leading-none text-red-600 hover:bg-red-200' :
                            on && na ? 'bg-red-500 ring-2 ring-red-300 hover:bg-red-600' : on ? (mandAct ? 'bg-pink-600 text-[11px] font-black text-white hover:bg-pink-700' : vac ? 'bg-violet-500 hover:bg-violet-600' : 'bg-emerald-600 hover:bg-emerald-700') : bd?.blocks ? 'flex cursor-not-allowed items-center justify-center border-2 border-red-500 bg-red-100' : na ? 'cursor-not-allowed bg-slate-200' : 'hover:bg-emerald-100',
                          )}
                          aria-label={`${e.shortName} ${fmtShort(d.date)}`}
                          title={bd && (bd.blocks || !on) ? bdText : mandAct && !(on && na) ? `${e.shortName} faz ${mandAct.name} em ${fmtShort(d.date)}` : out ? `Você tirou ${e.shortName} de ${fmtShort(d.date)}: coloque outra pessoa neste sábado (ou clique aqui para desfazer)` : on && na ? `${e.shortName} está indisponível em ${fmtShort(d.date)} (${bd?.blocks ? 'aniversário' : 'férias/afastamento'}) — clique para tirar` : undefined}
                        >{out ? '×' : mandAct && !(on && na) ? mandAct.name[0] : bd?.blocks && !on ? <Cake className="h-3.5 w-3.5 text-red-600" /> : null}</button>
                      </td>
                    );
                  })}
                  <td className={cn('border-b border-l px-2 text-center text-sm font-bold', off && 'bg-amber-100 text-amber-800')} title={`Sugestão: ${t.toFixed(1).replace('.', ',')} (de ${availableSaturdays(view, start, e.id)} sábados disponíveis)`}>{n}</td>
                </tr>
              );
            })}
            {mainSkill && (
              <tr className="border-t-2 border-pink-300">
                <td className="sticky left-0 z-10 bg-card px-2 py-1 font-semibold text-pink-700">{mainSkill.name} coberta?</td>
                {days.map((d) => {
                  const miss = dayCoverage(view, d);
                  const empty = d.members.length === 0;
                  return (
                    <td key={d.date} className="border-l text-center" title={empty ? '' : miss.length ? `Falta: ${miss.map((x) => `${x.name} (${x.have}/${x.need})`).join(', ')}` : 'Coberta'}>
                      {empty ? '' : miss.length ? <span className="inline-block rounded bg-red-600 px-1 text-[11px] font-black text-white">✗</span> : <span className="text-[13px] font-black text-emerald-600">✓</span>}
                    </td>
                  );
                })}
                <td className="border-l" />
              </tr>
            )}
            <tr>
              <td className="sticky left-0 z-10 bg-card px-2 py-1 text-muted-foreground">Por sábado</td>
              {days.map((d) => {
                const c = d.members.filter((m) => m.employeeId).length;
                const want = d.kind === 'extra' ? c : Math.min(d.idealSize ?? perDay, s.settings.maxPerDay);
                return <td key={d.date} className={cn('border-l text-center', c === want ? 'text-muted-foreground' : 'font-bold text-red-600')}>{c}</td>;
              })}
              <td className="border-l" />
            </tr>
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-xs text-muted-foreground">
        {mainSkill && <>Rosa com "{mainSkill.name[0]}" = faz {mainSkill.name} · bolinha "{mainSkill.name[0]}" no nome = apto(a) a {mainSkill.name} · </>}Verde = vem no sábado · Roxo = vaga a contratar · Cinza = indisponível (treinamento, férias, ainda não admitido) · Vermelho = escalado durante férias/aniversário (corrigir) · Bolo vermelho = aniversário (sábado ou sexta: não vem no sábado; outros dias: só aviso). Aniversários aparecem só na tela, nunca no papel · Cor do dia = período (azul manhã, laranja tarde, roxo noite) · Contorno vermelho = data extra.
        {can.edit && ' Clique numa célula para incluir ou tirar alguém; o total fica laranja quando foge da sugestão.'}
      </p>

      {marks.some((m) => m.blocks) && (
        <section className="mt-6" aria-label="Aniversários em sexta ou sábado">
          <h2 className="mb-1 flex items-center gap-2 text-base font-bold"><Cake className="h-4 w-4 text-red-600" />Aniversários em sexta ou sábado</h2>
          <p className="mb-2 text-xs text-muted-foreground">Só na tela (não sai no papel). A pessoa deve estar livre no sábado de folga.</p>
          <div className="overflow-x-auto rounded-xl border bg-card">
            <table className="w-full text-sm">
              <thead className="bg-muted text-left text-xs">
                <tr><th className="px-3 py-2">Colaborador</th><th className="px-3 py-2">Aniversário</th><th className="px-3 py-2">Sábado de folga</th><th className="px-3 py-2">Situação</th></tr>
              </thead>
              <tbody>
                {marks.filter((m) => m.blocks).sort((a, b) => a.birthday.localeCompare(b.birthday)).map((m) => {
                  const day = days.find((d) => d.date === m.saturday);
                  const mem = day?.members.find((x) => x.employeeId === m.employeeId);
                  const name = view.employees.find((e) => e.id === m.employeeId)?.fullName ?? '';
                  return (
                    <tr key={m.employeeId + m.saturday} className="border-t">
                      <td className="px-3 py-2 font-semibold">{name}</td>
                      <td className="px-3 py-2">{m.weekday === 'sex' ? 'Sexta' : 'Sábado'} {fmtShort(m.birthday)}</td>
                      <td className="px-3 py-2">Sábado {fmtShort(m.saturday)}</td>
                      <td className="px-3 py-2">
                        {mem ? (
                          <span className="flex flex-wrap items-center gap-2">
                            <span className="rounded-full bg-red-100 px-2.5 py-0.5 text-xs font-bold text-red-700">✗ Escalado(a): precisa alterar</span>
                            {can.edit && !day?.locked && (
                              <Button size="sm" variant="outline" onClick={() => toggle(m.employeeId, m.saturday)}>Tirar deste sábado</Button>
                            )}
                          </span>
                        ) : (
                          <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-bold text-emerald-800">✓ Livre: não precisa alterar</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <h2 className="mb-2 mt-6 flex items-center gap-2 text-base font-bold"><CalendarRange className="h-4 w-4" />Por semana</h2>
      <div className="grid gap-x-6 gap-y-1 sm:grid-cols-2 xl:grid-cols-3">
        {days.map((d) => {
          const dt = new Date(d.date + 'T12:00:00');
          const mon = new Date(dt); mon.setDate(dt.getDate() - 5);
          const fri = new Date(dt); fri.setDate(dt.getDate() - 1);
          const iso = (x: Date) => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
          const names = d.members.map((m) => (m.employeeId ? view.employees.find((e) => e.id === m.employeeId)?.shortName : m.reservedLabel) ?? 'Vaga').join(', ');
          return (
            <div key={d.date} className="border-b py-1.5 text-sm">
              <span className="text-muted-foreground">{d.kind === 'extra' ? (d.label ?? 'Data extra') : `Semana ${fmtShort(iso(mon))}–${fmtShort(iso(fri))}`} · </span>
              <span className="font-bold">{d.kind === 'extra' ? '' : 'Sáb '}{fmtShort(d.date)}</span>{' '}
              <span className="rounded px-1.5 py-0.5 text-[11px] font-bold text-white" style={{ background: PERIOD_COLOR[periodOf(d.startTime)] }}>{fmtShift(d.startTime, d.endTime)}</span>
              <div className={cn(!names && 'text-red-600')}>{names || 'sem equipe'}</div>
              {marks.filter((m) => m.saturday === d.date).map((m) => (
                <div key={m.employeeId} className="flex items-center gap-1 text-xs font-semibold text-red-600">
                  <Cake className="h-3 w-3" />Aniversário: {view.employees.find((e) => e.id === m.employeeId)?.shortName} ({m.weekday} {fmtShort(m.birthday)}){m.blocks ? ' — folga no sábado' : ''}
                </div>
              ))}
            </div>
          );
        })}
      </div>

      <VacancyDialog open={vacOpen} onOpenChange={setVacOpen} start={start} />
      {bdOpen && <BirthdayDialog onClose={() => setBdOpen(false)} />}
      {rulesOpen && <RulesDialog onClose={() => setRulesOpen(false)} onGenerate={generate} start={start} currentTime={common} />}
      <Dialog open={timeOpen} onOpenChange={setTimeOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Horário dos sábados do semestre</DialogTitle>
            <DialogDescription>Aplica a todos os sábados de {semesterLabel(start.year, start.month)}, sem mudar as pessoas. Datas extras, sábados bloqueados e meses encerrados ficam como estão. Para um sábado específico, use a tela Escalas.</DialogDescription>
          </DialogHeader>
          <DialogBody className="grid grid-cols-2 gap-4">
            <Field label="Início"><Input type="time" value={tStart} onChange={(e) => setTStart(e.target.value)} /></Field>
            <Field label="Fim"><Input type="time" value={tEnd} onChange={(e) => setTEnd(e.target.value)} /></Field>
          </DialogBody>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setTimeOpen(false)}>Cancelar</Button>
            <Button onClick={applyTime}>Aplicar horário</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={confirmShort} onOpenChange={setConfirmShort}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Há sábados incompletos</DialogTitle>
            <DialogDescription>
              {shortDays.map((d) => `${fmtShort(d.date)}: ${d.members.filter((m) => m.employeeId).length} de ${Math.min(d.idealSize ?? perDay, s.settings.maxPerDay)}`).join(' · ')}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmShort(false)}>Voltar e completar</Button>
            <Button variant="destructive" onClick={() => save(true)}>Salvar mesmo assim</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function Kpi({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl bg-muted px-4 py-2.5">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="text-xl font-extrabold">{value}</div>
    </div>
  );
}

/** Cria vagas a contratar como colaboradores "Vaga <setor> N", disponíveis a partir de uma data (fim do treinamento). */
function VacancyDialog({ open, onOpenChange, start }: { open: boolean; onOpenChange: (o: boolean) => void; start: YM }) {
  const { s, run } = useSnapshot();
  const [qty, setQty] = useState(3);
  const [sector, setSector] = useState('G&P');
  const [from, setFrom] = useState(() => {
    const d = new Date(start.year, start.month, 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
  });
  const existing = s.employees.filter((e) => isVacancy(e.shortName)).length;

  async function create() {
    const name = sector.trim();
    if (!name || qty < 1 || !from) return toast.error('Preencha setor, quantidade e data.');
    const ok = await run(async (r) => {
      let sec = s.sectors.find((x) => x.name.toLowerCase() === name.toLowerCase());
      if (!sec) {
        sec = { id: uid(), name, color: '#7c3aed', defaultSkillId: null, active: true, sortOrder: s.sectors.length + 1 };
        await r.saveSector(sec);
      }
      for (let i = 1; i <= qty; i++) {
        const label = `Vaga ${name} ${existing + i}`;
        await r.saveEmployee({
          id: uid(), fullName: label, shortName: label, registration: null, sectorId: sec.id, skillIds: [], admissionDate: from,
          status: 'active', restrictions: null, maxPerMonth: null, adminNotes: 'Vaga a contratar: troque o nome quando a pessoa for contratada.',
        });
      }
    }, `${qty} vaga(s) criada(s). Gere a sugestão novamente para incluí-las.`);
    if (ok) onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Vagas a contratar</DialogTitle>
          <DialogDescription>
            As vagas entram no rodízio sem nome, a partir da data em que estarão disponíveis (depois do treinamento).
            Quando a pessoa for contratada, edite a vaga em Colaboradores e coloque o nome: os sábados passam para ela e os documentos se atualizam.
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="grid gap-4 sm:grid-cols-3">
          <Field label="Quantidade"><Input type="number" min={1} max={10} value={qty} onChange={(e) => setQty(Number(e.target.value))} /></Field>
          <Field label="Setor"><Input value={sector} onChange={(e) => setSector(e.target.value)} list="sectors-list" /></Field>
          <Field label="Disponível a partir de"><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
          <datalist id="sectors-list">{s.sectors.map((x) => <option key={x.id} value={x.name} />)}</datalist>
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancelar</Button>
          <Button onClick={create}><UserPlus className="h-4 w-4" />Criar vagas</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const RULES_KEY = 'dzc-semestre-regras';

/** Janela de regras antes de gerar o semestre. */
function RulesDialog({ onClose, onGenerate, start, currentTime }: { onClose: () => void; onGenerate: (r: SemesterRules) => void; start: YM; currentTime?: { startTime: string; endTime: string } }) {
  const { s } = useSnapshot();
  const [r, setR] = useState<SemesterRules>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(RULES_KEY) || 'null');
      return saved ? { ...defaultRules(s), ...saved } : { ...defaultRules(s), ...(currentTime ?? {}) };
    } catch { return defaultRules(s); }
  });
  const set = <K extends keyof SemesterRules>(k: K, v: SemesterRules[K]) => setR((x) => ({ ...x, [k]: v }));
  const targets = semesterTargets(s, start, r.perDay);
  const full = Math.max(0, ...Object.values(targets));
  const ms = semesterMonths(start.year, start.month);
  const sems = `${ms[0].year}-${String(ms[0].month).padStart(2, '0')}-01`;
  const last = ms[5];
  const seme = `${last.year}-${String(last.month).padStart(2, '0')}-31`;
  const unav = s.unavailability.filter((u) => u.endDate >= sems && u.startDate <= seme);
  const nameOf = (id: string) => s.employees.find((e) => e.id === id)?.shortName ?? '';
  const err = r.minPerPerson != null && r.maxPerPerson != null && r.minPerPerson > r.maxPerPerson ? 'O mínimo não pode ser maior que o máximo.' : !r.startTime || !r.endTime || r.endTime <= r.startTime ? 'Confira o horário dos sábados.' : null;
  const num = (v: string) => (v === '' ? null : Math.max(0, Math.min(26, Number(v))));

  function go() {
    if (err) return;
    try { localStorage.setItem(RULES_KEY, JSON.stringify(r)); } catch { /* ok */ }
    onGenerate(r);
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent wide>
        <DialogHeader>
          <DialogTitle>Regras para gerar o semestre</DialogTitle>
          <DialogDescription>{semesterLabel(start.year, start.month)} · a sugestão segue estas regras e você ainda pode ajustar clicando antes de salvar.</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-5">
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Pessoas por sábado">
              <Select value={r.perDay} onChange={(e) => set('perDay', Number(e.target.value))}>
                {Array.from({ length: s.settings.maxPerDay }, (_, i) => i + 1).filter((n) => n >= 2).map((n) => <option key={n} value={n}>{n}</option>)}
              </Select>
            </Field>
            <Field label="Mínimo de sábados por pessoa (semestre)" hint="Vazio = sem mínimo">
              <Input type="number" min={0} max={26} value={r.minPerPerson ?? ''} onChange={(e) => set('minPerPerson', num(e.target.value))} placeholder="sem mínimo" />
            </Field>
            <Field label="Máximo de sábados por pessoa (semestre)" hint="Vazio = sem máximo" error={err ?? undefined}>
              <Input type="number" min={0} max={26} value={r.maxPerPerson ?? ''} onChange={(e) => set('maxPerPerson', num(e.target.value))} placeholder="sem máximo" />
            </Field>
            <Field label="Máximo por pessoa no mês">
              <Select value={r.maxPerMonth} onChange={(e) => set('maxPerMonth', Number(e.target.value))}>
                {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n}x</option>)}
              </Select>
            </Field>
            <Field label="Intervalo desejado entre sábados" hint="Preferência: usado quando possível">
              <Select value={r.minGapWeeks} onChange={(e) => set('minGapWeeks', Number(e.target.value))}>
                <option value={0}>sem preferência</option>
                {[2, 3, 4].map((n) => <option key={n} value={n}>a cada {n} semanas ou mais</option>)}
              </Select>
            </Field>
            <Field label="Horário dos sábados — início">
              <Input type="time" value={r.startTime} onChange={(e) => set('startTime', e.target.value)} />
            </Field>
            <Field label="Horário dos sábados — fim" error={r.endTime <= r.startTime ? 'O fim deve ser depois do início.' : undefined}>
              <Input type="time" value={r.endTime} onChange={(e) => set('endTime', e.target.value)} />
            </Field>
            <div className="flex flex-col justify-center gap-2 pt-4 text-sm">
              <label className="flex items-center gap-2"><input type="checkbox" checked={r.avoidConsecutive} onChange={(e) => set('avoidConsecutive', e.target.checked)} />Não repetir em sábados seguidos</label>
              <label className="flex items-center gap-2"><input type="checkbox" checked={r.considerUnavailability} onChange={(e) => set('considerUnavailability', e.target.checked)} />Considerar férias e afastamentos previstos</label>
            </div>
          </div>
          <div className="rounded-xl bg-muted px-4 py-3 text-sm">
            <b>Sugestão do sistema:</b> com {r.perDay} por sábado, quem fica disponível o semestre todo faz cerca de <b>{full.toFixed(1).replace('.', ',')}</b> sábados.
            Mínimo e máximo são <b>proporcionais</b> para quem entra depois (ex.: admitidos em fevereiro).
          </div>
          {r.considerUnavailability && (
            <div className="text-sm">
              <b>Férias e afastamentos no período ({unav.length}):</b>{' '}
              {unav.length ? unav.map((u) => `${nameOf(u.employeeId)} ${fmtShort(u.startDate)}${u.endDate !== u.startDate ? `–${fmtShort(u.endDate)}` : ''}`).join(' · ') : 'nenhum registrado (cadastre em Colaboradores → Disponibilidade).'}
            </div>
          )}
          <p className="text-xs text-muted-foreground">Sempre valem: pelo menos 1 de Clonagem por sábado, limite do transporte ({s.settings.maxPerDay}), data de admissão, sábados bloqueados e meses encerrados ficam como estão.</p>
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>Cancelar</Button>
          <Button onClick={go} disabled={!!err}><Sparkles className="h-4 w-4" />Gerar sugestão</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Cadastro dos aniversários (fica nas configurações do sistema; só aparece na tela). */
function BirthdayDialog({ onClose }: { onClose: () => void }) {
  const { s, run } = useSnapshot();
  const people = s.employees.filter((e) => e.status === 'active').sort((a, b) => a.fullName.localeCompare(b.fullName));
  const toBr = (mmdd?: string) => (mmdd ? `${mmdd.slice(3)}/${mmdd.slice(0, 2)}` : '');
  const [vals, setVals] = useState<Record<string, string>>(() =>
    Object.fromEntries(people.map((e) => [e.id, toBr(s.settings.print.birthdays?.[e.id])])),
  );
  const [paste, setPaste] = useState('');
  const [msg, setMsg] = useState('');

  function recognize() {
    const found = parseBirthdayList(paste, people);
    setVals((v) => ({ ...v, ...Object.fromEntries(found.map((f) => [f.employeeId, toBr(f.mmdd)])) }));
    setMsg(found.length ? `${found.length} colaborador(es) reconhecido(s): ${found.map((f) => f.name.split(' ')[0]).join(', ')}. Quem não está no sistema foi ignorado.` : 'Nenhum nome da lista corresponde aos colaboradores cadastrados.');
  }

  async function save() {
    const out: Record<string, string> = {};
    for (const [id, v] of Object.entries(vals)) {
      const t = v.trim();
      if (!t) continue;
      const m = t.match(/^(\d{1,2})\/(\d{1,2})$/);
      if (!m || Number(m[2]) < 1 || Number(m[2]) > 12 || Number(m[1]) < 1 || Number(m[1]) > 31) {
        return toast.error(`Data inválida para ${people.find((e) => e.id === id)?.shortName}: use dia/mês, ex.: 08/01.`);
      }
      out[id] = `${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
    }
    const ok = await run((r) => r.saveSettings({ ...s.settings, print: { ...s.settings.print, birthdays: out } }, s.requirements), 'Aniversários salvos. Gere a sugestão de novo para aplicar as folgas.');
    if (ok) onClose();
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent wide>
        <DialogHeader>
          <DialogTitle>Aniversários</DialogTitle>
          <DialogDescription>
            No aniversário a pessoa não vem: se cair no sábado, folga nesse sábado; se cair na sexta, folga no sábado seguinte (para poder viajar).
            Aparecem só na tela — nunca no papel.
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="grid gap-5 md:grid-cols-2">
          <div>
            <Field label="Colar a lista de aniversariantes" hint="Copie do relatório (nome e dia/mês na mesma linha). Só quem está cadastrado é usado.">
              <textarea
                className="h-56 w-full rounded-lg border bg-background p-2 font-mono text-xs"
                value={paste}
                onChange={(e) => setPaste(e.target.value)}
                placeholder={'MARIANA SERRAO DA COSTA   08/01\nEDIANE MACEDO PAZ DE LIMA   20/03'}
              />
            </Field>
            <Button className="mt-2" variant="outline" onClick={recognize} disabled={!paste.trim()}>Reconhecer nomes</Button>
            {msg && <p className="mt-2 text-sm text-emerald-700">{msg}</p>}
          </div>
          <div className="max-h-80 overflow-y-auto rounded-xl border">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-muted text-left text-xs"><tr><th className="px-3 py-1.5">Colaborador</th><th className="w-28 px-3 py-1.5">Dia/mês</th></tr></thead>
              <tbody>
                {people.map((e) => (
                  <tr key={e.id} className="border-t">
                    <td className="px-3 py-1">{e.fullName}</td>
                    <td className="px-3 py-1"><Input aria-label={`Aniversário de ${e.shortName}`} className="h-8" placeholder="dd/mm" value={vals[e.id] ?? ''} onChange={(ev) => setVals((v) => ({ ...v, [e.id]: ev.target.value }))} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>Cancelar</Button>
          <Button onClick={save}><Cake className="h-4 w-4" />Salvar aniversários</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
