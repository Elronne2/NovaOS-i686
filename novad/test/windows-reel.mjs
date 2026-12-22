// À lancer sur un vrai Windows (GitHub Actions) : les vrais PowerShell et netsh répondent-ils comme prévu ?
// Ne change rien à la configuration réseau.
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
const { handle, _test } = createRequire(import.meta.url)('../netcfg.js');
if (process.platform !== 'win32') { console.log('Ignoré : pas sous Windows'); process.exit(0); }
let out;
await handle('/api/net/ifaces', { method: 'GET' }, {}, { send: (_r, code, body) => { out = { code, body }; }, readBody: async () => ({}), DEMO: false });
console.log(JSON.stringify(out, null, 1));
assert.equal(out.code, 200);
const l = Array.isArray(out.body) ? out.body : out.body.ifaces;
assert.ok(l.length >= 1, 'au moins une carte');
assert.ok(l.some(i => i.ipv4.some(a => /^\d+\.\d+\.\d+\.\d+\/\d+$/.test(a))), 'une carte avec une IPv4');
const w = await _test.run('netsh', ['wlan', 'show', 'interfaces']);
console.log('netsh wlan :', w.ok, w.out.slice(0, 200) || w.err.slice(0, 200));
