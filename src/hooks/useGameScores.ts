import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase, GameScore } from '../lib/supabase';

const LOCAL_STORAGE_KEY = 'dinosour_local_scores';
const PENDING_STORAGE_KEY = 'dinosour_pending_scores';
const LEADERBOARD_LIMIT = 10;

function createScoreId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }

  // RFC 4122 v4 fallback for browsers without crypto.randomUUID.
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (char) => {
    const random = Math.floor(Math.random() * 16);
    const value = char === 'x' ? random : (random & 0x3) | 0x8;
    return value.toString(16);
  });
}

function normalizeStoredScore(value: unknown): GameScore | null {
  if (!value || typeof value !== 'object') return null;

  const candidate = value as Partial<GameScore>;
  if (typeof candidate.id !== 'string' || candidate.id.trim() === '') return null;
  if (typeof candidate.player_name !== 'string') return null;
  if (typeof candidate.score !== 'number' || !Number.isFinite(candidate.score)) return null;

  return {
    id: candidate.id,
    player_name: candidate.player_name,
    score: candidate.score,
    level:
      typeof candidate.level === 'number' && Number.isFinite(candidate.level)
        ? candidate.level
        : 1,
    created_at:
      typeof candidate.created_at === 'string'
        ? candidate.created_at
        : new Date(0).toISOString(),
    ...(candidate.pending === true ? { pending: true } : {}),
  };
}

function readStoredScores(key: string): GameScore[] {
  if (typeof localStorage === 'undefined') return [];

  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];

    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];

    const scores: GameScore[] = [];
    for (const item of parsed) {
      const normalized = normalizeStoredScore(item);
      if (normalized) scores.push(normalized);
    }
    return scores;
  } catch {
    return [];
  }
}

function writeStoredScores(key: string, scores: GameScore[]): void {
  if (typeof localStorage === 'undefined') return;

  try {
    localStorage.setItem(key, JSON.stringify(scores));
  } catch {
    // Storage can be unavailable (private mode / quota); the game must still work.
  }
}

function compareScores(a: GameScore, b: GameScore): number {
  if (b.score !== a.score) return b.score - a.score;

  const aTime = Date.parse(a.created_at);
  const bTime = Date.parse(b.created_at);
  if (!Number.isNaN(aTime) && !Number.isNaN(bTime) && aTime !== bTime) {
    return bTime - aTime;
  }

  return a.id.localeCompare(b.id);
}

/**
 * Merge arbitrary score lists, dropping duplicate ids, ranking by score
 * descending and keeping only the top entries. When the same id exists in
 * both lists, prefer the copy that is still marked as pending so the UI can
 * surface the sync state.
 */
function rankScores(scores: GameScore[]): GameScore[] {
  const unique = new Map<string, GameScore>();

  for (const score of scores) {
    const normalized = normalizeStoredScore(score);
    if (!normalized) continue;

    const existing = unique.get(normalized.id);
    if (!existing || (normalized.pending === true && existing.pending !== true)) {
      unique.set(normalized.id, normalized);
    }
  }

  return Array.from(unique.values()).sort(compareScores).slice(0, LEADERBOARD_LIMIT);
}

function getLocalScores(): GameScore[] {
  return rankScores(readStoredScores(LOCAL_STORAGE_KEY));
}

function getPendingScores(): GameScore[] {
  const unique = new Map<string, GameScore>();

  for (const entry of readStoredScores(PENDING_STORAGE_KEY)) {
    unique.set(entry.id, { ...entry, pending: true });
  }

  return Array.from(unique.values());
}

/** Persist a score locally before any cloud attempt. */
function storeLocalScore(entry: GameScore): GameScore[] {
  const updated = rankScores([...readStoredScores(LOCAL_STORAGE_KEY), entry]);
  writeStoredScores(LOCAL_STORAGE_KEY, updated);
  return updated;
}

function markLocalScorePending(entry: GameScore): GameScore[] {
  const updated = readStoredScores(LOCAL_STORAGE_KEY).map((item) =>
    item.id === entry.id ? { ...item, pending: true } : item,
  );

  const ranked = rankScores(updated);
  writeStoredScores(LOCAL_STORAGE_KEY, ranked);
  return ranked;
}

function queuePendingScore(entry: GameScore): void {
  const pending = getPendingScores().filter((item) => item.id !== entry.id);
  pending.push({ ...entry, pending: true });
  writeStoredScores(PENDING_STORAGE_KEY, pending);
}

function clearPendingScore(id: string): void {
  writeStoredScores(
    PENDING_STORAGE_KEY,
    getPendingScores().filter((entry) => entry.id !== id),
  );

  const cleared = readStoredScores(LOCAL_STORAGE_KEY).map((item) =>
    item.id === id ? { ...item, pending: false } : item,
  );
  writeStoredScores(LOCAL_STORAGE_KEY, cleared);
}

