import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import ts from 'typescript';
import React from 'react';
import * as commercialApi from '../src/utils/commercialApi.ts';

const require = createRequire(import.meta.url);
const tsModuleCache = new Map();

function loadTsModule(relativePath, overrides = {}) {
  const filePath = path.resolve(path.dirname(new URL(import.meta.url).pathname), relativePath);
  let compiled = tsModuleCache.get(filePath);
  if (!compiled) {
    const source = fs.readFileSync(filePath, 'utf8');
    compiled = ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
      fileName: filePath,
    }).outputText;
    tsModuleCache.set(filePath, compiled);
  }
  const mod = { exports: {} };
  const localRequire = id => {
    if (Object.hasOwn(overrides, id)) return overrides[id];
    if (id.startsWith('.')) {
      const target = path.resolve(path.dirname(filePath), id);
      const hit = ['', '.ts', '.tsx', '.mjs', '.js'].map(ext => `${target}${ext}`).find(candidate => fs.existsSync(candidate) && fs.statSync(candidate).isFile());
      if (hit && (hit.endsWith('.ts') || hit.endsWith('.tsx'))) {
        return loadTsModule(path.relative(path.dirname(new URL(import.meta.url).pathname), hit), overrides);
      }
      if (hit) return require(hit);
    }
    return require(id);
  };
  new Function('module', 'exports', 'require', '__filename', '__dirname', compiled)(mod, mod.exports, localRequire, filePath, path.dirname(filePath));
  return mod.exports;
}

function setGlobal(t, name, value) {
  const had = Object.hasOwn(globalThis, name);
  const prev = globalThis[name];
  globalThis[name] = value;
  t.after(() => {
    if (had) globalThis[name] = prev;
    else delete globalThis[name];
  });
}

function componentHarness(relativePath, exportName, overrides = {}) {
  const hooks = [];
  let cursor = 0;
  let pendingEffects = [];
  const hookReact = {
    ...React,
    useState(initial) {
      const index = cursor++;
      hooks[index] ??= { value: typeof initial === 'function' ? initial() : initial };
      return [hooks[index].value, value => {
        hooks[index].value = typeof value === 'function' ? value(hooks[index].value) : value;
      }];
    },
    useRef(initial) {
      const index = cursor++;
      hooks[index] ??= { value: { current: initial } };
      return hooks[index].value;
    },
    useMemo(callback) { return callback(); },
    useCallback(callback) { return callback; },
    useSyncExternalStore(_sub, getSnapshot) { return getSnapshot(); },
    useEffect(callback, dependencies) {
      const index = cursor++;
      const previous = hooks[index];
      if (!previous || dependencies.some((value, position) => !Object.is(value, previous.dependencies[position]))) {
        pendingEffects.push(() => {
          previous?.cleanup?.();
          hooks[index] = { dependencies, cleanup: callback() };
        });
      }
    },
  };
  const Component = loadTsModule(relativePath, { react: hookReact, 'canvas-confetti': () => {}, ...overrides })[exportName];
  return {
    render(props) {
      cursor = 0;
      pendingEffects = [];
      const tree = Component(props);
      pendingEffects.forEach(effect => effect());
      return tree;
    },
    unmount() { hooks.forEach(hook => hook.cleanup?.()); },
  };
}

function elementsIn(tree) {
  if (Array.isArray(tree)) return tree.flatMap(elementsIn);
  if (!React.isValidElement(tree)) return [];
  return [tree, ...elementsIn(tree.props.children)];
}

function elementText(tree) {
  if (Array.isArray(tree)) return tree.map(elementText).join('');
  if (React.isValidElement(tree)) return elementText(tree.props.children);
  return typeof tree === 'string' || typeof tree === 'number' ? String(tree) : '';
}

function buttonIn(tree, name) {
  const button = elementsIn(tree).find(element => element.type === 'button' && elementText(element).includes(name));
  assert.ok(button, `Missing button: ${name}`);
  return button;
}

