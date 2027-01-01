// Jokainen toisesta tiedostosta käytetty nimi on tuotu: puuttuva tuonti kaataa koodin vasta, kun rivi ajetaan (esim. editorin tilarivi)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
const dir = new URL('../scripts/', import.meta.url), files = readdirSync(dir).filter(f => f.endsWith('.mjs'));
const src = Object.fromEntries(files.map(f => [f, readFileSync(new URL(f, dir), 'utf8').replace(/\r/g, '')]));
const names = s => s.split(',').map(x => x.trim().split(/\s+as\s+/)).filter(x => x[0]);
const exported = s => new Set([...[...s.matchAll(/^export\s*\{([^}]*)\}/gm)].flatMap(a => names(a[1]).map(x => x.at(-1))), ...[...s.matchAll(/^export\s+(?:async\s+)?(?:function\*?|class|const|let)\s+([\w$]+)/gm)].map(a => a[1])]);
// Kommentit ja merkkijonot pois; mallimerkkijonojen ${...} -osat jäävät
const bare = s => s.replace(/^[ \t]*\/\*[\s\S]*?\*\//gm, ' ').replace(/(^|[\s;{}(),])\/\/.*$/gm, '$1').replace(/'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"/g, "''");

test('every name used from another script file is imported', () => {
  const all = new Set(files.flatMap(f => [...exported(src[f])])), missing = [];
  for (const f of files) {
    const imported = new Set([...src[f].matchAll(/^import\s*\{([^}]*)\}/gm)].flatMap(a => names(a[1]).map(x => x.at(-1)))), code = bare(src[f].replace(/^import[^;]*;/gm, ''));
    for (const n of all) {
      if (imported.has(n) || !new RegExp(`(?<![\\w$.#])${n.replace(/\$/g, '\\$')}\\s*[(.\\[]`).test(code)) continue;
      const own = new RegExp(`(?:function\\*?|class|const|let|var)\\s+${n}\\b|[,(]\\s*${n}\\s*(?:=>|=[^=>])|^\\s*(?:static\\s+)?(?:async\\s+)?${n}\\s*\\([^()]*\\)\\s*\\{`, 'm');
      if (!own.test(src[f])) missing.push(`${f}: ${n}`);
    }
  }
  assert.deepEqual(missing, []);
});
