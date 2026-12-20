// Merge-gate selector (CS-094). Maps the files a change touches to the browser
// specs the gate runs. The full suite runs nightly (.github/workflows/nightly.yml).
//
//   node scripts/select-ci-checks.mjs --base <sha> --head <sha> [--github-output]
//   node scripts/select-ci-checks.mjs --files a.ts,b.ts
//
// Safe by default: any problem working out the change (no base, bad range) selects
// the core set. A path no rule knows also selects the core set. smoke.spec.ts
// always runs. Output is JSON on stdout.
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const E2E = 'tests/e2e/';
export const SMOKE = 'smoke.spec.ts';

// Run when the change is shared or unknown. Small on purpose: not the full suite.
export const CORE = [SMOKE, 'shell.spec.ts', 'auth.spec.ts', 'home.spec.ts'];

// These only run with a store setting; the default projects ignore them.
export const DB_READ_ONLY = ['content-read-cutover.spec.ts'];
export const DB_WRITE_ONLY = ['content-write-cutover.spec.ts', 'future-slots.spec.ts', 'add-posts.spec.ts'];
// Run in the default projects and again against the database store (as nightly does).
export const BOTH_STORES = ['markdown-authority.spec.ts', 'image-pipeline.spec.ts'];
// Need their own servers or projects. Nightly only; the gate cannot run them.
export const NIGHTLY_ONLY = ['sweep.spec.ts', 'sweep-faults.spec.ts', 'content-parity.spec.ts'];

const CONTENT_STORE_SPECS = ['database-switch.spec.ts', 'database-writes.spec.ts', ...DB_READ_ONLY, ...DB_WRITE_ONLY, ...BOTH_STORES];
const REPLIES = ['replies-error-contract.spec.ts', 'replies-reply-journey.spec.ts', 'replies-smoke.spec.ts', 'replies-sources.spec.ts', 'replies-utilities.spec.ts'];

// Paths that need no browser run: docs and tooling notes, or unit-test-only
// changes (the unit suite always runs).
const NO_BROWSER = [
  /^docs\//, /^_build_plan\//, /^\.agents\//, /^\.claude\//, /^image-renderer\/.*\.(md|txt)$/,
  /^[^/]+\.md$/, /^LICENSE/, /^\.gitignore$/, /^\.gitattributes$/, /^\.env\.example$/,
  /^tests\/(unit|replies\/unit|python|integration)\//,
];

