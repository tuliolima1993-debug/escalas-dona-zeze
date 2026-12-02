import { useMemo, useState } from 'react';
import { AlertTriangle, ArrowLeft, Info, Sparkles } from 'lucide-react';
import { useSnapshot } from '@/data/DataProvider';
import { fmtShort, monthLabel } from '@/domain/dates';
import { checkAvailability } from '@/domain/eligibility';
import { quotasFor } from '@/domain/stats';
import { buildGenerateInput, resultToCommit, suggestQuotas } from '@/domain/generate-input';
import { generateSchedule, WEIGHTS, type GenerateOptions, type GenerateResult } from '@/domain/scheduler';
import type { BalancePriority, Requirement } from '@/domain/types';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Checkbox, Field, Input, Select, Switch } from '@/components/ui/form';
import { Dot } from '@/components/ui/misc';
import { cn } from '@/lib/utils';
import { PreviewEditor } from './PreviewEditor';
import { capFor } from '@/domain/eligibility';
import { lastWorkedBefore } from '@/domain/stats';
import { monthStart } from '@/domain/dates';
import type { ProposedDay } from '@/domain/scheduler';
import type { ValidationContext } from '@/domain/validate';
import { todayISO, useLookups, useMonthView } from './lookups';

export function GenerateDialog({ open, onOpenChange, year, month, onlyRemaining }: {
  open: boolean; onOpenChange: (o: boolean) => void; year: number; month: number; onlyRemaining?: boolean;
}) {
  const { s, run } = useSnapshot();
  const L = useLookups();
  const { days: currentDays, schedule } = useMonthView(year, month);
  const st = s.settings;
  const today = todayISO();

  const [ideal, setIdeal] = useState(st.idealPerDay);
  const [max, setMax] = useState(st.maxPerDay);
  const [start, setStart] = useState(st.startTime);
  const [end, setEnd] = useState(st.endTime);
  const [maxPerMonth, setMaxPerMonth] = useState(st.maxPerMonth);
  const [avoidConsecutive, setAvoidConsecutive] = useState(st.avoidConsecutive);
  const [priority, setPriority] = useState<BalancePriority>(st.balancePriority);
  const [reqs, setReqs] = useState<Requirement[]>(() =>
    L.skillsSorted.map((k) => s.requirements.find((r) => r.skillId === k.id) ?? { skillId: k.id, minCount: 0, mandatory: false }),
  );
  const active = s.employees.filter((e) => e.status === 'active');
  const [available, setAvailable] = useState<string[]>(active.map((e) => e.id));
  const [scope, setScope] = useState<'all' | 'remaining'>(onlyRemaining ? 'remaining' : 'all');
  const [result, setResult] = useState<GenerateResult | null>(null);
  const [draft, setDraft] = useState<ProposedDay[]>([]);
  // Limite individual só para esta geração (ex.: fulano vem só 1 vez no mês)
  const [caps, setCaps] = useState<Record<string, number>>({});
  const sCaps = useMemo(() => ({ ...s, employees: s.employees.map((e) => (caps[e.id] ? { ...e, maxPerMonth: caps[e.id] } : e)) }), [s, caps]);
  const [confirmReplace, setConfirmReplace] = useState(false);
  const [saving, setSaving] = useState(false);

  const regenDates = useMemo(() => {
    const open = currentDays.filter((d) => !d.locked);
    return (scope === 'remaining' ? open.filter((d) => d.date >= today) : open).map((d) => d.date);
  }, [currentDays, scope, today]);
  const lockedCount = currentDays.filter((d) => d.locked).length;
  const hasExisting = currentDays.some((d) => d.workDay && d.members.length > 0 && regenDates.includes(d.date));

  const invalid = ideal < 1 || max < 1 || ideal > max || end <= start || regenDates.length === 0;

  const generate = () => {
    const overrides: Partial<GenerateOptions> = {
      idealPerDay: ideal, maxPerDay: max, startTime: start, endTime: end, maxPerMonth, avoidConsecutive,
      balancePriority: priority, requirements: reqs.filter((r) => r.minCount > 0), availableEmployeeIds: available,
      regenerateDates: regenDates,
    };
    const r = generateSchedule(buildGenerateInput(sCaps, year, month, overrides));
    setResult(r);
    setDraft(structuredClone(r.days));
    setConfirmReplace(false);
  };

  const save = async () => {
    if (!result) return;
    if (schedule?.status === 'published' && !confirmReplace) {
      setConfirmReplace(true);
      return;
    }
    setSaving(true);
    // Com banco de cotas: o que foi decidido na prévia vale — cotas sobem para caber os ajustes manuais
    const raise: Record<string, number> = {};
    if (quotas) {
      const counts: Record<string, number> = {};
      for (const d of draft) if (d.countsInQuota !== false) for (const m of d.members) if (m.employeeId) counts[m.employeeId] = (counts[m.employeeId] ?? 0) + 1;
      for (const [id, n] of Object.entries(counts)) if (n > (quotas[id] ?? 0)) raise[id] = n;
    }
    const ok = await run(async (r) => {
      if (Object.keys(raise).length) await r.setQuotas(year, month, raise, true);
      await r.commitMonth(resultToCommit({ ...result, days: draft }, year, month));
    }, Object.keys(raise).length ? 'Escala salva. Cotas ajustadas conforme a prévia.' : 'Escala salva com sucesso.');
    setSaving(false);
    if (ok) onOpenChange(false);
  };

  const reasons = useMemo(() => {
    const m: Record<string, string | undefined> = {};
    result?.days.forEach((d) => d.members.forEach((x) => (m[x.key] = x.reason)));
    return m;
  }, [result]);

  const quotas = useMemo(() => quotasFor(s, year, month), [s, year, month]);
  const previewCtx = useMemo<ValidationContext>(() => ({
    employees: sCaps.employees, skills: s.skills, unavailability: s.unavailability,
    requirements: reqs.filter((r) => r.minCount > 0),
    settings: { maxPerDay: max, idealPerDay: ideal, maxPerMonth, avoidConsecutive, startTime: start, endTime: end },
    lastWorkedBefore: lastWorkedBefore(s, monthStart(year, month)),
    quotas,
  }), [s, sCaps, reqs, max, ideal, maxPerMonth, avoidConsecutive, start, end, year, month, quotas]);
  const noQuota = quotas ? s.employees.filter((e) => e.status === 'active' && available.includes(e.id) && !(quotas[e.id] > 0)) : [];
  const recalcQuotas = async () => {
    const { quotas: sug } = suggestQuotas(s, year, month);
    const used: Record<string, number> = {};
    for (const d of currentDays) if (d.countsInQuota !== false) for (const m of d.members) if (m.employeeId) used[m.employeeId] = (used[m.employeeId] ?? 0) + 1;
    for (const [id, n] of Object.entries(used)) sug[id] = Math.max(sug[id] ?? 0, n);
    await run((r) => r.setQuotas(year, month, sug, true), 'Cotas recalculadas incluindo as novas pessoas.');
  };
  const capOf = (id: string) => {
    if (quotas) return quotas[id] ?? 0;
    const e = sCaps.employees.find((x) => x.id === id);
    return e ? capFor(e, maxPerMonth) : maxPerMonth;
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent wide className="max-w-6xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Sparkles className="h-5 w-5 text-emerald-600" />{result ? 'Prévia da escala' : 'Gerar escala'} — {monthLabel(year, month)}</DialogTitle>
          <DialogDescription>
            {result ? 'Confira a sugestão. Nada foi salvo ainda: ajuste os parâmetros ou confirme.' : 'Defina os parâmetros. O motor distribui as vagas de forma equilibrada, determinística e explicável.'}
          </DialogDescription>
        </DialogHeader>

        {!result ? (
          <DialogBody className="grid gap-6 lg:grid-cols-[1.1fr_1fr]">
            <div className="space-y-5">
              <section className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                <Field label="Equipe ideal"><Input type="number" min={1} max={30} value={ideal} onChange={(e) => setIdeal(+e.target.value)} /></Field>
                <Field label="Máximo (transporte)" error={ideal > max ? 'Menor que o ideal' : undefined}><Input type="number" min={1} max={30} value={max} onChange={(e) => setMax(+e.target.value)} /></Field>
                <Field label="Início"><Input type="time" value={start} onChange={(e) => setStart(e.target.value)} /></Field>
                <Field label="Encerramento" error={end <= start ? 'Inválido' : undefined}><Input type="time" value={end} onChange={(e) => setEnd(e.target.value)} /></Field>
              </section>

              <section>
                <p className="mb-2 text-[13px] font-semibold text-slate-700">Necessidades por atividade (por sábado)</p>
                <div className="divide-y divide-slate-100 rounded-xl border border-border">
                  {reqs.map((r, i) => (
                    <div key={r.skillId} className="flex items-center gap-3 px-3 py-2">
                      <Dot color={L.skillColor(r.skillId)} />
                      <span className="flex-1 text-sm font-semibold">{L.skillName(r.skillId)}</span>
                      <span className="text-xs text-muted-foreground">mínimo</span>
                      <Input type="number" min={0} max={max} className="h-8 w-16" value={r.minCount}
                        onChange={(e) => setReqs(reqs.map((x, j) => (j === i ? { ...x, minCount: Math.max(0, +e.target.value) } : x)))} />
                      <label className="flex items-center gap-2 text-xs font-semibold text-slate-600">
                        <Switch checked={r.mandatory} onCheckedChange={(v) => setReqs(reqs.map((x, j) => (j === i ? { ...x, mandatory: v } : x)))} />
                        {r.mandatory ? 'Obrigatória' : 'Preferência'}
                      </label>
                    </div>
                  ))}
                </div>
              </section>

              {quotas && (
                <p className="rounded-xl bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-900">
                  Banco de participações ativo: o preenchimento respeita exatamente a cota de cada pessoa (o limite mensal abaixo é ignorado). Datas extras usam a própria equipe e atividades.
                </p>
              )}
              {quotas && noQuota.length > 0 && (
                <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
                  <p className="font-bold">Sem cota no banco de participações: {noQuota.map((e) => e.shortName).join(', ')}</p>
                  <p className="mt-0.5 text-xs">Por isso não entram no preenchimento automático. Recalcule as cotas para incluí-las de forma equilibrada — ou adicione manualmente na prévia.</p>
                  <Button size="sm" className="mt-2" onClick={recalcQuotas}>Recalcular cotas incluindo quem está sem cota</Button>
                </div>
              )}
              <section className="grid gap-4 sm:grid-cols-3">
                <Field label="Máx. de sábados por pessoa no mês"><Input type="number" min={1} max={5} value={maxPerMonth} onChange={(e) => setMaxPerMonth(+e.target.value)} /></Field>
                <Field label="Prioridade de equilíbrio">
                  <Select value={priority} onChange={(e) => setPriority(e.target.value as BalancePriority)}>
                    <option value="high">Alta (diferença máx. de 1)</option>
                    <option value="medium">Média</option>
                    <option value="low">Baixa (prioriza intervalos)</option>
                  </Select>
                </Field>
                <Field label="Sábados consecutivos">
                  <label className="flex h-10 items-center gap-2 text-sm"><Switch checked={avoidConsecutive} onCheckedChange={setAvoidConsecutive} />Evitar</label>
                </Field>
              </section>

              <section>
                <p className="mb-2 text-[13px] font-semibold text-slate-700">Sábados a gerar</p>
                <div className="flex flex-wrap gap-2">
                  {(['all', 'remaining'] as const).map((k) => (
                    <button key={k} onClick={() => setScope(k)} className={cn('rounded-xl border px-3 py-2 text-left text-sm transition', scope === k ? 'border-emerald-500 bg-emerald-50 ring-1 ring-emerald-500' : 'border-border hover:bg-slate-50')}>
                      <p className="font-bold">{k === 'all' ? 'Todos os não bloqueados' : 'Somente os restantes'}</p>
                      <p className="text-xs text-muted-foreground">{k === 'all' ? 'Gera o mês inteiro' : `A partir de ${fmtShort(today)}`}</p>
                    </button>
                  ))}
                </div>
                <p className="mt-2 text-xs text-muted-foreground">
                  Serão gerados: {regenDates.length ? regenDates.map(fmtShort).join(', ') : 'nenhum sábado'}
                  {lockedCount > 0 && <> · {lockedCount} bloqueado(s) preservado(s)</>}
                </p>
              </section>
            </div>

            <section>
              <div className="mb-2 flex items-center justify-between">
                <p className="text-[13px] font-semibold text-slate-700">Pessoas disponíveis ({available.length})</p>
                <div className="flex gap-1">
                  <Button size="sm" variant="ghost" onClick={() => setAvailable(active.map((e) => e.id))}>Todas</Button>
                  <Button size="sm" variant="ghost" onClick={() => setAvailable([])}>Nenhuma</Button>
                </div>
              </div>
              <div className="max-h-[420px] space-y-1 overflow-y-auto rounded-xl border border-border p-1.5 scrollbar-thin">
                {s.employees.filter((e) => e.status !== 'inactive').map((e) => {
                  const blocked = currentDays.filter((d) => !checkAvailability(e, d.date, s.unavailability).ok);
                  const isActive = e.status === 'active';
                  return (
                    <label key={e.id} className={cn('flex cursor-pointer items-center gap-3 rounded-lg px-2.5 py-2 hover:bg-slate-50', !isActive && 'cursor-not-allowed opacity-50')}>
                      <Checkbox disabled={!isActive} checked={available.includes(e.id)} onCheckedChange={(v) => setAvailable(v ? [...available, e.id] : available.filter((x) => x !== e.id))} />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold">{e.shortName}</p>
                        <p className="text-xs text-muted-foreground">
                          {L.sector.get(e.sectorId ?? '')?.name}
                          {!isActive && ` · ${checkAvailability(e, today, []).reason}`}
                          {isActive && blocked.length > 0 && ` · indisponível em ${blocked.map((d) => fmtShort(d.date)).join(', ')}`}
                          {isActive && e.admissionDate && e.admissionDate > currentDays[0]?.date && ` · admissão em ${fmtShort(e.admissionDate)}`}
                          {isActive && quotas && !(quotas[e.id] > 0) && <span className="font-semibold text-amber-700"> · sem cota</span>}
                        </p>
                      </div>
                      <div className="flex gap-1">{e.skillIds.map((id) => <Dot key={id} color={L.skillColor(id)} />)}</div>
                      {isActive && (
                        <select
                          aria-label={`Máximo de vezes no mês para ${e.shortName}`}
                          title={quotas ? 'Cota no mês (banco de participações)' : 'Máximo de vezes no mês'}
                          className="h-8 rounded-md border border-border bg-white px-1.5 text-xs font-semibold"
                          value={quotas ? String(quotas[e.id] ?? 0) : String(caps[e.id] ?? '')}
                          onChange={async (ev) => {
                            const n = Number(ev.target.value);
                            if (quotas) await run((r) => r.setQuotas(year, month, { [e.id]: n }, true));
                            else setCaps((c) => { const x = { ...c }; if (ev.target.value) x[e.id] = n; else delete x[e.id]; return x; });
                          }}
                        >
                          {!quotas && <option value="">Até {e.maxPerMonth ?? maxPerMonth}×</option>}
                          {(quotas ? [0, 1, 2, 3, 4, 5] : [1, 2, 3, 4, 5]).map((n) => <option key={n} value={n}>{quotas ? `${n}×` : `Até ${n}×`}</option>)}
                        </select>
                      )}
                    </label>
                  );
                })}
              </div>
              <div className="mt-3 rounded-xl bg-slate-50 p-3 text-xs leading-relaxed text-slate-600">
                <p className="mb-1 flex items-center gap-1.5 font-bold text-slate-700"><Info className="h-3.5 w-3.5" />Como a pontuação funciona</p>
                Cada candidato recebe pontos (menor = melhor): {WEIGHTS[priority].month} × sábados já no mês + {WEIGHTS[priority].history} × histórico acima da média
                + {WEIGHTS[priority].consecutive} se for sábado consecutivo + {WEIGHTS[priority].gap} por semana abaixo do intervalo preferido + {WEIGHTS[priority].pair} por dupla repetida.
                Atividades obrigatórias são cobertas primeiro, com busca completa de alternativas.
              </div>
            </section>
          </DialogBody>
        ) : (
          <DialogBody className="bg-slate-50/60">
            <PreviewEditor s={s} draft={draft} setDraft={setDraft} ctx={previewCtx} reasons={reasons} capOf={capOf} />
          </DialogBody>
        )}

        <DialogFooter>
          {confirmReplace && (
            <p className="mr-auto flex items-center gap-2 rounded-lg bg-amber-100 px-3 py-2 text-sm font-semibold text-amber-900">
              <AlertTriangle className="h-4 w-4" />Esta escala já foi publicada. Confirme para substituir os sábados não bloqueados.
            </p>
          )}
          {!result ? (
            <>
              <Button variant="outline" onClick={() => onOpenChange(false)}>Cancelar</Button>
              <Button disabled={invalid} onClick={generate}><Sparkles />Gerar prévia</Button>
            </>
          ) : (
            <>
              <Button variant="outline" onClick={() => setResult(null)}><ArrowLeft />Ajustar parâmetros</Button>
              <Button variant="outline" onClick={generate}>Gerar novamente</Button>
              <Button disabled={saving} variant={confirmReplace ? 'destructive' : 'default'} onClick={save}>
                {saving ? 'Salvando…' : confirmReplace ? 'Substituir escala publicada' : hasExisting ? 'Confirmar e substituir' : 'Confirmar e salvar'}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
