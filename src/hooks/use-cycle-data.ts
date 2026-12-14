"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getSupabase, isSupabaseConfigured } from "@/lib/supabase";
import { localDb } from "@/lib/local-db";
import type {
  Challenge,
  ChallengeCycle,
  CheckinStatus,
  DailyCheckin,
} from "@/lib/types";
import { USER_IDS } from "@/lib/types";
import { todayISO } from "@/lib/dates";
import { assertCheckinAllowed } from "@/lib/insights";

type CycleEntries = {
  challenges: Challenge[];
  checkins: DailyCheckin[];
};

export interface CycleData {
  today: string;
  cycle: ChallengeCycle | null;
  challenges: Challenge[];
  checkins: DailyCheckin[];
  cycles: ChallengeCycle[];
  loading: boolean;
  error: string | null;
  mode: "supabase" | "local";
  lastSyncedAt: string | null;
  refresh: () => Promise<void>;
  readCycle: (cycleId: string) => Promise<CycleEntries>;
  setCheckin: (input: {
    challenge_id: string;
    user_id: string;
    date: string;
    status: CheckinStatus;
    proof_url?: string | null;
  }) => Promise<void>;
  uploadProof: (input: {
    challenge_id: string;
    user_id: string;
    date: string;
    file: File;
  }) => Promise<string>;
  updateChallenge: (challenge: Challenge) => Promise<void>;
  addChallenge: (challenge: Omit<Challenge, "id" | "cycle_id">) => Promise<void>;
  startNewCycle: (opts: {
    name: string;
    start_date?: string;
    challenges: Omit<Challenge, "id" | "cycle_id">[];
  }) => Promise<void>;
  resetFreshStart: () => Promise<void>;
}

async function fetchCycleEntries(cycleId: string): Promise<CycleEntries> {
  const supabase = getSupabase();
  if (!supabase) throw new Error("Supabase not configured");

  const [{ data: challenges, error }, checkins] = await Promise.all([
    supabase.from("challenges").select("*").eq("cycle_id", cycleId).order("sort_order"),
    (async () => {
      const rows: DailyCheckin[] = [];
      let after: string | undefined;
      for (;;) {
        const query = supabase.from("daily_checkins").select("*")
          .eq("cycle_id", cycleId).order("id").limit(500);
        const { data, error } = await (after ? query.gt("id", after) : query);
        if (error) throw error;
        if (!data?.length) return rows;
        rows.push(...data);
        after = data.at(-1)?.id;
      }
    })(),
  ]);
  if (error) throw error;
  return { challenges: challenges ?? [], checkins };
}

async function fetchSupabase(): Promise<{
  cycle: ChallengeCycle | null;
  challenges: Challenge[];
  checkins: DailyCheckin[];
  cycles: ChallengeCycle[];
}> {
  const supabase = getSupabase();
  if (!supabase) throw new Error("Supabase not configured");

  const { data: cycles, error: cyclesError } = await supabase
    .from("challenge_cycles")
    .select("*")
    .order("start_date", { ascending: false });

  if (cyclesError) throw cyclesError;

  const cycle = (cycles as ChallengeCycle[] | null)?.find((c) => c.status === "active") ?? null;

  if (!cycle) {
    return { cycle: null, challenges: [], checkins: [], cycles: (cycles as ChallengeCycle[]) ?? [] };
  }

  return {
    cycle,
    ...await fetchCycleEntries(cycle.id),
    cycles: (cycles as ChallengeCycle[]) ?? [],
  };
}