test('UserAuthModal shows loading state instead of unavailable warning before authConfig resolves', async t => {
  let harness;
  t.after(() => harness?.unmount());
  setGlobal(t, 'window', Object.assign(new EventTarget(), { location: { href: 'https://360panoramaviewer.com/', origin: 'https://360panoramaviewer.com', pathname: '/', search: '', hostname: '360panoramaviewer.com' } }));
  setGlobal(t, 'localStorage', { getItem: () => null, setItem() {}, removeItem() {} });
  setGlobal(t, 'document', { activeElement: null, documentElement: { lang: 'en' } });
  let resolveConfig;
  harness = componentHarness('../src/components/commercial/UserAuthModal.tsx', 'UserAuthModal', {
    '../../utils/commercialApi': {
      ...commercialApi,
      fetchAuthConfiguration: () => new Promise(resolve => { resolveConfig = resolve; }),
    },
    './VerificationChallenge': { VerificationChallenge: () => null },
  });

  let tree = harness.render({
    isOpen: true,
    onClose() {},
    onOpenWorks() {},
    currentUser: { id: 'usr_guest', email: 'guest@360panoramaviewer.com', name: 'Guest', plan: 'free', creditsBalance: 0, creditsTotal: 0, status: 'active', joinedAt: '2026-12-01', lastActiveAt: 'now', apiCallsCount: 0 },
    onAuthSuccess() {},
    initialMode: 'register',
  });
  const textWhileLoading = elementText(tree);
  assert.ok(textWhileLoading.includes('Checking verification availability...'));
  assert.ok(!textWhileLoading.includes('Account verification is temporarily unavailable. Please try again later.'));

  resolveConfig({ registrationAvailable: true, turnstileSiteKey: 'site-key', googleAuthEnabled: true });
  await new Promise(resolve => setTimeout(resolve, 0));
  tree = harness.render({
    isOpen: true,
    onClose() {},
    onOpenWorks() {},
    currentUser: { id: 'usr_guest', email: 'guest@360panoramaviewer.com', name: 'Guest', plan: 'free', creditsBalance: 0, creditsTotal: 0, status: 'active', joinedAt: '2026-12-01', lastActiveAt: 'now', apiCallsCount: 0 },
    onAuthSuccess() {},
    initialMode: 'register',
  });
  const textAfterLoad = elementText(tree);
  assert.ok(textAfterLoad.includes('Continue with Google'));
  assert.ok(textAfterLoad.includes('Instant 4 starter credits'));
});

test('GeneratorTab requires registration instead of anonymous 1K preview and keeps 2K/4K unlocked', async t => {
  let harness;
  t.after(() => harness?.unmount());
  const authEvents = [];
  const win = Object.assign(new EventTarget(), {
    location: { href: 'https://360panoramaviewer.com/', origin: 'https://360panoramaviewer.com', pathname: '/', search: '', hostname: '360panoramaviewer.com' },
  });
  win.addEventListener('panorama-open-auth', e => authEvents.push(e.detail));
  setGlobal(t, 'window', win);
  setGlobal(t, 'localStorage', { getItem: () => null });
  setGlobal(t, 'document', { documentElement: { lang: 'en' }, getElementById: () => ({ focus() {}, scrollIntoView() {} }) });
  const stored = new Map();
  setGlobal(t, 'sessionStorage', { getItem: k => stored.get(k) ?? null, setItem: (k, v) => stored.set(k, v), removeItem: k => stored.delete(k) });

  const stubComponents = Object.fromEntries([
    'ShowcaseGallery', 'FeatureMatrix', 'HowItWorksSteps', 'IntegrationBadges',
    'CommercialFaq', 'PhotoToVideoModal', 'EmbedModal', 'MyWorks', 'UpgradePrompt',
  ].map(name => [`./commercial/${name}`, { [name]: () => null }]));

  harness = componentHarness('../src/components/GeneratorTab.tsx', 'GeneratorTab', {
    ...stubComponents,
    './commercial/SharePanorama': { SharePanoramaModal: () => null },
    './SphereViewer': { SphereViewer: 'sphere-preview' },
    './HeroPanorama': { HeroPanorama: 'hero-panorama' },
    '../assets/coastal-cover.webp': '/coastal-cover.webp',
    '../utils/hdrExporter': {},
    '../utils/geminiClient': { buildPanoramaPrompt: p => p },
    '../utils/xmpInjector': {},
    '../utils/seamHealer': {},
    '../utils/panoramaProcessor': {},
    '../utils/adminStorage': { getCurrentUser: () => ({ id: 'usr_guest' }), getModelExecutionPipeline: () => ({ endpoints: [] }) },
    '../utils/poleRepair': {},
    '../utils/seamInpaint': {},
    '../utils/commercialApi': commercialApi,
  });

  const props = {
    isActive: true,
    isWorksOpen: false,
    onWorksOpenChange() {},
    getPanoramaOwner: () => null,
    currentUser: { id: 'usr_guest', email: 'guest@360panoramaviewer.com', name: 'Guest', plan: 'free', creditsBalance: 0, creditsTotal: 0, status: 'active', joinedAt: '2026-12-01', lastActiveAt: 'now', apiCallsCount: 0 },
    billingConfig: { freeMonthlyCredits: 4, creditCostPer1K: 1, creditCostPer2K: 2, creditCostPer4K: 4 },
    currentPanoramaUrl: '/coastal-cover.webp',
    externalPrompt: 'A calm alpine meadow',
    onUserChange() {},
    onPanoramaChange(url) { props.currentPanoramaUrl = url; },
    onNavigateTab() {},
  };

  const tree = harness.render(props);
  assert.ok(!elementText(tree).includes('Try 1 Free 1K Preview'));
  assert.equal(buttonIn(tree, '4K').props.disabled, false);

  await buttonIn(tree, 'Generate (').props.onClick();
  assert.equal(authEvents.length, 1);
  assert.equal(authEvents[0].mode, 'register');
  assert.equal(JSON.parse(stored.get('panorama_pending_draft')).prompt, 'A calm alpine meadow');
});

