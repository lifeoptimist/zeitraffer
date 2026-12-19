/**
 * node:sqlite über require laden: Vite/Vitest kennen das (neue) Builtin noch
 * nicht und würden den Import sonst falsch auflösen.
 */
import { createRequire } from 'node:module';
import type * as Sqlite from 'node:sqlite';

const require = createRequire(import.meta.url);
const sqlite = require('node:sqlite') as typeof Sqlite;

export const DatabaseSync = sqlite.DatabaseSync;
export type DatabaseSync = Sqlite.DatabaseSync;
