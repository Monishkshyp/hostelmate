import fs from 'node:fs';
import path from 'node:path';
import { loadConfig } from './config.ts';
import { openDb, migrate } from './db.ts';
import { seedDemo } from './seed.ts';

const cmd = process.argv[2];
const cfg = loadConfig();
const db = await openDb(cfg);
try {
  if (cmd === 'migrate' || cmd === 'seed') {
    const ran = await migrate(db);
    console.log(ran.length ? `Applied migrations: ${ran.join(', ')}` : 'Database schema up to date');
  }
  if (cmd === 'seed') {
    const { kioskKeys } = await seedDemo(db, cfg.secret, { rotateKiosks: process.argv.includes('--rotate-kiosks') });
    console.log('Fictional demo roster loaded (12 students, 2 security, 2 mess, 1 admin; 2 hostels; 2 kiosks).');
    if (Object.keys(kioskKeys).length) {
      const f = path.join(cfg.dataDir, 'kiosk-keys.json');
      fs.mkdirSync(cfg.dataDir, { recursive: true });
      fs.writeFileSync(f, JSON.stringify(kioskKeys, null, 2), { mode: 0o600 });
      console.log(`Kiosk pairing keys written to ${f} (not in Git). Paste a key once into the Gate page to pair that browser.`);
    } else console.log('Kiosks already exist; keys unchanged (use --rotate-kiosks to issue new ones).');
  }
  if (!['migrate', 'seed'].includes(cmd)) console.log('Usage: cli.ts migrate | seed [--rotate-kiosks]');
} finally { await db.close(); }
