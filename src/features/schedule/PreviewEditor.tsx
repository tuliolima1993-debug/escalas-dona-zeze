/**
 * Prévia editável da geração automática: trocar, remover, adicionar e arrastar pessoas
 * ANTES de salvar. Tudo é revalidado a cada ajuste com as mesmas regras do sistema.
 */
import { useMemo, useState, type DragEvent } from 'react';
import { AlertTriangle, CheckCircle2, Clock, GripVertical, Plus, X, XCircle } from 'lucide-react';
import { toast } from 'sonner';
import { fmtDayMonth, fmtShift, weeksBetween } from '@/domain/dates';
import { checkAvailability, hasSkill } from '@/domain/eligibility';
import { defaultActivity, type ProposedDay, type ProposedMember } from '@/domain/scheduler';
import { countActivities, dayIdeal, dayRequirements, hasErrors, validateMonth, type Issue, type ValidationContext } from '@/domain/validate';
import type { Snapshot } from '@/domain/types';
import { Badge, Dot, Tip } from '@/components/ui/misc';
import { cn, tint } from '@/lib/utils';
import { IssueList } from './IssueList';
import { ActivityCounts, weekdayLabel } from './DayCard';

const MIME = 'application/x-dzc-preview';

export function usePreviewValidation(draft: ProposedDay[], ctx: ValidationContext) {
  return useMemo(() => {
    const issues = validateMonth(draft, ctx);
    const counts = new Map<string, number>();
    for (const d of draft) if (d.countsInQuota !== false) for (const m of d.members) if (m.employeeId) counts.set(m.employeeId, (counts.get(m.employeeId) ?? 0) + 1);
    let consecutive = 0;
    for (const id of counts.keys()) {
      const ds = draft.filter((d) => d.kind !== 'extra' && d.members.some((m) => m.employeeId === id)).map((d) => d.date).sort();
      for (let i = 1; i < ds.length; i++) if (weeksBetween(ds[i - 1], ds[i]) === 1) consecutive++;
    }
    const slots = draft.filter((d) => d.regenerated).reduce((n, d) => n + dayIdeal(d, ctx.settings), 0);
    const filled = draft.filter((d) => d.regenerated).reduce((n, d) => n + d.members.filter((m) => m.employeeId).length, 0);
    return { issues, counts, consecutive, slots, filled, valid: !hasErrors(issues) };
  }, [draft, ctx]);
}

function pickActivity(s: Snapshot, day: ProposedDay, employeeId: string, globalReqs: ValidationContext['requirements']) {
  const e = s.employees.find((x) => x.id === employeeId);
  if (!e) return null;
  const c = countActivities(day);
  for (const r of dayRequirements(day, globalReqs).filter((x) => x.minCount > 0).sort((a, b) => Number(b.mandatory) - Number(a.mandatory))) {
    if ((c[r.skillId]?.confirmed ?? 0) < r.minCount && hasSkill(e, r.skillId)) return r.skillId;
  }
  return defaultActivity(e, s.sectors, s.skills);
}