test('GlobeTab top viewport toolbar exposes AI Planet Texture CTA', t => {
  let harness;
  t.after(() => harness?.unmount());
  setGlobal(t, 'window', Object.assign(new EventTarget(), { location: { href: 'https://360panoramaviewer.com/photo-to-globe/', origin: 'https://360panoramaviewer.com', pathname: '/photo-to-globe/', search: '', hostname: '360panoramaviewer.com' } }));
  setGlobal(t, 'document', { documentElement: { lang: 'en' } });
  const launched = [];
  harness = componentHarness('../src/components/GlobeTab.tsx', 'GlobeTab', {
    './GlobeViewer': { GlobeViewer: () => null },
    '../utils/globePresets': { createFantasyMapPresetUrl: () => '', createWorldMapPresetUrl: () => '' },
  });
  const tree = harness.render({
    currentPanoramaUrl: '/coastal-cover.webp',
    onNavigateTab() {},
    onLaunchStudio: p => launched.push(p),
  });
  buttonIn(tree, 'Generate AI 2:1 Planet Texture').props.onClick();
  assert.equal(launched.length, 1);
  assert.match(launched[0], /equirectangular/i);
});

test('UpgradePrompt renders contextual export unlock copy and GeneratorTab gates pro exports cleanly', t => {
  let harness;
  t.after(() => harness?.unmount());
  setGlobal(t, 'window', Object.assign(new EventTarget(), { location: { href: 'https://360panoramaviewer.com/', origin: 'https://360panoramaviewer.com', pathname: '/', search: '', hostname: '360panoramaviewer.com' } }));
  setGlobal(t, 'document', { documentElement: { lang: 'en' } });
  harness = componentHarness('../src/components/commercial/UpgradePrompt.tsx', 'UpgradePrompt');
  const attach = tree => { if (tree) tree.props.ref.current = { open: false, showModal() { this.open = true; }, close() { this.open = false; } }; };

  const gatedTree = harness.render({
    isOpen: true,
    onClose() {},
    costPer2K: 2,
    upgradeFeature: 'Radiance .HDR Export',
    onBuyPack() {},
    onSubscribe() {},
    onSeePlans() {},
  }, attach);
  assert.match(elementText(gatedTree), /Unlock Radiance \.HDR Export/);
  assert.match(elementText(gatedTree), /Credits never expire/);

  const exhaustedTree = harness.render({
    isOpen: true,
    onClose() {},
    costPer2K: 2,
    upgradeFeature: null,
    onBuyPack() {},
    onSubscribe() {},
    onSeePlans() {},
  }, attach);
  assert.match(elementText(exhaustedTree), /You're out of credits\./);

  const generatorSource = fs.readFileSync(new URL('../src/components/GeneratorTab.tsx', import.meta.url), 'utf8');
  assert.match(generatorSource, /requirePaidExport\('Radiance \.HDR Export'\)/);
  assert.match(generatorSource, /requirePaidExport\('VR PhotoSphere JPG'\)/);
  assert.match(generatorSource, /requirePaidExport\('4K Ultra-HD Generation'\)/);
  assert.match(generatorSource, /Unlock from \$4\.99 or Pro/);
  assert.match(generatorSource, /You have \{credits\} free credits ready/);

  const viewerSource = fs.readFileSync(new URL('../src/components/ViewerTab.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(viewerSource, /hasPaidAccess=\{true\}/);
  assert.match(viewerSource, /hasPaidAccess=\{canExportGamePack\}/);

  const videoModalSource = fs.readFileSync(new URL('../src/components/commercial/PhotoToVideoModal.tsx', import.meta.url), 'utf8');
  assert.match(videoModalSource, /watermark:\s*checkPaidAccess\(\)\s*\?\s*undefined/);

  const appSource = fs.readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  assert.match(appSource, /panorama_pending_auth_intent/);

  const authModalSource = fs.readFileSync(new URL('../src/components/commercial/UserAuthModal.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(authModalSource, /You approve payment on PayPal after signing in/);
});

test('GeneratorTab honors hasPurchased=false even when free user has grandfathered credits > freeMonthlyCredits', t => {
  let harness;
  t.after(() => harness?.unmount());
  const stored = new Map();
  setGlobal(t, 'localStorage', { getItem: k => stored.get(k) ?? null, setItem: (k, v) => stored.set(k, String(v)), removeItem: k => stored.delete(k) });
  setGlobal(t, 'sessionStorage', { getItem: () => null, setItem() {}, removeItem() {} });
  setGlobal(t, 'window', Object.assign(new EventTarget(), { location: { href: 'https://360panoramaviewer.com/', origin: 'https://360panoramaviewer.com', pathname: '/', search: '', hostname: '360panoramaviewer.com' }, scrollY: 0, scrollTo() {} }));
  setGlobal(t, 'document', { documentElement: { lang: 'en' } });

  const stubComponents = Object.fromEntries([
    'ShowcaseGallery', 'FeatureMatrix', 'HowItWorksSteps', 'IntegrationBadges',
    'CommercialFaq', 'PhotoToVideoModal', 'EmbedModal', 'MyWorks',
  ].map(name => [`./commercial/${name}`, { [name]: () => null }]));
  const UpgradePromptStub = () => null;
  const findByType = (node, targetType) => {
    if (!node || typeof node !== 'object') return null;
    if (Array.isArray(node)) {
      for (const item of node) {
        const hit = findByType(item, targetType);
        if (hit) return hit;
      }
      return null;
    }
    if (node.type === targetType) return node;
    return node.props ? findByType(node.props.children, targetType) : null;
  };

  harness = componentHarness('../src/components/GeneratorTab.tsx', 'GeneratorTab', {
    ...stubComponents,
    './commercial/UpgradePrompt': {
      UpgradePrompt: UpgradePromptStub,
    },
    './commercial/SharePanorama': { SharePanoramaModal: () => null },
    './SphereViewer': { SphereViewer: 'sphere-preview' },
    './HeroPanorama': { HeroPanorama: 'hero-panorama' },
    '../assets/coastal-cover.webp': '/coastal-cover.webp',
    '../utils/hdrExporter': {},
    '../utils/geminiClient': { buildPanoramaPrompt: p => p },
    '../utils/xmpInjector': {},
    '../utils/seamHealer': {},
    '../utils/panoramaProcessor': {},
    '../utils/adminStorage': { getCurrentUser: () => ({ id: 'usr_legacy' }), getModelExecutionPipeline: () => ({ endpoints: [] }) },
    '../utils/poleRepair': {},
    '../utils/seamInpaint': {},
    '../utils/commercialApi': {
      submitServerGeneration: async () => ({}),
      fetchServerGenerationJob: async () => ({}),
      saveServerWork: async () => ({}),
      createShareLink: async () => ({}),
      refundCreditOnQualityFailure: async () => ({}),
    },
  });

  const baseProps = {
    isActive: true,
    isWorksOpen: false,
    onWorksOpenChange() {},
    getPanoramaOwner: () => null,
    billingConfig: { freeMonthlyCredits: 3, creditCostPer1K: 1, creditCostPer2K: 2, creditCostPer4K: 4 },
    currentPanoramaUrl: '/coastal-cover.webp',
    onUserChange() {},
    onPanoramaChange() {},
    onNavigateTab() {},
  };

  const unpaidTree = harness.render({
    ...baseProps,
    currentUser: { id: 'usr_legacy', email: 'old@example.com', name: 'Old', plan: 'free', creditsBalance: 4, creditsTotal: 4, hasPurchased: false, emailVerified: true, status: 'active', joinedAt: '2026-10-01', lastActiveAt: 'now', apiCallsCount: 1 },
  });
  assert.equal(findByType(unpaidTree, UpgradePromptStub).props.hasPurchasedBefore, false);
  assert.match(elementText(buttonIn(unpaidTree, '4K')), /PRO/);

  const paidTree = harness.render({
    ...baseProps,
    currentUser: { id: 'usr_legacy', email: 'old@example.com', name: 'Old', plan: 'free', creditsBalance: 29, creditsTotal: 29, hasPurchased: true, emailVerified: true, status: 'active', joinedAt: '2026-10-01', lastActiveAt: 'now', apiCallsCount: 1 },
  });
  assert.equal(findByType(paidTree, UpgradePromptStub).props.hasPurchasedBefore, true);
  assert.doesNotMatch(elementText(buttonIn(paidTree, '4K')), /PRO/);

  // 1-credit free user on default 2K sees the one-click Switch to 1K helper instead of deadlocking
  const oneCreditTree = harness.render({
    ...baseProps,
    currentUser: { id: 'usr_one', email: 'one@example.com', name: 'One', plan: 'free', creditsBalance: 1, creditsTotal: 3, hasPurchased: false, emailVerified: true, status: 'active', joinedAt: '2026-12-20', lastActiveAt: 'now', apiCallsCount: 1 },
  });
  assert.match(elementText(oneCreditTree), /1 credit left — switch to 1K/);
  buttonIn(oneCreditTree, 'Use 1K').props.onClick();
  const afterSwitchTree = harness.render({
    ...baseProps,
    currentUser: { id: 'usr_one', email: 'one@example.com', name: 'One', plan: 'free', creditsBalance: 1, creditsTotal: 3, hasPurchased: false, emailVerified: true, status: 'active', joinedAt: '2026-12-20', lastActiveAt: 'now', apiCallsCount: 1 },
  });
  assert.doesNotMatch(elementText(afterSwitchTree), /1 credit left — switch to 1K/);
});

test('PhotoToVideoModal denies 4K access to free user with 30 gifted credits (hasPurchased=false) and grants paid users', t => {
  let harness;
  t.after(() => harness?.unmount());
  const upgradeEvents = [];
  const win = Object.assign(new EventTarget(), {
    location: { href: 'https://360panoramaviewer.com/360-panorama-viewer/', origin: 'https://360panoramaviewer.com', pathname: '/360-panorama-viewer/', search: '', hostname: '360panoramaviewer.com' },
  });
  win.addEventListener('panorama-open-upgrade', e => upgradeEvents.push(e.detail));
  setGlobal(t, 'window', win);
  setGlobal(t, 'document', { documentElement: { lang: 'en' } });

  let activeUser = { id: 'usr_bonus', plan: 'free', hasPurchased: false, creditsTotal: 30, creditsBalance: 30 };
  harness = componentHarness('../src/components/commercial/PhotoToVideoModal.tsx', 'PhotoToVideoModal', {
    '../../utils/adminStorage': { getCurrentUser: () => activeUser },
    '../../utils/analytics': { track: () => {} },
  });

  const giftedFreeTree = harness.render({
    isOpen: true,
    onClose() {},
    currentPanoramaUrl: 'https://360panoramaviewer.com/demo.jpg',
    hasPaidAccess: false,
  });
  buttonIn(giftedFreeTree, '4K').props.onClick();
  assert.equal(upgradeEvents.length, 1, 'Free user with hasPurchased=false and 30 gifted credits must NOT unlock 4K video');

  activeUser = { id: 'usr_paid', plan: 'free', hasPurchased: true, creditsTotal: 25, creditsBalance: 25 };
  const paidPackTree = harness.render({
    isOpen: true,
    onClose() {},
    currentPanoramaUrl: 'https://360panoramaviewer.com/demo.jpg',
    hasPaidAccess: false,
  });
  buttonIn(paidPackTree, '4K').props.onClick();
  assert.equal(upgradeEvents.length, 1, 'Paid pack user (hasPurchased=true) must unlock 4K video without upgrade prompt');
});
