/**
 * mailer-router.js — Incoming mail router (procmail replacement for mailer.tcl)
 *
 * Called by procmail via stdin pipe. Reads the raw email, looks up routing
 * in is_mailer / is_queries, validates the sender, and forwards to recipients.
 *
 * Procmail config (.procmailrc):
 *   :0
 *   | INSTANCE_DIR=/home/portal/<instanz> node /home/portal/infoserver-node/mailer-router.js
 *
 * Environment: INSTANCE_DIR must point to the instance directory so that
 * lib/config.js can locate server.ini and the instance config file.
 */

import { simpleParser }               from 'mailparser';
import nodemailer                      from 'nodemailer';
import { createHash }                  from 'node:crypto';
import { mkdirSync, readdirSync,
         writeFileSync, existsSync }   from 'node:fs';
import { readFileSync }                from 'node:fs';
import path                            from 'node:path';
import { config }                      from './lib/config.js';
import pool, { query, queryOne }       from './lib/db.js';

// ── Logging ──────────────────────────────────────────────────────────────────

const LOG_DIR = path.join(config.instanceDir, 'tmp', 'mailer_logs');
mkdirSync(LOG_DIR, { recursive: true });

function ts() { return new Date().toISOString().replace('T', ' ').slice(0, 19); }
function log(level, msg) { process.stdout.write(`${ts()}  ${level.padEnd(5)} ${msg}\n`); }
const INFO  = msg => log('INFO',  msg);
const WARN  = msg => log('WARN',  msg);
const ERROR = msg => log('ERROR', msg);
const DEBUG = msg => log('DEBUG', msg);

// ── Mail transport ────────────────────────────────────────────────────────────

function readIni(file) {
   const cfg = {};
   let section = '';
   for (const line of readFileSync(file, 'utf8').split('\n')) {
      const s = line.trim();
      const sec = s.match(/^\[(.+)\]$/);
      if (sec) { section = sec[1]; cfg[section] ??= {}; continue; }
      const kv = s.match(/^([^=]+)=(.*)$/);
      if (kv) (cfg[section] ??= {})[kv[1].trim()] = kv[2].trim();
   }
   return cfg;
}

const ini = readIni(config.serverIni);
const ms  = ini['MailServer'] ?? {};

const transport = nodemailer.createTransport({
   host:   ms.servers  ?? 'localhost',
   port:   parseInt(ms.ports ?? '587'),
   secure: false,
   auth:   (ms.username && ms.password) ? { user: ms.username, pass: ms.password } : undefined,
   tls:    { rejectUnauthorized: false },
});

async function sendMail({ to, subject, from, replyTo, text, html }) {
   const fromAddr = ms.from ?? ms.username ?? 'portal@localhost';
   await transport.sendMail({
      from:    fromAddr,
      replyTo: replyTo ?? from,
      to,
      subject,
      text:    text || undefined,
      html:    html || undefined,
   });
   DEBUG(`Sent to ${to}: ${subject}`);
}

// ── DB helpers ────────────────────────────────────────────────────────────────

// Convert Tcl-style :name placeholders to PostgreSQL $1, $2 … positional params.
// Supported names: :selector → $1, :from → $2
function convertQuery(sql) {
   return sql
      .replace(/:selector\b/g, '$1')
      .replace(/:from\b/g,     '$2');
}

async function runNamedQuery(queryName, selector, from) {
   const row = await queryOne(
      `SELECT query FROM is_queries WHERE name = $1`, [queryName]
   );
   if (!row) { WARN(`Query not found: ${queryName}`); return []; }
   const sql = convertQuery(row.query);
   return await query(sql, [selector, from]);
}

// ── Routing ───────────────────────────────────────────────────────────────────

async function resolveRecipients(localPart, fromAddr) {
   const row = await queryOne(
      `SELECT name, sender, receiver FROM is_mailer WHERE name = $1 AND active`, [localPart]
   );
   if (!row) { DEBUG(`No active mailer entry for: ${localPart}`); return []; }

   // Validate sender
   let senderOk = false;
   const sender = (row.sender ?? '').trim();
   if (sender === '*') {
      senderOk = true;
   } else if (sender) {
      const [qtype, selector] = sender.split(/\s+/);
      if (qtype && selector) {
         const rows = await runNamedQuery(`mailto_${qtype}`, selector, fromAddr);
         senderOk = rows.some(r =>
            Object.values(r).some(v => String(v ?? '').toLowerCase() === fromAddr.toLowerCase())
         );
      }
      if (!senderOk) { WARN(`Sender ${fromAddr} not allowed for ${localPart}`); return []; }
   } else {
      WARN(`No sender configured for ${localPart} — rejecting`);
      return [];
   }

   // Resolve recipient list
   const receiver = (row.receiver ?? '').trim();
   if (!receiver) { WARN(`No receiver configured for ${localPart}`); return []; }
   const [qtype, selector] = receiver.split(/\s+/);
   if (!qtype || !selector) { WARN(`Bad receiver spec for ${localPart}: ${receiver}`); return []; }
   const rows = await runNamedQuery(`mailto_${qtype}`, selector, fromAddr);
   return rows.map(r => Object.values(r)[0]).filter(Boolean);
}

// ── Main ──────────────────────────────────────────────────────────────────────

async function main() {
   // Read raw email from stdin
   const chunks = [];
   for await (const chunk of process.stdin) chunks.push(chunk);
   const raw = Buffer.concat(chunks);

   // Duplicate detection via MD5 of raw message
   const md5 = createHash('md5').update(raw).digest('hex');
   const logFile = path.join(LOG_DIR, `${md5}.log`);
   if (existsSync(logFile)) {
      INFO(`Mail ${md5} already processed — skipping`);
      return;
   }

   // Parse
   const parsed = await simpleParser(raw);
   const fromAddr  = parsed.from?.value?.[0]?.address ?? '';
   const subject   = parsed.subject ?? '(no subject)';
   const text      = parsed.text  ?? '';
   const html      = parsed.html  ?? '';

   INFO(`From: ${fromAddr}  Subject: ${subject}`);

   const domain = config.thisDomain;
   if (!domain) { ERROR('thisDomain not configured — cannot route'); return; }

   // Collect all local addresses from To + CC
   const allAddrs = [
      ...(parsed.to?.value  ?? []),
      ...(parsed.cc?.value  ?? []),
   ].map(a => a.address).filter(Boolean);

   const localAddrs = allAddrs
      .filter(a => a.toLowerCase().endsWith('@' + domain.toLowerCase()))
      .map(a => a.split('@')[0].toLowerCase());

   DEBUG(`Local recipients: ${localAddrs.join(', ')}`);

   // Resolve all recipients (deduped)
   const recipients = new Set();
   for (const local of localAddrs) {
      const list = await resolveRecipients(local, fromAddr);
      for (const r of list) recipients.add(r);
   }

   INFO(`Forwarding to ${recipients.size} recipients`);

   // Send
   for (const to of recipients) {
      try {
         await sendMail({ to, subject, from: fromAddr, replyTo: fromAddr, text, html });
      } catch (err) {
         ERROR(`Failed to send to ${to}: ${err.message}`);
      }
   }

   // Mark as processed
   writeFileSync(logFile, `${ts()} from=${fromAddr} recipients=${[...recipients].join(',')}\n`);
}

main()
   .catch(err => { ERROR(err.stack ?? err.message); process.exit(1); })
   .finally(() => pool.end());