export function useCycleData(): CycleData {
  const mode = useMemo(() => (isSupabaseConfigured() ? "supabase" : "local"), []);
  const [cycle, setCycle] = useState<ChallengeCycle | null>(null);
  const [challenges, setChallenges] = useState<Challenge[]>([]);
  const [checkins, setCheckins] = useState<DailyCheckin[]>([]);
  const [cycles, setCycles] = useState<ChallengeCycle[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [today, setToday] = useState(() => todayISO());
  const latestRefresh = useRef(0);

  useEffect(() => {
    let timeout: ReturnType<typeof setTimeout>;
    const updateDay = () => {
      clearTimeout(timeout);
      const now = new Date();
      setToday(todayISO(now));
      const midnight = new Date(now);
      midnight.setHours(24, 0, 0, 0);
      timeout = setTimeout(updateDay, midnight.getTime() - now.getTime());
    };
    updateDay();
    window.addEventListener("focus", updateDay);
    document.addEventListener("visibilitychange", updateDay);
    return () => {
      clearTimeout(timeout);
      window.removeEventListener("focus", updateDay);
      document.removeEventListener("visibilitychange", updateDay);
    };
  }, []);

  const readCycle = useCallback(async (cycleId: string): Promise<CycleEntries> => {
    if (mode === "supabase") return fetchCycleEntries(cycleId);
    return {
      challenges: localDb.getChallenges(cycleId),
      checkins: localDb.getCheckins(cycleId),
    };
  }, [mode]);

  const refresh = useCallback(async () => {
    const request = ++latestRefresh.current;
    try {
      setError(null);
      if (mode === "local") {
        const active = localDb.getActiveCycle();
        setCycle(active);
        setCycles(localDb.getCycles());
        setChallenges(active ? localDb.getChallenges(active.id) : []);
        setCheckins(active ? localDb.getCheckins(active.id) : []);
        setLastSyncedAt(new Date().toISOString());
        return;
      }
      const data = await fetchSupabase();
      if (request !== latestRefresh.current) return;
      setCycle(data.cycle);
      setChallenges(data.challenges);
      setCheckins(data.checkins);
      setCycles(data.cycles);
      setLastSyncedAt(new Date().toISOString());
    } catch (e) {
      if (request === latestRefresh.current) {
        setError(e instanceof Error ? e.message : "Failed to load data");
      }
    } finally {
      if (request === latestRefresh.current) setLoading(false);
    }
  }, [mode]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (mode === "local") {
      return localDb.subscribe(() => {
        void refresh();
      });
    }

    const supabase = getSupabase();
    const cycleId = cycle?.id;
    if (!supabase) return;

    const channel = supabase.channel(`cycle-${cycleId ?? "none"}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "challenge_cycles" },
        () => { void refresh(); }
      );

    if (cycleId) {
      channel
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "daily_checkins", filter: `cycle_id=eq.${cycleId}` },
        () => {
          void refresh();
        }
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "challenges", filter: `cycle_id=eq.${cycleId}` },
        () => {
          void refresh();
        }
      );
    }
    channel.subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [mode, cycle?.id, refresh]);

  const setCheckin = useCallback(
    async (input: {
      challenge_id: string;
      user_id: string;
      date: string;
      status: CheckinStatus;
      proof_url?: string | null;
    }) => {
      if (!cycle) throw new Error("No active cycle");

      const challenge = challenges.find((c) => c.id === input.challenge_id);
      assertCheckinAllowed(cycle, challenge, input);
      const proofUrl = input.status === "completed" ? input.proof_url ?? null : null;

      if (mode === "local") {
        localDb.upsertCheckin({
          ...input,
          cycle_id: cycle.id,
          proof_url: proofUrl,
        });
        setLastSyncedAt(new Date().toISOString());
        return;
      }

      const supabase = getSupabase();
      if (!supabase) throw new Error("Supabase not configured");

      const payload = {
        cycle_id: cycle.id,
        challenge_id: input.challenge_id,
        user_id: input.user_id,
        date: input.date,
        status: input.status,
        proof_url: proofUrl,
        updated_at: new Date().toISOString(),
      };

      const { error: upsertError } = await supabase
        .from("daily_checkins")
        .upsert(payload, { onConflict: "challenge_id,user_id,date" });

      if (upsertError) throw new Error(upsertError.message);
      await refresh();
    },
    [cycle, challenges, mode, refresh]
  );

  const uploadProof = useCallback(
    async (input: {
      challenge_id: string;
      user_id: string;
      date: string;
      file: File;
    }) => {
      if (!cycle) throw new Error("No active cycle");
      assertCheckinAllowed(cycle, challenges.find((c) => c.id === input.challenge_id), {
        ...input,
        status: "completed",
        proof_url: input.file.type,
      });
      const extension = PROOF_EXTENSIONS[input.file.type];
      if (!extension) throw new Error("Choose a JPEG, PNG, WebP, HEIC, or HEIF image.");
      if (input.file.size > 5 * 1024 * 1024) throw new Error("Choose a photo under 5 MB.");

      if (mode === "local") {
        const dataUrl = await fileToDataUrl(input.file);
        await setCheckin({
          challenge_id: input.challenge_id,
          user_id: input.user_id,
          date: input.date,
          status: "completed",
          proof_url: dataUrl,
        });
        return dataUrl;
      }

      const supabase = getSupabase();
      if (!supabase) throw new Error("Supabase not configured");

      const path = `${cycle.id}/${input.user_id}/${input.date}-${input.challenge_id}.${extension}`;
      const { error: uploadError } = await supabase.storage
        .from("proofs")
        .upload(path, input.file, { upsert: true, contentType: input.file.type });
      if (uploadError) throw new Error(uploadError.message);

      const { data } = supabase.storage.from("proofs").getPublicUrl(path);
      const url = data.publicUrl;
      await setCheckin({
        challenge_id: input.challenge_id,
        user_id: input.user_id,
        date: input.date,
        status: "completed",
        proof_url: url,
      });
      return url;
    },
    [cycle, challenges, mode, setCheckin]
  );

  const updateChallenge = useCallback(
    async (challenge: Challenge) => {
      if (mode === "local") {
        localDb.updateChallenge(challenge);
        await refresh();
        return;
      }
      const supabase = getSupabase();
      if (!supabase) throw new Error("Supabase not configured");
      const { error: updateError } = await supabase
        .from("challenges")
        .update({
          title: challenge.title,
          description: challenge.description,
          applies_to: challenge.applies_to,
          metadata: challenge.metadata,
          sort_order: challenge.sort_order,
          enabled: challenge.enabled,
        })
        .eq("id", challenge.id);
      if (updateError) throw updateError;
      await refresh();
    },
    [mode, refresh]
  );

  const addChallenge = useCallback(
    async (challenge: Omit<Challenge, "id" | "cycle_id">) => {
      if (!cycle) throw new Error("No active cycle");
      if (mode === "local") {
        localDb.addChallenge({ ...challenge, cycle_id: cycle.id });
        await refresh();
        return;
      }
      const supabase = getSupabase();
      if (!supabase) throw new Error("Supabase not configured");
      const { error: insertError } = await supabase.from("challenges").insert({
        cycle_id: cycle.id,
        ...challenge,
      });
      if (insertError) throw insertError;
      await refresh();
    },
    [cycle, mode, refresh]
  );

  const startNewCycle = useCallback(
    async (opts: {
      name: string;
      start_date?: string;
      challenges: Omit<Challenge, "id" | "cycle_id">[];
    }) => {
      const start = opts.start_date ?? todayISO();
      if (mode === "local") {
        localDb.startNewCycle({
          name: opts.name,
          start_date: start,
          challenges: opts.challenges,
        });
        await refresh();
        return;
      }

      const supabase = getSupabase();
      if (!supabase) throw new Error("Supabase not configured");

      const { error } = await supabase.rpc("replace_active_cycle", {
        p_expected_cycle_id: cycle?.id ?? null,
        p_name: opts.name,
        p_start_date: start,
        p_challenges: opts.challenges,
      });
      if (error) throw new Error(error.message);

      await refresh();
    },
    [cycle, mode, refresh]
  );

  const resetFreshStart = useCallback(async () => {
    if (!cycle) throw new Error("No active cycle");
    const start = todayISO();

    if (mode === "local") {
      localDb.resetFreshStart(start);
    } else {
      const supabase = getSupabase();
      if (!supabase) throw new Error("Supabase not configured");
      const { error } = await supabase.rpc("reset_active_cycle", {
        p_expected_cycle_id: cycle.id,
        p_start_date: start,
      });
      if (error) throw new Error(error.message);
    }

    try {
      localStorage.removeItem("thirty-days-note-seen:" + USER_IDS.Ali);
      localStorage.removeItem("thirty-days-note-seen:" + USER_IDS.Hajar);
    } catch {
      /* ignore */
    }

    await refresh();
  }, [cycle, mode, refresh]);

  return {
    today,
    cycle,
    challenges,
    checkins,
    cycles,
    loading,
    error,
    mode,
    lastSyncedAt,
    refresh,
    readCycle,
    setCheckin,
    uploadProof,
    updateChallenge,
    addChallenge,
    startNewCycle,
    resetFreshStart,
  };
}

const PROOF_EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/heic": "heic",
  "image/heif": "heif",
};

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error("Failed to read file"));
    reader.readAsDataURL(file);
  });
}
