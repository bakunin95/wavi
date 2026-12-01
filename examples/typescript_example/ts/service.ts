/**
 * Example TypeScript service with dependencies.
 */

import { App } from "./app";
import { formatVersion } from "./utils";

export class Service {
  constructor(private app: App) {}

  run(): string {
    return formatVersion(this.app.getConfig());
  }
}

export function createService(app: App): Service {
  return new Service(app);
}
