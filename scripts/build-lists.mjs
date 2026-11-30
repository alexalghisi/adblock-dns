#!/usr/bin/env node
/**
 * Downloads every list in src/catalog.json, normalises it to bare domains,
 * drops entries already covered by a parent domain and writes them sorted in
 * code-unit order (the order SortedDomainList binary-searches).
 *
 * Usage: node scripts/build-lists.mjs <output-dir>
 */
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

const DOMAIN_RE = /^(?=.{1,253}$)(?:[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?\.)+[a-z0-9-]{2,63}$/;
const HOSTS_SINKS = new Set(["0.0.0.0", "127.0.0.1", "::", "::1"]);
const NEVER_BLOCK = new Set(["localhost", "localhost.localdomain", "local", "broadcasthost", "0.0.0.0"]);

export function parseList(text, format) {
  const domains = new Set();
  for (const raw of text.split("\n")) {
    const line = raw.replace(/#.*$/, "").trim().toLowerCase();
    if (!line) continue;
    let candidate = line;
    if (format === "hosts") {
      const [address, host] = line.split(/\s+/);
      if (!HOSTS_SINKS.has(address) || !host) continue;
      candidate = host;
    }
    candidate = candidate.replace(/^\*\./, "").replace(/\.$/, "");
    if (!NEVER_BLOCK.has(candidate) && DOMAIN_RE.test(candidate)) domains.add(candidate);
  }
  return domains;
}

/** Removes "a.example.com" when "example.com" is present, since parents match subdomains. */
export function dropCoveredSubdomains(domains) {
  const out = [];
  for (const domain of domains) {
    let covered = false;
    for (let i = domain.indexOf("."); i !== -1; i = domain.indexOf(".", i + 1)) {
      if (domains.has(domain.slice(i + 1))) {
        covered = true;
        break;
      }
    }
    if (!covered) out.push(domain);
  }
  // Default sort compares UTF-16 code units, exactly like `<` in the Worker.
  return out.sort();
}

async function main() {
  const outDir = process.argv[2] ?? "dist-lists";
  const catalog = JSON.parse(await readFile(new URL("../src/catalog.json", import.meta.url), "utf8"));
  await mkdir(outDir, { recursive: true });
  const index = {};
  let failures = 0;

  for (const list of catalog) {
    try {
      const response = await fetch(list.source);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const sorted = dropCoveredSubdomains(parseList(await response.text(), list.format));
      if (sorted.length === 0) throw new Error("list is empty");
      const body = sorted.join("\n");
      await writeFile(join(outDir, `${list.id}.txt`), body);
      index[list.id] = {
        count: sorted.length,
        bytes: Buffer.byteLength(body),
        version: createHash("sha256").update(body).digest("hex").slice(0, 16),
        updatedAt: new Date().toISOString(),
      };
      console.log(`${list.id}: ${sorted.length} domains`);
    } catch (error) {
      failures++;
      console.error(`${list.id}: ${error.message}`);
    }
  }

  await writeFile(join(outDir, "index.json"), JSON.stringify(index, null, 2));
  if (failures === catalog.length) process.exit(1);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await main();
}
