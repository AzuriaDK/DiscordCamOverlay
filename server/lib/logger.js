'use strict';

/**
 * Debug-log til disk: én JSON-linje pr. hændelse i server/logs/overlay-ÅÅÅÅ-MM-DD.log.
 *
 * Niveauer: "off" (intet), "info" (vigtige hændelser) og "debug" (alt inkl. målinger).
 * Advarsler og fejl skrives på både info og debug. Filer ældre end `retentionDays`
 * slettes, og de ældste filer viger, hvis mappen overstiger `maxTotalMb`.
 */

const fs = require('fs');
const path = require('path');

const FILE_PATTERN = /^overlay-\d{4}-\d{2}-\d{2}\.log$/;
const RANK = { debug: 0, info: 1, warn: 2, error: 3 };
const THRESHOLD = { off: Infinity, info: 1, debug: 0 };
const MAX_LINE = 8192;
const CLEANUP_MS = 60 * 60 * 1000;

const localDate = (d = new Date()) =>
  [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-');

function createLogger({ dir, options }) {
  let failed = false;
  let day = '';

  function files() {
    try {
      return fs
        .readdirSync(dir)
        .filter((name) => FILE_PATTERN.test(name))
        .sort()
        .reverse() // Nyeste først; datoen i navnet sorterer korrekt.
        .map((name) => ({ name, bytes: fs.statSync(path.join(dir, name)).size }));
    } catch {
      return [];
    }
  }

  /** Oprydning kører også, når loggen er slået fra, så gamle filer ikke bliver liggende. */
  function cleanup() {
    const oldest = new Date();
    oldest.setDate(oldest.getDate() - (options.retentionDays - 1));
    const firstKept = `overlay-${localDate(oldest)}.log`;
    let total = 0;
    files().forEach(({ name, bytes }, i) => {
      total += bytes;
      const tooOld = name < firstKept;
      const tooBig = i > 0 && total > options.maxTotalMb * 1024 * 1024;
      if (!tooOld && !tooBig) return;
      try {
        fs.unlinkSync(path.join(dir, name));
      } catch (err) {
        console.warn(`[log] Kunne ikke slette ${name}: ${err.message}`);
      }
    });
  }

  function write(level, source, event, data) {
    if (RANK[level] < THRESHOLD[options.level]) return;
    const today = localDate();
    if (today !== day) {
      day = today;
      cleanup();
    }
    let line = JSON.stringify({ t: new Date().toISOString(), level, source, event, ...data });
    if (line.length > MAX_LINE) {
      line = JSON.stringify({ t: new Date().toISOString(), level, source, event, truncated: line.length });
    }
    try {
      fs.mkdirSync(dir, { recursive: true });
      // Synkront med vilje: de sidste linjer før et nedbrud er de vigtigste.
      fs.appendFileSync(path.join(dir, `overlay-${today}.log`), `${line}\n`);
      failed = false;
    } catch (err) {
      if (!failed) console.error(`[log] Kan ikke skrive loggen: ${err.message}`);
      failed = true;
    }
  }

  cleanup();
  const timer = setInterval(cleanup, CLEANUP_MS);
  timer.unref();

  return { dir, files, cleanup, write, filePattern: FILE_PATTERN };
}

module.exports = { createLogger };
