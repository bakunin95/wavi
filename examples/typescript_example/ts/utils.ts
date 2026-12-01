/**
 * Example TypeScript module: utilities used by the app.
 */

import { AppConfig, createApp } from "./app";

export function formatVersion(config: AppConfig): string {
  return `${config.name} v${config.version}`;
}

export function init(): void {
  const app = createApp({ name: "Demo", debug: true });
  app.start();
}

export const DEFAULT_TIMEOUT_MS: number = 5000;

export type Handler = (event: string) => void;
