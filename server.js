import { readdir } from 'node:fs/promises';
import { loadTexts } from './lib/texts.js';
import { loadProcessorPrivs } from './lib/processorPrivs.js';
import { msg, error } from './lib/log.js';
import { PORT, getSession, ajaxGate } from './lib/http.js';
import { app } from './lib/app.js';

// Routes of infoserver-base (routes/ is a symlink like lib/); each file registers on import
import './routes/auth.js';
import './routes/pages.js';
import './routes/shares.js';
import './routes/multishow.js';
import './routes/wopi.js';
import './routes/files.js';
import './routes/pdf.js';
import './routes/tasks.js';
import './routes/ajax.js';
import './routes/static.js';

// ── Module routes ─────────────────────────────────────────────────────────────
// Installed modules link their route files into lib/routes/ (see the module's
// install.sh and module.json "routes"); without modules the folder is empty.
// Each file exports default (app, helpers) and registers its routes.
for (const file of (await readdir(new URL('./lib/routes/', import.meta.url)).catch(() => []))
                     .filter(f => f.endsWith('.js')).sort()) {
   const mod = await import(`./lib/routes/${file}`);
   await mod.default(app, { ajaxGate, getSession });
   msg(`module routes: ${file}`);
}

// ── Start ─────────────────────────────────────────────────────────────────────
await loadTexts();
await loadProcessorPrivs();
try {
   // Nur Loopback — Apache proxyt ohnehin über 127.0.0.1 (siehe ProxyPass-
   // Konfiguration), damit ist der Node-Prozess nicht mehr allein von der
   // Firewall abhängig, um von außen unerreichbar zu sein.
   await app.listen({ port: PORT, host: '127.0.0.1' });
   msg(`infoserver-node listening on port ${PORT}`);
} catch (err) {
   error(err);
   process.exit(1);
}
