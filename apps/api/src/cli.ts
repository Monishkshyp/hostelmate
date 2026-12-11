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
  if (cmd === 'approve') {
    // Operator tool: allow one staff email that is not a student (for example the transport in-charge).
    const email = (process.argv[3] ?? '').trim().toLowerCase(), role = process.argv[4];
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || role !== 'transport') { console.log('Usage: cli.ts approve <email> transport'); process.exitCode = 1; }
    else {
      await db.query(`INSERT INTO approved_accounts(email, role) VALUES ($1,'transport') ON CONFLICT (email) DO NOTHING`, [email]);
      console.log('Approved the transport in-charge account. They sign up with this email and an emailed code.');
    }
  }
  if (!['migrate', 'seed', 'approve'].includes(cmd)) console.log('Usage: cli.ts migrate | seed [--rotate-kiosks] | approve <email> transport');
} finally { await db.close(); }