export function PreviewEditor({ s, draft, setDraft, ctx, reasons, capOf }: {
  s: Snapshot;
  draft: ProposedDay[];
  setDraft: (d: ProposedDay[]) => void;
  ctx: ValidationContext;
  reasons: Record<string, string | undefined>;
  capOf: (employeeId: string) => number;
}) {
  const v = usePreviewValidation(draft, ctx);
  const emp = useMemo(() => new Map(s.employees.map((e) => [e.id, e])), [s.employees]);
  const skill = useMemo(() => new Map(s.skills.map((k) => [k.id, k])), [s.skills]);
  const [adding, setAdding] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);

  const update = (fn: (days: ProposedDay[]) => ProposedDay[] | string) => {
    const copy = structuredClone(draft);
    const res = fn(copy);
    if (typeof res === 'string') toast.error(res);
    else setDraft(res);
  };
  const name = (id: string | null) => (id && emp.get(id)?.shortName) || '—';
  const fixed = (m: ProposedMember) => m.fixed;

  const remove = (date: string, key: string) => update((ds) => {
    const d = ds.find((x) => x.date === date)!;
    d.members = d.members.filter((m) => m.key !== key);
    return ds;
  });
  const setActivity = (date: string, key: string, activityId: string) => update((ds) => {
    const m = ds.find((x) => x.date === date)!.members.find((x) => x.key === key)!;
    m.activityId = activityId;
    m.kind = 'fill';
    return ds;
  });
  const add = (date: string, employeeId: string) => update((ds) => {
    const d = ds.find((x) => x.date === date)!;
    if (d.members.length >= ctx.settings.maxPerDay) return `Limite de transporte (${ctx.settings.maxPerDay}) atingido.`;
    if (d.members.some((m) => m.employeeId === employeeId)) return `${name(employeeId)} já está neste dia.`;
    d.members.push({ key: `${date}-${employeeId}-${Date.now()}`, employeeId, activityId: pickActivity(s, d, employeeId, ctx.requirements), reservedLabel: null, requiredSkillId: null, fixed: false, kind: 'fill', reason: 'Adicionado(a) manualmente na prévia' });
    return ds;
  });

  const onDrop = (e: DragEvent, toDate: string, targetKey: string | null) => {
    e.preventDefault();
    e.stopPropagation();
    setOver(null);
    const raw = e.dataTransfer.getData(MIME);
    if (!raw) return;
    const { date: fromDate, key } = JSON.parse(raw) as { date: string; key: string };
    if (fromDate === toDate) return;
    update((ds) => {
      const from = ds.find((x) => x.date === fromDate)!;
      const to = ds.find((x) => x.date === toDate)!;
      const a = from.members.find((m) => m.key === key)!;
      if (!to.regenerated || !from.regenerated) return 'Datas bloqueadas/preservadas não podem ser alteradas na prévia.';
      if (targetKey) {
        const b = to.members.find((m) => m.key === targetKey)!;
        if (a.employeeId && to.members.some((m) => m.employeeId === a.employeeId && m.key !== b.key)) return `${name(a.employeeId)} já está em ${fmtDayMonth(toDate)}.`;
        if (b.employeeId && from.members.some((m) => m.employeeId === b.employeeId && m.key !== a.key)) return `${name(b.employeeId)} já está em ${fmtDayMonth(fromDate)}.`;
        const ea = emp.get(a.employeeId ?? ''), eb = emp.get(b.employeeId ?? '');
        const actA = eb && a.activityId && hasSkill(eb, a.activityId) ? a.activityId : b.activityId;
        const actB = ea && b.activityId && hasSkill(ea, b.activityId) ? b.activityId : a.activityId;
        [a.employeeId, b.employeeId] = [b.employeeId, a.employeeId];
        a.activityId = actA; b.activityId = actB;
        a.reason = b.reason = 'Trocado manualmente na prévia';
        return ds;
      }
      if (to.members.length >= ctx.settings.maxPerDay) return `Limite de transporte (${ctx.settings.maxPerDay}) atingido em ${fmtDayMonth(toDate)}.`;
      if (a.employeeId && to.members.some((m) => m.employeeId === a.employeeId)) return `${name(a.employeeId)} já está em ${fmtDayMonth(toDate)}.`;
      from.members = from.members.filter((m) => m.key !== key);
      to.members.push({ ...a, reason: 'Movido manualmente na prévia' });
      return ds;
    });
  };

  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Summary label="Situação" value={v.valid ? 'Válida' : 'Com conflitos'} tone={v.valid ? 'ok' : 'bad'} icon={v.valid ? <CheckCircle2 /> : <XCircle />} />
        <Summary label="Vagas preenchidas" value={`${v.filled} de ${v.slots}`} tone={v.filled < v.slots ? 'warn' : 'ok'} />
        <Summary label="Sábados consecutivos" value={String(v.consecutive)} tone={v.consecutive ? 'warn' : 'ok'} />
        <Summary label="Acima do limite" value={String([...v.counts].filter(([id, n]) => n > capOf(id)).length)} tone={[...v.counts].some(([id, n]) => n > capOf(id)) ? 'warn' : 'ok'} />
      </div>
      <p className="rounded-xl bg-emerald-50 px-4 py-2.5 text-sm font-medium text-emerald-900">
        Ajuste à vontade antes de salvar: arraste um nome sobre outro para <b>trocar</b>, ou para outro cartão para <b>mover</b>; use <b>✕</b> para tirar e <b>+ Adicionar</b> para incluir. Tudo é revalidado na hora.
      </p>
      {v.issues.length > 0 && <IssueList issues={v.issues} />}

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {draft.map((d) => {
          const dayIssues = v.issues.filter((i: Issue) => i.date === d.date);
          const err = dayIssues.some((i) => i.severity === 'error');
          const editable = d.regenerated;
          const ideal = dayIdeal(d, ctx.settings);
          const empties = Math.max(0, ideal - d.members.length);
          const candidates = s.employees
            .filter((e) => e.status === 'active' && !d.members.some((m) => m.employeeId === e.id) && checkAvailability(e, d.date, s.unavailability).ok)
            .sort((a, b) => (v.counts.get(a.id) ?? 0) - (v.counts.get(b.id) ?? 0) || a.shortName.localeCompare(b.shortName));
          return (
            <div key={d.date}
              onDragOver={editable ? (e) => { if (e.dataTransfer.types.includes(MIME)) { e.preventDefault(); setOver(d.date); } } : undefined}
              onDragLeave={() => setOver(null)}
              onDrop={editable ? (e) => onDrop(e, d.date, null) : undefined}
              className={cn('flex flex-col overflow-hidden rounded-2xl border bg-white', err ? 'border-red-300 ring-1 ring-red-200' : 'border-border', over === d.date && 'ring-2 ring-emerald-400')}>
              <div className="flex items-start justify-between border-b-2 border-forest-600 bg-gradient-to-br from-forest-50 to-white px-4 py-3">
                <div>
                  <p className={cn('text-[11px] font-extrabold uppercase tracking-[0.14em]', d.kind === 'extra' ? 'text-amber-700' : 'text-forest-600')}>{weekdayLabel(d.date)}{d.kind === 'extra' && ' · extra'}</p>
                  <p className="text-lg font-extrabold uppercase text-forest-950">{fmtDayMonth(d.date)}</p>
                  <p className="flex items-center gap-1 text-xs font-semibold text-petrol-600"><Clock className="h-3 w-3" />{fmtShift(d.startTime, d.endTime)}</p>
                </div>
                {!editable && <Badge>{d.locked ? 'Bloqueado' : 'Preservado'}</Badge>}
                {editable && dayIssues.length > 0 && (
                  <Tip content={dayIssues.map((i) => i.message).join('\n')}>
                    <span className={cn('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold', err ? 'bg-red-100 text-red-700' : 'bg-amber-100 text-amber-800')}><AlertTriangle className="h-3 w-3" />{dayIssues.length}</span>
                  </Tip>
                )}
              </div>
              <ul className="flex-1 divide-y divide-slate-100 px-2 py-1">
                {d.members.map((m) => {
                  const e = emp.get(m.employeeId ?? '');
                  const color = skill.get(m.activityId ?? m.requiredSkillId ?? '')?.color ?? '#94a3b8';
                  const n = m.employeeId ? v.counts.get(m.employeeId) ?? 0 : 0;
                  const over = m.employeeId ? n > capOf(m.employeeId) : false;
                  const canEdit = editable && !fixed(m);
                  return (
                    <li key={m.key}
                      draggable={canEdit && !!m.employeeId}
                      onDragStart={(ev) => ev.dataTransfer.setData(MIME, JSON.stringify({ date: d.date, key: m.key }))}
                      onDragOver={canEdit ? (ev) => { if (ev.dataTransfer.types.includes(MIME)) { ev.preventDefault(); ev.stopPropagation(); } } : undefined}
                      onDrop={canEdit ? (ev) => onDrop(ev, d.date, m.key) : undefined}
                      className={cn('group flex items-center gap-2 rounded-lg px-2 py-2', canEdit && 'cursor-grab hover:bg-slate-50')}>
                      {canEdit && <GripVertical className="h-4 w-4 shrink-0 text-slate-300" />}
                      <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: color }} />
                      <Tip content={reasons[m.key] ?? m.reason ?? e?.fullName ?? ''}>
                        <span className={cn('min-w-0 flex-1 truncate text-sm font-bold', !m.employeeId && 'italic text-slate-500')}>{m.employeeId ? e?.shortName : m.reservedLabel}</span>
                      </Tip>
                      {m.employeeId && <span className={cn('rounded-full px-1.5 text-[11px] font-bold', over ? 'bg-amber-100 text-amber-800' : 'bg-slate-100 text-slate-600')} title="Datas no mês">{n}×</span>}
                      {canEdit && e ? (
                        <select value={m.activityId ?? ''} onChange={(ev) => setActivity(d.date, m.key, ev.target.value)}
                          className="h-7 max-w-[118px] rounded-md border-0 px-1.5 text-[11px] font-bold uppercase" style={{ color, backgroundColor: tint(color, 0.88) }}>
                          {e.skillIds.map((id) => <option key={id} value={id}>{skill.get(id)?.name}</option>)}
                        </select>
                      ) : (
                        <span className="rounded-md px-1.5 py-0.5 text-[11px] font-bold uppercase" style={{ color, backgroundColor: tint(color, 0.88) }}>{skill.get(m.activityId ?? '')?.name ?? '—'}</span>
                      )}
                      {canEdit && (
                        <button aria-label="Tirar da escala" className="rounded-md p-1 text-slate-400 hover:bg-red-50 hover:text-red-600" onClick={() => remove(d.date, m.key)}><X className="h-4 w-4" /></button>
                      )}
                    </li>
                  );
                })}
                {editable && d.members.length < ctx.settings.maxPerDay && (
                  <li className="px-2 py-2">
                    {adding === d.date ? (
                      <select autoFocus className="h-8 w-full rounded-md border border-emerald-300 bg-white px-2 text-sm" defaultValue=""
                        onBlur={() => setAdding(null)}
                        onChange={(ev) => { if (ev.target.value) add(d.date, ev.target.value); setAdding(null); }}>
                        <option value="" disabled>Escolha quem entra…</option>
                        {candidates.map((e) => {
                          const n = v.counts.get(e.id) ?? 0;
                          return <option key={e.id} value={e.id}>{e.shortName} — {n} no mês{n >= capOf(e.id) ? ' (no limite)' : ''}</option>;
                        })}
                      </select>
                    ) : (
                      <button onClick={() => setAdding(d.date)} className={cn('w-full rounded-md border border-dashed py-1.5 text-left text-sm font-medium transition hover:bg-emerald-50 hover:text-emerald-700', empties ? 'border-emerald-300 text-emerald-700' : 'border-slate-200 text-slate-400')}>
                        <Plus className="ml-2 mr-1 inline h-3.5 w-3.5" />{empties ? `Adicionar (${empties} vaga${empties > 1 ? 's' : ''})` : 'Adicionar'}
                      </button>
                    )}
                  </li>
                )}
              </ul>
              <div className="border-t border-slate-100 bg-slate-50/60 px-4 py-2.5"><ActivityCounts day={d} /></div>
            </div>
          );
        })}
      </div>

      <div className="rounded-2xl border border-border bg-white p-4">
        <p className="mb-3 text-sm font-bold">Distribuição no mês (atualiza com os ajustes)</p>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {s.employees.filter((e) => e.status === 'active' || v.counts.has(e.id)).map((e) => ({ e, n: v.counts.get(e.id) ?? 0 }))
            .sort((a, b) => b.n - a.n || a.e.shortName.localeCompare(b.e.shortName))
            .map(({ e, n }) => (
              <div key={e.id} className="flex items-center gap-3 rounded-lg bg-slate-50 px-3 py-2 text-sm">
                <span className="flex-1 truncate font-semibold">{e.shortName}</span>
                <span className="flex gap-0.5">{e.skillIds.map((id) => <Dot key={id} color={skill.get(id)?.color ?? '#94a3b8'} className="h-2 w-2" />)}</span>
                <Badge color={n > capOf(e.id) ? '#b45309' : n === 0 ? '#64748b' : '#047857'}>{n} de {capOf(e.id)}</Badge>
              </div>
            ))}
        </div>
      </div>
    </div>
  );
}

function Summary({ label, value, tone, icon }: { label: string; value: string; tone: 'ok' | 'warn' | 'bad' | 'neutral'; icon?: React.ReactNode }) {
  const tones = { ok: 'text-emerald-700', warn: 'text-amber-700', bad: 'text-red-600', neutral: 'text-slate-800' };
  return (
    <div className="rounded-xl border border-border bg-white px-4 py-3">
      <p className="text-xs font-semibold text-muted-foreground">{label}</p>
      <p className={cn('mt-0.5 flex items-center gap-1.5 text-lg font-extrabold [&_svg]:h-5 [&_svg]:w-5', tones[tone])}>{icon}{value}</p>
    </div>
  );
}
