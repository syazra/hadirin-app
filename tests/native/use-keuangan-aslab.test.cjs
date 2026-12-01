/* global __dirname */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');

const source = fs.readFileSync(
  path.resolve(__dirname, '../../src/hooks/use-keuangan-aslab.ts'),
  'utf8',
);
const code = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS },
}).outputText;

function createHarness() {
  let focused = false;
  let pendingEffects = [];
  let effectSlot;
  const listeners = [];
  const react = {
    useState: (initial) => [initial, () => {}],
    useMemo: (factory) => factory(),
    useEffect: (create, dependencies) => {
      pendingEffects.push({ create, dependencies });
    },
  };
  const imports = {
    react,
    '@react-native-firebase/firestore': {
      collection: (_db, name) => ({ name }),
      onSnapshot: (target) => {
        const listener = { target, unsubscribed: false };
        listeners.push(listener);
        return () => { listener.unsubscribed = true; };
      },
    },
    'expo-router': { useIsFocused: () => focused },
    '@/lib/firebase': {
      isFirebaseAvailable: true,
      getFirebaseServices: () => ({ db: {} }),
    },
    '@/services/denda-service': {
      parsePembayaranDendaDoc: () => ({}),
      parseTagihanDendaDoc: () => ({}),
    },
    '@/utils/periode-waktu': {
      dapatkanRentangPeriodeWib: () => ({ mulaiMs: 0, selesaiMs: 1, label: 'hari' }),
      hitungRingkasanKeuangan: () => ({}),
      termasukDalamPeriodeWib: () => true,
    },
  };
  const exports = {};
  vm.runInNewContext(code, {
    exports,
    require: (name) => {
      assert.ok(name in imports, `Import tidak dimock: ${name}`);
      return imports[name];
    },
  });

  function render() {
    pendingEffects = [];
    exports.useKeuanganAslab({ peran: 'ASLAB', periode: 'HARI' });
    for (const effect of pendingEffects) {
      const previous = effectSlot;
      const berubah = !previous || previous.dependencies.some(
        (value, index) => !Object.is(value, effect.dependencies[index]),
      );
      if (!berubah) continue;
      previous?.cleanup?.();
      effectSlot = {
        dependencies: effect.dependencies,
        cleanup: effect.create(),
      };
    }
  }

  return {
    listeners,
    render,
    setFocused: (value) => { focused = value; },
  };
}

test('keuangan hanya memasang listener saat tab aktif dan membersihkannya saat ditinggalkan', () => {
  const harness = createHarness();

  harness.render();
  assert.equal(harness.listeners.length, 0);

  harness.setFocused(true);
  harness.render();
  assert.deepEqual(
    harness.listeners.map((listener) => listener.target.name),
    ['tagihanDenda', 'pembayaranDenda'],
  );
  assert.equal(harness.listeners.some((listener) => listener.unsubscribed), false);

  harness.setFocused(false);
  harness.render();
  assert.equal(harness.listeners.every((listener) => listener.unsubscribed), true);
});
