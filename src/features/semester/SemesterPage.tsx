import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { CalendarRange, FileDown, Info, Save, Sparkles, UserPlus, X } from 'lucide-react';
import { toast } from 'sonner';
import { useSnapshot } from '@/data/DataProvider';
import { fmtShift, fmtShort, saturdaysOfMonth } from '@/domain/dates';
import { addAssignment, DomainError, removeAssignment, uid } from '@/domain/mutations';
import {
  availableSaturdays, generateSemester, semesterCommits, semesterDays, semesterIssues, semesterLabel, semesterMonths,
  semesterTargets, upcomingSemesters, type YM,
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
  const view = draft ?? s;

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
  const unavailable = (id: string, date: string) => {
    const e = view.employees.find((x) => x.id === id);
    return (e?.admissionDate && date < e.admissionDate) || view.unavailability.some((u) => u.employeeId === id && date >= u.startDate && date <= u.endDate);
  };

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

  function generate() {
    try {
      setDraft(generateSemester(toDraft(s, start), start, perDay));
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
      setDraft(m ? removeAssignment(base, m.key) : addAssignment(base, date, { employeeId: empId, activityId: null, reservedLabel: null, requiredSkillId: null }));
    } catch (e) {
      toast.error(e instanceof DomainError ? e.message : 'Não foi possível alterar.');
    }
  }

  async function save() {
    if (!draft) return;
    const months = semesterMonths(start.year, start.month);
    const ok = await run(async (r) => {
      for (const m of months) {
        const sc = s.schedules.find((x) => x.year === m.year && x.month === m.month);
        if (sc?.useQuotas && sc.status !== 'closed') await r.setQuotas(m.year, m.month, {}, false);
      }
      for (const p of semesterCommits(draft, start)) await r.commitMonth(p);
    }, `Semestre ${semesterLabel(start.year, start.month)} salvo. Escalas, assinaturas e 5x2 já usam esta escala.`);
    if (ok) setDraft(null);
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
            {can.edit && <Button variant="outline" onClick={() => setVacOpen(true)}><UserPlus className="h-4 w-4" />Vagas a contratar</Button>}
            {can.edit && <Button variant={draft ? 'outline' : 'default'} onClick={generate}><Sparkles className="h-4 w-4" />{filled ? 'Gerar nova sugestão' : 'Gerar sugestão'}</Button>}
            {draft && <Button variant="ghost" onClick={() => setDraft(null)}><X className="h-4 w-4" />Descartar</Button>}
            {draft && <Button onClick={save}><Save className="h-4 w-4" />Salvar semestre</Button>}
          </>
        }
      />

      <div className="mb-4 flex flex-wrap items-end gap-4">
        <Field label="Semestre" className="w-56">
          <Select value={startKey} onChange={(e) => { setStartKey(e.target.value); setDraft(null); }}>
            {options.map((o) => <option key={`${o.year}-${o.month}`} value={`${o.year}-${o.month}`}>{semesterLabel(o.year, o.month)}</option>)}
          </Select>
        </Field>
        <Field label="Pessoas por sábado" className="w-40">
          <Select value={perDay} onChange={(e) => setPerDay(Number(e.target.value))}>
            {Array.from({ length: Math.max(1, s.settings.maxPerDay - 1) }, (_, i) => i + 2).filter((n) => n <= s.settings.maxPerDay).map((n) => <option key={n} value={n}>{n}</option>)}
          </Select>
        </Field>
        <div className="grid flex-1 grid-cols-3 gap-3 min-w-[420px]">
          <Kpi label="Sábados no semestre" value={String(sats)} />
          <Kpi label="Sugestão por pessoa" value={`${Math.floor(avg)} a ${Math.ceil(maxT)}`} />
          <Kpi label="Frequência média" value={avg ? `a cada ${(sats / avg).toFixed(1).replace('.', ',')} sem.` : '—'} />
        </div>
      </div>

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
                    {e.fullName}
                    {e.admissionDate && e.admissionDate > `${start.year}-${String(start.month).padStart(2, '0')}-01` && <span className="ml-1 text-[11px] font-normal text-muted-foreground">desde {fmtShort(e.admissionDate)}</span>}
                  </td>
                  {days.map((d) => {
                    const on = d.members.some((m) => m.employeeId === e.id);
                    const na = unavailable(e.id, d.date);
                    return (
                      <td key={d.date} className="border-b border-l p-0.5">
                        <button
                          type="button"
                          disabled={!can.edit || d.locked || (na && !on)}
                          onClick={() => toggle(e.id, d.date)}
                          className={cn(
                            'block h-6 w-full rounded transition-colors',
                            on && na ? 'bg-red-500 ring-2 ring-red-300 hover:bg-red-600' : on ? (vac ? 'bg-violet-500 hover:bg-violet-600' : 'bg-emerald-600 hover:bg-emerald-700') : na ? 'cursor-not-allowed bg-slate-200' : 'hover:bg-emerald-100',
                          )}
                          aria-label={`${e.shortName} ${fmtShort(d.date)}`}
                          title={on && na ? `${e.shortName} está indisponível em ${fmtShort(d.date)} (férias/afastamento) — clique para tirar` : undefined}
                        />
                      </td>
                    );
                  })}
                  <td className={cn('border-b border-l px-2 text-center text-sm font-bold', off && 'bg-amber-100 text-amber-800')} title={`Sugestão: ${t.toFixed(1).replace('.', ',')} (de ${availableSaturdays(view, start, e.id)} sábados disponíveis)`}>{n}</td>
                </tr>
              );
            })}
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
        Verde = vem no sábado · Roxo = vaga a contratar · Cinza = indisponível (treinamento, férias, ainda não admitido) · Vermelho = escalado durante férias (corrigir) · Cor do dia = período (azul manhã, laranja tarde, roxo noite) · Contorno vermelho = data extra.
        {can.edit && ' Clique numa célula para incluir ou tirar alguém; o total fica laranja quando foge da sugestão.'}
      </p>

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
            </div>
          );
        })}
      </div>

      <VacancyDialog open={vacOpen} onOpenChange={setVacOpen} start={start} />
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