function isDuplicateKeyError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;

  const code = (error as { code?: unknown }).code;
  return code === '23505' || code === '409';
}

export function useGameScores() {
  const [topScores, setTopScores] = useState<GameScore[]>([]);
  const [loading, setLoading] = useState(true);
  const syncPromiseRef = useRef<Promise<void> | null>(null);

  const fetchTopScores = useCallback(async () => {
    setLoading(true);
    const localScores = getLocalScores();

    if (supabase) {
      try {
        const { data, error } = await supabase
          .from('game_scores')
          .select('*')
          .order('score', { ascending: false })
          .limit(LEADERBOARD_LIMIT);

        if (!error && data) {
          setTopScores(rankScores([...localScores, ...(data as GameScore[])]));
          setLoading(false);
          return;
        }

        if (error) {
          console.warn('Supabase fetch failed, falling back to local scores:', error);
        }
      } catch (err) {
        console.warn('Supabase fetch failed, falling back to local scores:', err);
      }
    }

    setTopScores(rankScores(localScores));
    setLoading(false);
  }, []);

  /**
   * Push locally queued scores to Supabase. Existing rows are looked up first
   * so the same record is never inserted twice, and the pending marker is
   * cleared for every record that is confirmed to be in the cloud.
   */
  const syncPendingScores = useCallback(async (): Promise<void> => {
    if (!supabase) return;

    if (syncPromiseRef.current) {
      await syncPromiseRef.current;
      return;
    }

    const task = (async () => {
      const pending = getPendingScores();
      if (pending.length === 0) return;

      try {
        const ids = pending.map((entry) => entry.id);
        const { data, error } = await supabase
          .from('game_scores')
          .select('id')
          .in('id', ids);

        if (error) {
          console.warn('Unable to check pending scores before sync:', error);
          return;
        }

        const existingIds = new Set(
          (data ?? [])
            .map((row) => (row as { id?: unknown }).id)
            .filter((id): id is string => typeof id === 'string'),
        );

        for (const entry of pending) {
          if (existingIds.has(entry.id)) {
            clearPendingScore(entry.id);
            continue;
          }

          const { error: insertError } = await supabase
            .from('game_scores')
            .insert([
              {
                id: entry.id,
                player_name: entry.player_name,
                score: entry.score,
                level: entry.level,
                created_at: entry.created_at,
              },
            ]);

          if (!insertError) {
            clearPendingScore(entry.id);
          } else if (isDuplicateKeyError(insertError)) {
            // A concurrent upload already stored this row; treat it as synced.
            clearPendingScore(entry.id);
          } else {
            console.warn('Failed to sync pending score:', insertError);
          }
        }
      } catch (err) {
        console.warn('Pending score sync failed:', err);
      }
    })();

    syncPromiseRef.current = task;
    try {
      await task;
    } finally {
      syncPromiseRef.current = null;
    }
  }, []);

  const refreshScores = useCallback(async () => {
    await syncPendingScores();
    await fetchTopScores();
  }, [syncPendingScores, fetchTopScores]);

  useEffect(() => {
    void refreshScores();
  }, [refreshScores]);

  // Retry queued uploads as soon as the browser reports connectivity again.
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const handleOnline = () => {
      void refreshScores();
    };

    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, [refreshScores]);

  const saveScore = useCallback(
    async (playerName: string, score: number, level: number): Promise<boolean> => {
      const safeName = playerName.trim() || 'Anonymous';
      const entry: GameScore = {
        id: createScoreId(),
        player_name: safeName,
        score,
        level,
        created_at: new Date().toISOString(),
      };

      // 1. Always write to the local leaderboard first (top 10).
      setTopScores(storeLocalScore(entry));

      // 2. Then attempt the cloud upload when Supabase is configured.
      if (supabase) {
        let uploaded = false;

        try {
          const { error } = await supabase.from('game_scores').insert([
            {
              id: entry.id,
              player_name: entry.player_name,
              score: entry.score,
              level: entry.level,
              created_at: entry.created_at,
            },
          ]);

          if (!error) {
            uploaded = true;
          } else if (isDuplicateKeyError(error)) {
            // The row already exists in the cloud; nothing left to sync.
            uploaded = true;
          } else {
            console.warn(
              'Supabase insert failed, keeping score locally for later sync:',
              error,
            );
          }
        } catch (err) {
          console.warn(
            'Supabase insert failed, keeping score locally for later sync:',
            err,
          );
        }

        // 3. On failure keep the local record and mark it as pending sync.
        if (!uploaded) {
          setTopScores(markLocalScorePending(entry));
          queuePendingScore(entry);
        }
      }

      await fetchTopScores();
      return true;
    },
    [fetchTopScores],
  );

  return { topScores, loading, saveScore, refreshScores };
}
