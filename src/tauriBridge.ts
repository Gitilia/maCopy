import { invoke as tauriInvoke } from "@tauri-apps/api/core";
import { listen as tauriListen } from "@tauri-apps/api/event";
import { getCurrentWindow as tauriGetCurrentWindow } from "@tauri-apps/api/window";
import {
  disable as tauriDisableAutostart,
  enable as tauriEnableAutostart,
  isEnabled as tauriIsAutostartEnabled,
} from "@tauri-apps/plugin-autostart";

export type TauriWindowLike = {
  hide: () => Promise<void>;
  show: () => Promise<void>;
  innerSize: () => Promise<{ width: number; height: number }>;
  scaleFactor: () => Promise<number>;
  onFocusChanged: (
    handler: (event: { payload: boolean }) => void
  ) => Promise<() => void>;
};

export type TauriBridge = {
  invoke: <T = unknown>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
  listen: (event: string, handler: () => void) => Promise<() => void>;
  getCurrentWindow: () => TauriWindowLike;
  autostart: {
    enable: () => Promise<void>;
    disable: () => Promise<void>;
    isEnabled: () => Promise<boolean>;
  };
};

export const defaultTauriBridge: TauriBridge = {
  invoke: <T = unknown>(cmd: string, args?: Record<string, unknown>) =>
    tauriInvoke<T>(cmd, args),
  listen: (event, handler) => tauriListen(event, handler),
  getCurrentWindow: () => tauriGetCurrentWindow() as unknown as TauriWindowLike,
  autostart: {
    enable: () => tauriEnableAutostart(),
    disable: () => tauriDisableAutostart(),
    isEnabled: () => tauriIsAutostartEnabled(),
  },
};
