"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { Challenge, ChallengeCycle, DailyCheckin, DisplayName } from "@/lib/types";
import { challengeAppliesTo, proteinTarget, USER_IDS } from "@/lib/types";
import {
  cycleDates,
  cycleDayNumber,
  formatDayLabel,
} from "@/lib/dates";
import { dayProgress, getCheckin, statusOf } from "@/lib/stats";
import { challengeNeedsProof, isDayEditable } from "@/lib/insights";
import type { CycleData } from "@/hooks/use-cycle-data";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/status-badge";
import { SuccessBurst, useSuccessBurst } from "@/components/success-burst";
import { RefreshButton } from "@/components/refresh-button";
import { cn } from "@/lib/utils";

export function HistoryView({
  data,
  displayName,
  userId,
  onOpenToday,
}: {
  data: CycleData;
  displayName: DisplayName;
  userId: string;
  onOpenToday: () => void;
}) {
  const { cycle, cycles, readCycle, refresh } = data;
  const [selectedId, setSelectedId] = useState("");
  const selectedCycle = cycles.find((c) => c.id === selectedId) ?? cycle ?? cycles[0];
  const archiveId = selectedCycle?.status === "archived" ? selectedCycle.id : undefined;
  const [archive, setArchive] = useState<
    { id: string; entries: Awaited<ReturnType<typeof readCycle>> } | { id: string; error: string } | null
  >(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!archiveId) return;
    let cancelled = false;
    readCycle(archiveId).then(
      (entries) => { if (!cancelled) setArchive({ id: archiveId, entries }); },
      () => { if (!cancelled) setArchive({ id: archiveId, error: "Could not load this cycle." }); },
    );
    return () => { cancelled = true; };
  }, [archiveId, readCycle, attempt]);

  const refreshHistory = useCallback(async () => {
    if (archiveId) {
      setArchive(null);
      setAttempt((n) => n + 1);
    }
    await refresh();
  }, [archiveId, refresh]);

  if (!selectedCycle) {
    return (
      <div className="rounded-2xl border border-dashed border-[var(--line)] px-5 py-10 text-center">
        <h2 className="font-[family-name:var(--font-display)] text-2xl text-[var(--ink)]">No history</h2>
        <p className="mt-2 text-sm text-[var(--muted)]">Start a cycle from Settings.</p>
      </div>
    );
  }

  const archived = archiveId && archive?.id === archiveId ? archive : null;
  const entries = archiveId ? archived && "entries" in archived ? archived.entries : null : data;
  return (
    <div className="space-y-6 pb-28">
      <header>
        <div className="flex items-start justify-between gap-3">
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[var(--accent)]">
            History · {selectedCycle.name}
          </p>
          <RefreshButton onRefresh={refreshHistory} />
        </div>
        <h1 className="mt-2 font-[family-name:var(--font-display)] text-4xl tracking-tight text-[var(--ink)]">
          Browse days
        </h1>
        <p className="mt-2 text-sm text-[var(--muted)]">
          {archiveId ? "Archived cycles are read-only." : "Past days lock after midnight. Only today stays editable."}
        </p>
        {cycles.length > 1 && (
          <label className="mt-4 block text-sm font-medium">
            Cycle
            <select
              className="mt-1 block w-full rounded-xl border border-[var(--line)] bg-[var(--surface)] p-2"
              value={selectedCycle.id}
              onChange={(event) => {
                setArchive(null);
                setSelectedId(event.target.value);
              }}
            >
              {cycles.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} · {c.start_date} ({c.status})
                </option>
              ))}
            </select>
          </label>
        )}
      </header>
      {entries ? (
        <HistoryDays
          key={selectedCycle.id}
          cycle={selectedCycle}
          challenges={entries.challenges}
          checkins={entries.checkins}
          today={data.today}
          displayName={displayName}
          userId={userId}
          setCheckin={data.setCheckin}
          onOpenToday={onOpenToday}
        />
      ) : archived && "error" in archived ? (
        <p role="alert" className="text-sm text-[var(--fail-deep)]">{archived.error} Use Refresh to retry.</p>
      ) : (
        <p role="status" className="text-sm text-[var(--muted)]">Loading cycle…</p>
      )}
    </div>
  );
}

