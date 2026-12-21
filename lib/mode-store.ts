import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import AsyncStorage from '@react-native-async-storage/async-storage';

export type AppMode = 'family' | 'personal';

interface ModeState {
  mode: AppMode;
  setMode: (mode: AppMode) => void;
}

/**
 * App-wide Family / Personal switch. Remembered between launches.
 * Family mode shows shared expenses, family tasks, chat and members;
 * Personal mode shows only the user's own expenses and tasks.
 */
export const useModeStore = create<ModeState>()(
  persist(
    (set) => ({
      mode: 'family',
      setMode: (mode) => set({ mode }),
    }),
    {
      name: 'familyhub-mode',
      storage: createJSONStorage(() => AsyncStorage),
    }
  )
);

/** Effective mode: personal is forced when the user has no family. */
export function useAppMode(hasFamily: boolean): [AppMode, (m: AppMode) => void] {
  const { mode, setMode } = useModeStore();
  return [hasFamily ? mode : 'personal', setMode];
}
