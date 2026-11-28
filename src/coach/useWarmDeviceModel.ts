import { useEffect } from 'react';
import { coachRuntime } from './runtime';

/** Starts Gemini Nano's warm-up when a screen that explains hands (Play Table, Stats) opens. */
export function useWarmDeviceModel(): void {
  useEffect(() => {
    void coachRuntime.warmDeviceModel();
  }, []);
}