function HistoryDays({
  cycle, challenges, checkins, today, displayName, userId, setCheckin, onOpenToday,
}: {
  cycle: ChallengeCycle;
  challenges: Challenge[];
  checkins: DailyCheckin[];
  today: string;
  displayName: DisplayName;
  userId: string;
  setCheckin: CycleData["setCheckin"];
  onOpenToday: () => void;
}) {
  const dates = useMemo(() => cycleDates(cycle), [cycle]);
  const [selected, setSelected] = useState("");
  const { fire, burstKey } = useSuccessBurst();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const activeDate = dates.includes(selected)
    ? selected
    : dates.includes(today)
      ? today
      : (today > cycle.end_date ? cycle.end_date : cycle.start_date);

  const mine = useMemo(
    () => challenges.filter((c) => challengeAppliesTo(c, displayName)),
    [challenges, displayName]
  );

  const editable = isDayEditable(cycle, activeDate, today);
  const progress = dayProgress(checkins, challenges, displayName, activeDate);

  const onStatus = async (
    challengeId: string,
    status: "completed" | "failed" | "pending"
  ) => {
    setBusyId(challengeId);
    setError(null);
    try {
      await setCheckin({
        challenge_id: challengeId,
        user_id: userId,
        date: activeDate,
        status,
      });
      if (status === "completed") fire();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save check-in.");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <>
      <SuccessBurst burstKey={burstKey} />
      {error && <p role="alert" className="text-sm text-[var(--fail-deep)]">{error}</p>}

      <div className="overflow-x-auto pb-1">
        <div className="flex min-w-max gap-2">
          {dates.map((date) => {
            const n = cycleDayNumber(cycle, date);
            const p = dayProgress(checkins, challenges, displayName, date);
            const isSelected = date === activeDate;
            const isToday = date === today;
            return (
              <button
                key={date}
                type="button"
                aria-pressed={isSelected}
                aria-label={`Day ${n}, ${formatDayLabel(date)}, ${p.done} of ${p.total} completed`}
                onClick={() => setSelected(date)}
                className={cn(
                  "flex w-14 flex-col items-center rounded-xl border px-1 py-2.5 text-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]",
                  isSelected
                    ? "border-[var(--ink)] bg-[var(--ink)] text-[var(--bg)]"
                    : "border-[var(--line)] bg-[var(--surface)] text-[var(--ink)]"
                )}
              >
                <span className={cn("text-[10px] font-semibold", !isSelected && "text-[var(--muted)]")}>
                  D{n}
                </span>
                <span className="mt-1 text-xs font-bold">
                  {p.done}/{p.total}
                </span>
                {isToday && (
                  <span className={cn("mt-1 text-[9px] font-semibold", isSelected ? "text-[var(--bg)]/80" : "text-[var(--accent)]")}>
                    Now
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      <section className="rounded-2xl border border-[var(--line)] bg-[var(--surface)]/70 p-4">
        <div className="flex items-end justify-between gap-3">
          <div>
            <h2 className="font-[family-name:var(--font-display)] text-2xl text-[var(--ink)]">
              {formatDayLabel(activeDate)}
            </h2>
            <p className="mt-1 text-sm text-[var(--muted)]">
              Day {cycleDayNumber(cycle, activeDate)} · {progress.done}/{progress.total} for you
            </p>
          </div>
          {!editable && (
            <span className="text-xs font-semibold text-[var(--muted)]">
              {activeDate < today ? "Locked" : "Read-only"}
            </span>
          )}
        </div>

        <ul className="mt-4 space-y-3">
          {mine.map((challenge) => {
            const status = statusOf(checkins, challenge.id, userId, activeDate);
            const proof = getCheckin(checkins, challenge.id, userId, activeDate)?.proof_url;
            const target = proteinTarget(challenge, displayName);
            const otherName: DisplayName = displayName === "Ali" ? "Hajar" : "Ali";
            const otherApplies = challengeAppliesTo(challenge, otherName);
            const otherStatus = otherApplies
              ? statusOf(checkins, challenge.id, USER_IDS[otherName], activeDate)
              : null;

            return (
              <li key={challenge.id} className="border-t border-[var(--line)] pt-3 first:border-t-0 first:pt-0">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="font-semibold text-[var(--ink)]">{challenge.title}</p>
                    {target != null && (
                      <p className="text-xs text-[var(--muted)]">Target {target}g</p>
                    )}
                    {otherStatus && (
                      <p className="mt-1 text-xs text-[var(--muted)]">
                        {otherName}: {otherStatus}
                      </p>
                    )}
                  </div>
                  <StatusBadge status={status} compact />
                </div>
                {proof && status === "completed" && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={proof}
                    alt={`${challenge.title} proof`}
                    loading="lazy"
                    className="mt-3 max-h-48 w-full rounded-xl object-cover"
                  />
                )}
                {editable && (
                  <div className="mt-3 grid grid-cols-3 gap-2">
                    <Button
                      size="sm"
                      variant="success"
                      disabled={busyId !== null}
                      onClick={() => challengeNeedsProof(challenge) ? onOpenToday() : void onStatus(challenge.id, "completed")}
                    >
                      {challengeNeedsProof(challenge) ? "Add photo" : "Done"}
                    </Button>
                    <Button
                      size="sm"
                      variant="danger"
                      disabled={busyId !== null}
                      onClick={() => void onStatus(challenge.id, "failed")}
                    >
                      Fail
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={busyId !== null}
                      onClick={() => void onStatus(challenge.id, "pending")}
                    >
                      Clear
                    </Button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </section>
    </>
  );
}
