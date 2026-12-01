/**
 * Example TypeScript module: main app logic.
 */

export interface AppConfig {
  name: string;
  version: string;
  debug: boolean;
}

export class App {
  private config: AppConfig;
  private started: boolean = false;

  constructor(config: Partial<AppConfig>) {
    this.config = {
      name: config.name ?? "App",
      version: config.version ?? "1.0.0",
      debug: config.debug ?? false
    };
  }

  start(): void {
    this.started = true;
  }

  stop(): void {
    this.started = false;
  }

  getConfig(): AppConfig {
    return this.config;
  }
}

export function createApp(config?: Partial<AppConfig>): App {
  return new App(config ?? {});
}
