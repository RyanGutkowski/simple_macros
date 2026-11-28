// The server and its command line.
//
//   serve       [--data DIR] [--port 8770] [--web DIR]   run the server
//   add-client  NAME [--data DIR]                          make a token for a new device (shown once)
//   pairing-code [--data DIR]                              one-time code to pair a device (15 min)
//   clients     [--data DIR]                               list paired devices (with ids)
//   remove-client ID|NAME [--data DIR]                     unpair a device (its token stops working)
//   import      FILE [--data DIR] [--dry-run]              import the Android app's JSON export
//   backup      PATH [--data DIR]                          consistent copy of the database

import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { createApp } from './app.ts';
import { checkImport, checkLegacy, convertLegacy } from './import.ts';
import { Store } from './store.ts';
import { TABLES, type Row } from '../core/types.ts';

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    data: { type: 'string', default: process.env.MACROS_DATA ?? 'data' },
    port: { type: 'string', default: '8770' },
    web: { type: 'string' },
    'dry-run': { type: 'boolean', default: false },
  },
});

const [command, arg] = positionals;

function openStore(): Store {
  mkdirSync(values.data!, { recursive: true });
  return new Store(join(values.data!, 'macros.db'));
}

function fail(msg: string): never {
  console.error(msg);
  process.exit(1);
}

switch (command) {
  case 'serve': {
    const store = openStore();
    const app = createApp(store, {
      version: {
        commit: process.env.MACROS_COMMIT ?? '',
        subject: process.env.MACROS_SUBJECT ?? '',
        deployedAt: process.env.MACROS_DEPLOYED_AT ?? '',
        ui: process.env.MACROS_UI ?? 'dev',
      },
    });
    if (values.web) {
      app.use('/*', serveStatic({ root: values.web }));
      app.get('/*', serveStatic({ root: values.web, path: 'index.html' }));
    }
    const port = Number(values.port);
    serve({ fetch: app.fetch, port, hostname: '0.0.0.0' }, () => console.log(`macros server on :${port}, data in ${values.data}`));
    break;
  }
  case 'add-client': {
    if (!arg) fail('usage: add-client NAME');
    const token = openStore().addClient(arg);
    console.log(token);
    break;
  }
  case 'pairing-code': {
    console.log(openStore().pairingCode());
    console.log('Enter it on the device within 15 minutes. It works once.');
    break;
  }
  case 'clients': {
    for (const c of openStore().listClients()) {
      console.log(`${c.id}\t${c.name}\tpaired ${new Date(c.createdAt).toISOString()}\tlast seen ${c.lastSeen ? new Date(c.lastSeen).toISOString() : 'never'}`);
    }
    break;
  }
  case 'remove-client': {
    if (!arg) fail('usage: remove-client ID|NAME (ids from `clients`)');
    const store = openStore();
    const matches = store.listClients().filter((c) => String(c.id) === arg || c.name === arg);
    if (matches.length !== 1) fail(matches.length ? `${matches.length} devices are named "${arg}"; use the id` : `no device ${arg}`);
    store.removeClient(matches[0].id);
    console.log(`removed ${matches[0].id} ${matches[0].name}`);
    break;
  }
  case 'import': {
    if (!arg) fail('usage: import FILE [--dry-run]');
    let exp;
    try {
      exp = checkLegacy(JSON.parse(readFileSync(arg, 'utf8')));
    } catch (e) {
      fail(`can't import ${arg}: ${(e as Error).message}`);
    }
    const rows = convertLegacy(exp);
    let stored: Row[];
    if (values['dry-run']) {
      stored = rows;
      console.log('dry run: nothing written');
    } else {
      const store = openStore();
      const { applied, stale } = store.apply(rows);
      console.log(`wrote ${applied} records (${stale.length} kept because they were changed in the app since)`);
      stored = TABLES.flatMap((t) => store.all(t));
    }
    const count = (table: string) => stored.filter((r) => r.table === table).length;
    console.log(`old export: ${JSON.stringify(exp.counts)}`);
    console.log(`now: ${JSON.stringify(Object.fromEntries(TABLES.map((t) => [t, count(t)])))}`);
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
    const check = checkImport(exp, stored, today);
    console.log(`checked ${check.days} days of totals (diary + recurring): ${check.mismatches.length} differ, largest difference ${check.maxDiff.toExponential(2)}`);
    for (const m of check.mismatches.slice(0, 10)) console.log(`  ${m.day}: old ${JSON.stringify(m.old)} now ${JSON.stringify(m.now)}`);
    if (check.mismatches.length) process.exit(2);
    break;
  }
  case 'backup': {
    if (!arg) fail('usage: backup PATH');
    openStore().backup(arg);
    console.log(`wrote ${arg}`);
    break;
  }
  default:
    fail('commands: serve, pairing-code, add-client NAME, clients, remove-client ID|NAME, import FILE [--dry-run], backup PATH');
}
