/**
 * Query analytics kept in D1. Queries are aggregated in isolate memory and
 * flushed as upserts, so D1 sees one row write per (hour, device, domain)
 * per flush instead of one per query — this keeps a household well inside
 * the free tier's 100k writes/day.
 */

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS hourly (
     hour INTEGER NOT NULL, device TEXT NOT NULL,
     total INTEGER NOT NULL DEFAULT 0, blocked INTEGER NOT NULL DEFAULT 0,
     PRIMARY KEY (hour, device))`,
  `CREATE TABLE IF NOT EXISTS domains (
     hour INTEGER NOT NULL, device TEXT NOT NULL, domain TEXT NOT NULL,
     blocked INTEGER NOT NULL, reason TEXT, hits INTEGER NOT NULL DEFAULT 0,
     last_seen INTEGER NOT NULL,
     PRIMARY KEY (hour, device, domain, blocked))`,
  `CREATE INDEX IF NOT EXISTS domains_last_seen ON domains (last_seen)`,
];

export interface QueryEvent {
  device: string;
  domain: string;
  blocked: boolean;
  reason: string | null;
  at: number;
}

interface DomainAgg {
  hour: number;
  device: string;
  domain: string;
  blocked: boolean;
  reason: string | null;
  hits: number;
  lastSeen: number;
}

const FLUSH_EVERY_MS = 3 * 60_000;
const FLUSH_EVERY_EVENTS = 2000;

export const hourOf = (ms: number): number => Math.floor(ms / 3_600_000);

export class StatsBuffer {
  private hourly = new Map<string, { hour: number; device: string; total: number; blocked: number }>();
  private domains = new Map<string, DomainAgg>();
  private events = 0;
  private lastFlush = Date.now();

  record(event: QueryEvent, logAllowed: boolean): void {
    const hour = hourOf(event.at);
    const hk = `${hour}|${event.device}`;
    const h = this.hourly.get(hk) ?? { hour, device: event.device, total: 0, blocked: 0 };
    h.total++;
    if (event.blocked) h.blocked++;
    this.hourly.set(hk, h);

    if (event.blocked || logAllowed) {
      const dk = `${hour}|${event.device}|${event.domain}|${event.blocked ? 1 : 0}`;
      const d = this.domains.get(dk) ?? {
        hour,
        device: event.device,
        domain: event.domain,
        blocked: event.blocked,
        reason: event.reason,
        hits: 0,
        lastSeen: event.at,
      };
      d.hits++;
      d.lastSeen = Math.max(d.lastSeen, event.at);
      this.domains.set(dk, d);
    }
    this.events++;
  }

  shouldFlush(now = Date.now()): boolean {
    return this.events >= FLUSH_EVERY_EVENTS || (this.events > 0 && now - this.lastFlush >= FLUSH_EVERY_MS);
  }

  /** Empties the buffer and returns the statements to run. */
  drain(db: D1Database): D1PreparedStatement[] {
    const statements: D1PreparedStatement[] = [];
    const hourlySql = db.prepare(
      `INSERT INTO hourly (hour, device, total, blocked) VALUES (?, ?, ?, ?)
       ON CONFLICT (hour, device) DO UPDATE SET
         total = total + excluded.total, blocked = blocked + excluded.blocked`,
    );
    for (const h of this.hourly.values()) {
      statements.push(hourlySql.bind(h.hour, h.device, h.total, h.blocked));
    }
    const domainSql = db.prepare(
      `INSERT INTO domains (hour, device, domain, blocked, reason, hits, last_seen) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (hour, device, domain, blocked) DO UPDATE SET
         hits = hits + excluded.hits, last_seen = MAX(last_seen, excluded.last_seen), reason = excluded.reason`,
    );
    for (const d of this.domains.values()) {
      statements.push(domainSql.bind(d.hour, d.device, d.domain, d.blocked ? 1 : 0, d.reason, d.hits, d.lastSeen));
    }
    this.hourly.clear();
    this.domains.clear();
    this.events = 0;
    this.lastFlush = Date.now();
    return statements;
  }
}

let schemaReady: Promise<unknown> | null = null;

export function ensureSchema(db: D1Database): Promise<unknown> {
  schemaReady ??= db.batch(SCHEMA.map((sql) => db.prepare(sql))).catch((error) => {
    schemaReady = null;
    throw error;
  });
  return schemaReady;
}

export async function flush(db: D1Database, buffer: StatsBuffer): Promise<void> {
  const statements = buffer.drain(db);
  if (statements.length === 0) return;
  await ensureSchema(db);
  // D1 limits a batch's size; chunk to stay well below it.
  for (let i = 0; i < statements.length; i += 200) {
    await db.batch(statements.slice(i, i + 200));
  }
}

export async function pruneOldStats(db: D1Database, retentionDays: number, now = Date.now()): Promise<void> {
  await ensureSchema(db);
  const cutoffHour = hourOf(now) - retentionDays * 24;
  await db.batch([
    db.prepare("DELETE FROM hourly WHERE hour < ?").bind(cutoffHour),
    db.prepare("DELETE FROM domains WHERE hour < ?").bind(cutoffHour),
  ]);
}

export interface StatsSummary {
  series: { hour: number; total: number; blocked: number }[];
  devices: { device: string; total: number; blocked: number }[];
  topBlocked: { domain: string; hits: number }[];
  topAllowed: { domain: string; hits: number }[];
}

export async function summary(db: D1Database, hours: number, now = Date.now()): Promise<StatsSummary> {
  await ensureSchema(db);
  const from = hourOf(now) - hours + 1;
  const [series, devices, topBlocked, topAllowed] = await db.batch([
    db
      .prepare(
        "SELECT hour, SUM(total) AS total, SUM(blocked) AS blocked FROM hourly WHERE hour >= ? GROUP BY hour ORDER BY hour",
      )
      .bind(from),
    db
      .prepare(
        "SELECT device, SUM(total) AS total, SUM(blocked) AS blocked FROM hourly WHERE hour >= ? GROUP BY device ORDER BY total DESC",
      )
      .bind(from),
    db
      .prepare(
        "SELECT domain, SUM(hits) AS hits FROM domains WHERE hour >= ? AND blocked = 1 GROUP BY domain ORDER BY hits DESC LIMIT 20",
      )
      .bind(from),
    db
      .prepare(
        "SELECT domain, SUM(hits) AS hits FROM domains WHERE hour >= ? AND blocked = 0 GROUP BY domain ORDER BY hits DESC LIMIT 20",
      )
      .bind(from),
  ]);
  return {
    series: series.results as StatsSummary["series"],
    devices: devices.results as StatsSummary["devices"],
    topBlocked: topBlocked.results as StatsSummary["topBlocked"],
    topAllowed: topAllowed.results as StatsSummary["topAllowed"],
  };
}

export interface LogRow {
  domain: string;
  device: string;
  blocked: number;
  reason: string | null;
  hits: number;
  last_seen: number;
}

export async function recentLogs(
  db: D1Database,
  options: { blocked?: boolean; search?: string; device?: string; limit?: number },
): Promise<LogRow[]> {
  await ensureSchema(db);
  const where: string[] = [];
  const params: (string | number)[] = [];
  if (options.blocked !== undefined) {
    where.push("blocked = ?");
    params.push(options.blocked ? 1 : 0);
  }
  if (options.search) {
    where.push("domain LIKE ?");
    params.push(`%${options.search.replace(/[%_]/g, "")}%`);
  }
  if (options.device) {
    where.push("device = ?");
    params.push(options.device);
  }
  const limit = Math.min(500, Math.max(1, options.limit ?? 100));
  const sql = `SELECT domain, device, blocked, reason, hits, last_seen FROM domains
    ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY last_seen DESC LIMIT ${limit}`;
  const { results } = await db
    .prepare(sql)
    .bind(...params)
    .all<LogRow>();
  return results;
}