// First match wins. `none: true` means no extra browser spec; otherwise `specs`.
// Anything not matched here is "unknown" and selects CORE.
export const RULES = [
  // Test helpers shared by every spec: core, not a guess at which specs use them.
  { re: /^tests\/e2e\/(support|fixtures)\//, specs: CORE },
  { re: /^src\/(components|app\/\(studio\)|app)\/(backlog)\b/, specs: ['backlog.spec.ts', 'posts-library.spec.ts', 'quick-wins.spec.ts', 'payload.spec.ts'] },
  { re: /^src\/application\/(backlog|bank-images)/, specs: ['backlog.spec.ts', 'posts-library.spec.ts'] },
  { re: /^src\/domain\/backlog/, specs: ['backlog.spec.ts', 'posts-library.spec.ts'] },
  { re: /^src\/app\/api\/backlog\//, specs: ['backlog.spec.ts', 'posts-library.spec.ts'] },
  { re: /^src\/(domain\/slot-pattern|application\/slots|app\/api\/schedule\/slots|components\/calendar\/add-slots)/, specs: ['future-slots.spec.ts', 'calendar.spec.ts', 'home-calendar-polish.spec.ts'] },
  { re: /^src\/(components\/calendar|domain\/calendar)/, specs: ['calendar.spec.ts', 'home-calendar-polish.spec.ts', 'workflow-path.spec.ts'] },
  { re: /^src\/components\/home\//, specs: ['home.spec.ts', 'home-calendar-polish.spec.ts', 'workflow-path.spec.ts'] },
  { re: /^src\/app\/\(studio\)\/page\.tsx$/, specs: ['home.spec.ts', 'home-calendar-polish.spec.ts'] },
  { re: /^src\/components\/editor\//, specs: ['editor.spec.ts', 'editor-ux.spec.ts', 'post-versions.spec.ts', 'post-panel-usability.spec.ts', 'post-workspace.spec.ts'] },
  { re: /^src\/application\/(editor|draft-save|post-versions|lineage)\b/, specs: ['editor.spec.ts', 'editor-ux.spec.ts', 'post-versions.spec.ts'] },
  { re: /^src\/(application\/(hooks|english-qa)|domain\/hook)/, specs: ['ai.spec.ts', 'editor.spec.ts'] },
  { re: /^src\/(integrations\/ai\/|application\/ai-prompt|components\/adapt\/)/, specs: ['ai.spec.ts', 'ai-usage.spec.ts'] },
  { re: /^src\/(application\/(ai-usage|reply-ai-usage)|components\/(account-ai-usage|ai-usage)|app\/\(studio\)\/ai-usage|app\/api\/ai-usage|domain\/ai-usage)/, specs: ['ai-usage.spec.ts', 'ai.spec.ts'] },
  { re: /^src\/(components\/add-posts\/|application\/add-posts|domain\/add-posts|app\/\(studio\)\/add\/|app\/api\/add-posts\/)/, specs: ['add-posts.spec.ts', 'review.spec.ts'] },
  { re: /^src\/(components\/posts\/|application\/posts-library|domain\/posts-library|app\/api\/posts\/)/, specs: ['posts-library.spec.ts', 'review.spec.ts', 'lists-nav.spec.ts', 'panel.spec.ts', 'post-panel-usability.spec.ts', 'post-workspace.spec.ts'] },
  { re: /^src\/(components\/review\/|application\/review|app\/\(studio\)\/review|app\/api\/review)/, specs: ['review.spec.ts', 'lists-nav.spec.ts', 'post-panel-usability.spec.ts', 'workflow-path.spec.ts'] },
  { re: /^src\/(components\/schedule\/|application\/(schedule|ready)|app\/\(studio\)\/(schedule|ready)|app\/api\/schedule)/, specs: ['schedule.spec.ts', 'ux-polish.spec.ts'] },
  { re: /^src\/(components\/(published|typefully)\/|application\/typefully|integrations\/typefully|lib\/typefully-route|app\/api\/typefully|app\/\(studio\)\/published)/, specs: ['typefully.spec.ts', 'database-writes.spec.ts', 'workflow-path.spec.ts'] },
  { re: /^src\/(components\/reconcile\/|application\/reconcile|app\/\(studio\)\/reconcile)/, specs: ['database-writes.spec.ts', 'database-switch.spec.ts', 'content-parity-sheet.spec.ts', 'lists-nav.spec.ts', 'workflow-path.spec.ts'] },
  { re: /^src\/(components\/visuals\/|application\/(visuals|image-need|image-options|image-pipeline|assets)|app\/\(studio\)\/visuals|app\/api\/images|integrations\/image-renderer)|^(image-renderer|api)\//, specs: ['visuals.spec.ts', 'sketch-options.spec.ts', 'image-pipeline.spec.ts', 'post-workspace.spec.ts'] },
  { re: /^src\/components\/(image-transfer|panel\/image-section)/, specs: ['image-transfer.spec.ts', 'image-pipeline.spec.ts'] },
  { re: /^src\/components\/panel\//, specs: ['panel.spec.ts', 'panel-polish.spec.ts', 'sketch-options.spec.ts', 'post-panel-usability.spec.ts', 'post-workspace.spec.ts'] },
  { re: /^src\/(application\/panel|app\/api\/panel)/, specs: ['panel.spec.ts', 'panel-polish.spec.ts', 'post-panel-usability.spec.ts', 'post-workspace.spec.ts'] },
  { re: /^src\/(app\/\(studio\)\/replies|app\/api\/replies|replies)\//, specs: REPLIES },
  { re: /^src\/(lib\/auth\/|components\/auth\/|app\/login\/|app\/actions\/auth|app\/api\/(auth|me|test-auth)\/|proxy\.ts$)/, specs: ['auth.spec.ts', 'shell.spec.ts'] },
  { re: /^src\/(components\/(app-shell|shell-|nav-|navigation-counts|page-header|state-view|status|capability-banner|route-loading|toaster|modal-dialog|shortcuts-help|keyboard|filter-bar|list-meta|inline-result|conflict-dialog|leave-confirm|recovery-panel|guarded-link|source-link|pillar-tag|platform-logos|button-styles|dirty-store|use-dirty-guard|index)|application\/(navigation-counts|queue-summary|capabilities)|app\/api\/navigation-counts|app\/api\/health|app\/\(studio\)\/(layout|error|loading)\.tsx$)/, specs: ['shell.spec.ts', 'shell-foundation.spec.ts', 'navigation-counts.spec.ts', 'states.spec.ts', 'quick-wins.spec.ts', 'lists-nav.spec.ts'] },
  { re: /^src\/app\/(globals\.css|fonts\.ts|layout\.tsx|fonts\/)/, specs: [...CORE, 'fonts.spec.ts', 'a11y.spec.ts', 'zz-screens.spec.ts'] },
  // Content store, Drive/Sheet/Supabase adapters and import/export: both store modes.
  { re: /^src\/(application\/(content-|cutover|live-content|database-only|markdown-|sheet-|backup|bank|board|cutover)|integrations\/(google|supabase)\/|lib\/(content-maintenance|sheet-mirror-operation|weekly-backup)|app\/api\/(library|markdown-import|ops|board))/, specs: CONTENT_STORE_SPECS },
  // Sources of truth for the whole app: core set, not the full suite.
  { re: /^(src\/(lib|application|domain|fixtures|integrations|app)\/|src\/[^/]+\.(ts|tsx)$)/, specs: CORE },
  { re: /^(playwright\.config\.ts|package(-lock)?\.json|\.github\/workflows\/|scripts\/(e2e-servers|select-ci-checks)\.mjs|next\.config\.ts|tsconfig\.json|postcss\.config\.mjs|eslint\.config\.mjs|\.nvmrc|vitest\.config\.ts|tests\/(setup|support)\/)/, specs: CORE },
  { re: /^scripts\//, specs: [SMOKE] },
];

const inList = (list, spec) => list.includes(spec);

/** Place one spec in the store groups it can run under. */
function place(spec, groups) {
  if (inList(NIGHTLY_ONLY, spec)) { groups.nightlyOnly.add(spec); return; }
  if (inList(DB_READ_ONLY, spec)) { groups.dbRead.add(spec); return; }
  if (inList(DB_WRITE_ONLY, spec)) { groups.db.add(spec); return; }
  groups.default.add(spec);
  if (inList(BOTH_STORES, spec)) groups.db.add(spec);
}

/**
 * @param {string[]} changed repo-relative paths with forward slashes
 * @param {{ knownSpecs?: string[] }} [options] spec file names that exist now;
 *   a changed spec that was deleted is dropped. Omit to trust the paths.
 */
export function selectChecks(changed, options = {}) {
  const { knownSpecs } = options;
  const paths = [...new Set(changed.map((p) => p.trim().replace(/\\/g, '/').replace(/^\.\//, '')).filter(Boolean))];
  const groups = { default: new Set([SMOKE]), dbRead: new Set(), db: new Set(), nightlyOnly: new Set() };
  const reasons = [];
  const unknown = [];

  for (const path of paths) {
    const own = path.startsWith(E2E) && path.endsWith('.spec.ts') && !path.slice(E2E.length).includes('/') ? path.slice(E2E.length) : null;
    if (own) {
      if (knownSpecs && !knownSpecs.includes(own)) { reasons.push(`${path}: deleted spec, nothing to run`); continue; }
      place(own, groups);
      reasons.push(`${path}: spec runs itself`);
      continue;
    }
    if (NO_BROWSER.some((re) => re.test(path))) { reasons.push(`${path}: no extra browser spec`); continue; }
    const rule = RULES.find((r) => r.re.test(path));
    if (!rule) {
      unknown.push(path);
      for (const spec of CORE) place(spec, groups);
      reasons.push(`${path}: unknown path, core set`);
      continue;
    }
    for (const spec of rule.specs) {
      if (!knownSpecs || knownSpecs.includes(spec)) place(spec, groups);
    }
    reasons.push(`${path}: ${rule.specs.join(', ')}`);
  }

  const extra = [...groups.default].filter((s) => s !== SMOKE).length > 0 || groups.dbRead.size > 0 || groups.db.size > 0;
  return {
    // One width when only smoke runs; both widths once a spec is mapped.
    projects: extra ? ['w1280', 'w375'] : ['w1280'],
    default: [...groups.default].sort(),
    dbRead: [...groups.dbRead].sort(),
    db: [...groups.db].sort(),
    nightlyOnly: [...groups.nightlyOnly].sort(),
    unknown,
    reasons,
  };
}

/** Core set for a change we could not read. Never narrower than CORE. */
export function selectFallback(reason) {
  const result = selectChecks(['playwright.config.ts']);
  return { ...result, reasons: [`fallback: ${reason}`] };
}

function specFiles(root = '.') {
  const dir = `${root}/${E2E}`;
  return existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.spec.ts')) : [];
}

function git(args) {
  return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

/** Changed paths between two commits, or null when the range cannot be read. */
export function changedFiles(base, head) {
  if (!base || !head || /^0+$/.test(base)) return null;
  try {
    git(['cat-file', '-e', `${base}^{commit}`]);
    git(['cat-file', '-e', `${head}^{commit}`]);
    return git(['diff', '--name-only', '--no-renames', base, head]).split('\n').filter(Boolean);
  } catch {
    return null;
  }
}

function main(argv) {
  const arg = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
  let result;
  const files = arg('--files');
  if (files !== undefined) {
    result = selectChecks(files.split(','), { knownSpecs: specFiles() });
  } else {
    const changed = changedFiles(arg('--base'), arg('--head'));
    result = changed === null
      ? selectFallback('could not read the change range')
      : selectChecks(changed, { knownSpecs: specFiles() });
  }
  const json = JSON.stringify(result, null, 2);
  process.stdout.write(`${json}\n`);
  if (argv.includes('--github-output') && process.env.GITHUB_OUTPUT) {
    // Space-separated spec lists; spec names are repo-controlled and have no spaces.
    const line = (key, value) => `${key}=${value}\n`;
    appendFileSync(process.env.GITHUB_OUTPUT, [
      line('projects', result.projects.map((p) => `--project=${p}`).join(' ')),
      line('default', result.default.map((s) => `${E2E}${s}`).join(' ')),
      line('db_read', result.dbRead.map((s) => `${E2E}${s}`).join(' ')),
      line('db', result.db.map((s) => `${E2E}${s}`).join(' ')),
      line('nightly_only', result.nightlyOnly.join(' ')),
    ].join(''));
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main(process.argv.slice(2));
