const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const sass = require('sass-embedded');
const { __mockInstance: styleDictionaryInstance } = require('../../tokens/style-dictionary');
const {
  buildTokenGraphFromDictionaries,
  compileCoreScss,
  createSourceMapResolver,
  parseCssWithLightningCss,
  detectHardcodedDeclaration,
  analyzeCompiledCss,
  scanComposedComponents,
  crossReferenceTokensAndCss,
  getTokensForComponentPage,
  formatAuditReport,
  auditTokensCommand,
} = require('../analyze-tokens');

jest.mock('sass-embedded', () => ({
  compile: jest.fn(),
  Logger: { silent: {} },
}));
jest.mock('../../tokens/style-dictionary');

describe('analyze-tokens', () => {
  const repoRoot = path.resolve(__dirname, '../..');

  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('buildTokenGraphFromDictionaries', () => {
    it('extracts references, composite refs, modify transforms, and filters utilities/overrides', () => {
      const { tokens, cssVarToPath } = buildTokenGraphFromDictionaries({
        repoRoot,
        tokensByTheme: {
          light: [
            {
              name: 'pgn-color-primary-500',
              path: ['color', 'primary', '500'],
              $value: '#00262B',
              $type: 'color',
              filePath: path.join(repoRoot, 'tokens/src/themes/light/global/color.json'),
              original: { $value: '#00262B', source: '$primary' },
            },
            {
              name: 'pgn-color-nav-dark',
              path: ['color', 'nav', 'dark'],
              $value: '#FFFFFF80',
              $type: 'color',
              modify: [{ type: 'alpha', amount: 0.5 }],
              filePath: path.join(repoRoot, 'tokens/src/themes/light/components/Nav.json'),
              original: { $value: '{color.primary.500}', modify: [{ type: 'alpha', amount: 0.5 }] },
            },
            {
              name: 'pgn-size-nav-tabs-link-border-bottom-width',
              path: ['size', 'nav', 'tabs', 'link', 'border-bottom', 'width'],
              $value: '0.188rem',
              $type: 'dimension',
              filePath: path.join(repoRoot, 'tokens/src/core/components/Nav.json'),
              original: { $value: '.188rem' },
            },
            {
              name: 'pgn-size-nav-tabs-inverse-link-active-border-bottom-width',
              path: ['size', 'nav', 'tabs', 'inverse-link', 'active-border-bottom-width'],
              $value: '0.188rem',
              $type: 'dimension',
              filePath: path.join(repoRoot, 'tokens/src/core/components/Nav.json'),
              original: { $value: '{size.nav.tabs.link.border-bottom.width}' },
            },
            {
              name: 'pgn-color-alert-actions-overrides-button-variants-primary',
              path: ['color', 'alert', 'actions', 'overrides', 'button', 'variants', 'primary'],
              $value: 'brand',
              filePath: path.join(repoRoot, 'tokens/src/themes/light/components/Alert.json'),
              original: { $value: 'brand' },
            },
            {
              name: 'pgn-utilities-0',
              path: ['utilities', '0'],
              $value: {},
              filePath: path.join(repoRoot, 'tokens/src/core/utilities/color.json'),
              original: {},
            },
          ],
        },
      });

      expect(tokens['color.alert.actions.overrides.button.variants.primary']).toBeUndefined();
      expect(tokens['utilities.0']).toBeUndefined();

      const linkWidth = tokens['size.nav.tabs.link.border-bottom.width'];
      expect(linkWidth.cssVar).toBe('--pgn-size-nav-tabs-link-border-bottom-width');
      expect(linkWidth.layer).toBe('core');
      expect(linkWidth.component).toBe('Nav');
      expect(linkWidth.referencedBy).toEqual(['size.nav.tabs.inverse-link.active-border-bottom-width']);

      const navDark = tokens['color.nav.dark'];
      expect(navDark.modify).toEqual([{ type: 'alpha', amount: 0.5 }]);
      expect(navDark.references).toEqual(['color.primary.500']);
      expect(navDark.outputReferences).toBe(false);
      expect(cssVarToPath['--pgn-color-nav-dark']).toBe('color.nav.dark');
    });
  });

  describe('detectHardcodedDeclaration', () => {
    it('flags literal non-zero dimensions and hex colors while ignoring vars and 0px', () => {
      expect(detectHardcodedDeclaration({
        originFile: 'src/Nav/index.scss',
        originLine: 249,
        selector: '.nav-button-group .nav-link',
        prop: 'border',
        value: 'solid 1px var(--pgn-color-nav-tabs-base-border-base)',
        scssComponent: 'Nav',
      })).toEqual({
        component: 'Nav',
        selector: '.nav-button-group .nav-link',
        property: 'border',
        value: 'solid 1px var(--pgn-color-nav-tabs-base-border-base)',
        reason: 'hardcoded-dimension',
        scssOrigin: 'src/Nav/index.scss:249',
      });

      expect(detectHardcodedDeclaration({
        originFile: 'src/Nav/index.scss',
        originLine: 10,
        selector: '.nav-link',
        prop: 'border-width',
        value: '0px',
        scssComponent: 'Nav',
      })).toBeNull();

      expect(detectHardcodedDeclaration({
        originFile: 'src/Nav/index.scss',
        originLine: 12,
        selector: '.nav-link',
        prop: 'border-bottom',
        value: 'var(--pgn-size-nav-tabs-border-width) solid var(--pgn-color-nav-tabs-base-border-base)',
        scssComponent: 'Nav',
      })).toBeNull();
    });
  });

  describe('compileCoreScss', () => {
    it('normalizes file:// sourceMap URLs and provides a working ~ node_modules importer', () => {
      sass.compile.mockReturnValue({
        css: '.nav-tabs { border-bottom: 2px solid red; }',
        sourceMap: {
          version: 3,
          sources: ['file:///repo/src/Nav/index.scss'],
          names: [],
          mappings: 'AAAA',
        },
      });

      const result = compileCoreScss({ repoRoot: '/repo' });
      expect(result.css).toContain('.nav-tabs');
      expect(result.sourceMap.sources).toEqual(['/repo/src/Nav/index.scss']);

      const [, compileOpts] = sass.compile.mock.calls[0];
      const importer = compileOpts.importers[0];
      expect(importer.findFileUrl('./local')).toBeNull();
      const bootstrapUrl = importer.findFileUrl('~bootstrap/scss/_mixins.scss');
      expect(bootstrapUrl).not.toBeNull();
      expect(bootstrapUrl.href.startsWith('file://')).toBe(true);
    });
  });

  describe('createSourceMapResolver', () => {
    it('decodes multi-line VLQ mappings, column offsets, file:// URLs, and falls back when unmapped', () => {
      const resolve = createSourceMapResolver(
        {
          version: 3,
          sources: ['file:///repo/src/Button/index.scss', 'src/Nav/_mixins.scss'],
          names: [],
          mappings: 'AASA,UACA;ECLE',
        },
        '/repo/styles/scss/core/core.scss',
        '/repo',
      );

      expect(resolve(1, 1)).toEqual({ originFile: 'src/Button/index.scss', originLine: 10 });
      expect(resolve(1, 12)).toEqual({ originFile: 'src/Button/index.scss', originLine: 11 });
      expect(resolve(2, 3)).toEqual({ originFile: 'src/Nav/_mixins.scss', originLine: 6 });
      expect(resolve(9, 1)).toEqual({ originFile: 'styles/scss/core/core.scss', originLine: 9 });

      const fallbackResolve = createSourceMapResolver(null, '/repo/styles/css/core.css', '/repo');
      expect(fallbackResolve(4, 2)).toEqual({ originFile: 'styles/css/core.css', originLine: 4 });
    });
  });

  describe('parseCssWithLightningCss', () => {
    it('extracts declarations with !important/comments stripped, @media/@custom-media, and mixin origins', () => {
      const css = [
        '.btn {',
        '  color: var(--pgn-color-primary) /* note */ !important;',
        '  border-width: 2px;',
        '}',
        '@custom-media --pgn-size-breakpoint-min-width-md (min-width: 768px);',
        '@media (--pgn-size-breakpoint-min-width-md) {',
        '  .btn-sm { padding: 4px; }',
        '}',
      ].join('\n');

      // Line 1 (col 0): src 0 (Button/index.scss), line 9 (1-based 10) => AASA
      // Line 2 (col 2): src 1 (Nav/_mixins.scss), line 4 (1-based 5), col 2 => ECLE
      // Line 3 (col 2): src 0 (Button/index.scss), line 11 (1-based 12), col 2 => EDOA
      // (col +2 -> E, src -1 -> D, line +7 -> O, col 0 -> A)
      const sourceMap = {
        version: 3,
        sources: ['/repo/src/Button/index.scss', '/repo/src/Nav/_mixins.scss'],
        names: [],
        mappings: 'AASA;ECLE;EDOA',
      };

      const parsed = parseCssWithLightningCss(css, {
        filename: '/repo/styles/scss/core/core.scss',
        sourceMap,
        repoRoot: '/repo',
      });

      expect(parsed.styleRules).toHaveLength(2);
      expect(parsed.styleRules[0].selectors).toEqual(['.btn']);
      expect(parsed.styleRules[0].origin).toEqual({ originFile: 'src/Button/index.scss', originLine: 10 });
      expect(parsed.styleRules[0].declarations).toEqual([
        {
          prop: 'color',
          value: 'var(--pgn-color-primary)',
          origin: { originFile: 'src/Nav/_mixins.scss', originLine: 5 },
        },
        {
          prop: 'border-width',
          value: '2px',
          origin: { originFile: 'src/Button/index.scss', originLine: 12 },
        },
      ]);
      expect(parsed.styleRules[1].selectors).toEqual(['.btn-sm']);
      expect(parsed.atRules).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            name: 'custom-media',
            params: '--pgn-size-breakpoint-min-width-md (min-width: 768px)',
          }),
          expect.objectContaining({
            name: 'media',
            params: '(--pgn-size-breakpoint-min-width-md)',
          }),
        ]),
      );
    });
  });

  describe('analyzeCompiledCss & crossReferenceTokensAndCss (Nav/Tabs pattern)', () => {
    it('excludes variables.css :root definitions, resolves mixins & intermediate vars, and flags Nav traps', () => {
      const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'paragon-analyzer-'));
      try {
        fs.mkdirSync(path.join(tmpRoot, 'styles/css/core'), { recursive: true });
        fs.mkdirSync(path.join(tmpRoot, 'styles/css/themes/light'), { recursive: true });
        fs.mkdirSync(path.join(tmpRoot, 'src/Nav'), { recursive: true });
        fs.mkdirSync(path.join(tmpRoot, 'src/Tabs'), { recursive: true });
        fs.mkdirSync(path.join(tmpRoot, 'src/Bubble'), { recursive: true });

        fs.writeFileSync(
          path.join(tmpRoot, 'styles/css/themes/light/abstraction-variables.css'),
          ':root {\n  --pgn-elevation-box-shadow-level-1: 0 2px var(--pgn-elevation-shadow-blur);\n}\n',
        );

        fs.writeFileSync(
          path.join(tmpRoot, 'src/Tabs/index.jsx'),
          'import Bubble from \'../Bubble\';\nexport default function Tabs() { return Bubble; }\n',
        );

        // One CSS declaration per line mapped 1:1 via v3 source map to each origin file
        const coreCssLines = [
          ':root { --pgn-color-unused-token: #123456; }',
          '.nav-tabs { border-bottom: var(--pgn-size-nav-tabs-border-width) solid #ccc; }',
          '.nav-tabs .nav-link.active { border-bottom: var(--pgn-size-nav-tabs-border-width) solid blue; }',
          '.nav-tabs .nav-link.active:focus::before { border: solid var(--pgn-size-nav-tabs-border-width) red; }',
          '.nav-pills .nav-link:focus::before { border: solid var(--pgn-size-nav-tabs-border-width) red; }',
          '.nav-inverse-tabs .nav-link.active { '
            + 'border-bottom: var(--pgn-size-nav-tabs-inverse-link-active-border-bottom-width) solid white; }',
          '.nav-button-group .nav-link { border: solid 1px var(--pgn-size-nav-tabs-border-width); }',
          '.pgn__tabs.nav-tabs { box-shadow: var(--pgn-elevation-box-shadow-level-1); }',
        ];
        const coreCss = `${coreCssLines.join('\n')}\n`;

        // VLQ mapping for each line at column 0:
        // Line 0 -> src 0 (variables.css), line 0
        // Line 1 -> src 1 (Nav/index.scss), line 0 (+1 src, +0 line) => ACAA
        // Line 2 -> src 1 (Nav/index.scss), line 1 (+0 src, +1 line) => AACA
        // Line 3 -> src 2 (Nav/_mixins.scss), line 0 (+1 src, -1 line) => ACDA
        // Line 4 -> src 2 (Nav/_mixins.scss), line 0 (+0 src, +0 line) => AAAA
        // Line 5 -> src 1 (Nav/index.scss), line 2 (-1 src, +2 line) => ADEA
        // Line 6 -> src 1 (Nav/index.scss), line 3 (+0 src, +1 line) => AACA
        // Line 7 -> src 3 (Tabs/index.scss), line 0 (+2 src, -3 line) => AEHA
        const coreSourceMap = {
          version: 3,
          sources: [
            path.join(tmpRoot, 'styles/css/core/variables.css'),
            path.join(tmpRoot, 'src/Nav/index.scss'),
            path.join(tmpRoot, 'src/Nav/_mixins.scss'),
            path.join(tmpRoot, 'src/Tabs/index.scss'),
          ],
          names: [],
          mappings: 'AAAA;ACAA;AACA;ACDA;AAAA;ADEA;AACA;AEHA',
        };

        const { tokens, cssVarToPath } = buildTokenGraphFromDictionaries({
          repoRoot: tmpRoot,
          tokensByTheme: {
            light: [
              {
                name: 'pgn-size-nav-tabs-link-border-bottom-width',
                path: ['size', 'nav', 'tabs', 'link', 'border-bottom', 'width'],
                $value: '0.188rem',
                $type: 'dimension',
                filePath: path.join(tmpRoot, 'tokens/src/core/components/Nav.json'),
                original: { $value: '.188rem' },
              },
              {
                name: 'pgn-size-nav-tabs-inverse-link-active-border-bottom-width',
                path: ['size', 'nav', 'tabs', 'inverse-link', 'active-border-bottom-width'],
                $value: '0.188rem',
                $type: 'dimension',
                filePath: path.join(tmpRoot, 'tokens/src/core/components/Nav.json'),
                original: { $value: '{size.nav.tabs.link.border-bottom.width}' },
              },
              {
                name: 'pgn-size-nav-tabs-border-width',
                path: ['size', 'nav', 'tabs', 'border', 'width'],
                $value: '2px',
                $type: 'dimension',
                filePath: path.join(tmpRoot, 'tokens/src/core/components/Nav.json'),
                original: { $value: '2px' },
              },
              {
                name: 'pgn-elevation-shadow-blur',
                path: ['elevation', 'shadow', 'blur'],
                $value: '4px',
                $type: 'dimension',
                filePath: path.join(tmpRoot, 'tokens/src/core/global/elevation.json'),
                original: { $value: '4px' },
              },
              {
                name: 'pgn-color-unused-token',
                path: ['color', 'unused', 'token'],
                $value: '#123456',
                $type: 'color',
                filePath: path.join(tmpRoot, 'tokens/src/themes/light/components/Nav.json'),
                original: { $value: '#123456' },
              },
            ],
          },
        });

        const componentDirs = new Set(['Nav', 'Tabs', 'Bubble']);
        const cssAnalysis = analyzeCompiledCss({
          coreCss,
          coreSourceMap,
          corePath: path.join(tmpRoot, 'styles/scss/core/core.scss'),
          abstractionCssFiles: [path.join(tmpRoot, 'styles/css/themes/light/abstraction-variables.css')],
          knownTokenCssVars: new Set(Object.keys(cssVarToPath)),
          componentDirs,
          repoRoot: tmpRoot,
        });

        const composedComponentsByDir = scanComposedComponents({ componentDirs, repoRoot: tmpRoot });
        const manifest = crossReferenceTokensAndCss({
          tokens,
          cssVarToPath,
          cssAnalysis,
          composedComponentsByDir,
        });

        // 1. Dead/miswired Nav token check
        const linkWidth = manifest.tokens['size.nav.tabs.link.border-bottom.width'];
        expect(linkWidth.directCssUsages).toHaveLength(0);
        expect(linkWidth.transitiveCssUsages).toHaveLength(1);
        expect(linkWidth.transitiveCssUsages[0].selector).toBe('.nav-inverse-tabs .nav-link.active');
        expect(linkWidth.diagnostics).toContain('no-direct-usage');
        expect(linkWidth.diagnostics).toContain('variant-only:.nav-inverse-tabs');

        // 2. Overloaded border-width blast radius check
        const borderWidth = manifest.tokens['size.nav.tabs.border.width'];
        expect(borderWidth.states).toEqual(expect.arrayContaining(['base', 'active', 'focus']));
        expect(borderWidth.diagnostics).toContain('cross-variant:tabs,pills');
        expect(borderWidth.diagnostics.some((d) => d.startsWith('shared-across-states:'))).toBe(true);

        // 3. Abstraction variable indirection check
        const shadowBlur = manifest.tokens['elevation.shadow.blur'];
        expect(shadowBlur.directCssUsages).toHaveLength(1);
        expect(shadowBlur.directCssUsages[0].viaCssVar).toBe('--pgn-elevation-box-shadow-level-1');

        // 4. Unused token check (not fooled by variables.css!)
        expect(manifest.tokens['color.unused.token'].diagnostics).toContain('unused');

        // 5. Hardcoded SCSS check
        expect(manifest.hardcodedValues.some((h) => h.property === 'border' && h.value.includes('1px'))).toBe(true);

        // 6. Cross-component attribution on Tabs page
        const tabsPage = getTokensForComponentPage(manifest, {
          componentDirName: 'Tabs',
          frontmatterComponents: ['Tabs'],
          componentSlugMap: { Nav: '/components/nav/', Bubble: '/components/bubble/' },
        });
        expect(tabsPage.inheritedComponents).toEqual([{ name: 'Nav', slug: '/components/nav/' }]);
        expect(tabsPage.composedComponents).toEqual([{ name: 'Bubble', slug: '/components/bubble/' }]);
        expect(tabsPage.tokens.some((t) => (
          t.path === 'size.nav.tabs.link.border-bottom.width'
          && t.relation === 'inherited'
          && t.inheritedFrom === 'Nav'
        ))).toBe(true);
      } finally {
        fs.rmSync(tmpRoot, { recursive: true, force: true });
      }
    });
  });

  describe('auditTokensCommand CLI', () => {
    it('writes manifest JSON via --out, filters by --component, and fails in --strict mode on unused tokens', async () => {
      sass.compile.mockReturnValue({
        css: '.nav { color: inherit; }',
        sourceMap: {
          version: 3,
          sources: [],
          names: [],
          mappings: '',
        },
      });

      styleDictionaryInstance.getPlatformTokens.mockResolvedValue({
        allTokens: [
          {
            name: 'pgn-color-unused-nav',
            path: ['color', 'unused', 'nav'],
            $value: '#000000',
            $type: 'color',
            filePath: path.join(repoRoot, 'tokens/src/themes/light/components/Nav.json'),
            original: { $value: '#000000' },
          },
        ],
      });

      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'paragon-cli-out-'));
      const outFile = path.join(tmpDir, 'manifest.json');
      const logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});

      try {
        const manifest = await auditTokensCommand(['--out', outFile, '--component', 'Nav', '--format', 'json']);
        expect(fs.existsSync(outFile)).toBe(true);
        const parsed = JSON.parse(fs.readFileSync(outFile, 'utf8'));
        expect(parsed.summary.totalTokens).toBe(1);
        expect(manifest.tokens['color.unused.nav'].diagnostics).toContain('unused');

        const { reportText, hasStrictFailures } = formatAuditReport(manifest, { component: 'Nav' });
        expect(reportText).toContain('color.unused.nav');
        expect(hasStrictFailures).toBe(true);

        await expect(auditTokensCommand(['--component', 'Nav', '--strict'])).rejects.toThrow(
          'Token audit failed in --strict mode.',
        );
      } finally {
        logSpy.mockRestore();
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    });
  });

  describe('real CLI integration', () => {
    it('surfaces real Nav token diagnostics and hardcoded SCSS via paragon-scripts audit-tokens', () => {
      const stdout = execFileSync(
        process.execPath,
        [
          path.resolve(__dirname, '../../bin/paragon-scripts.js'),
          'audit-tokens',
          '--component',
          'Nav',
          '--format',
          'json',
        ],
        { cwd: repoRoot, encoding: 'utf8' },
      );

      const parsed = JSON.parse(stdout);
      const linkWidth = parsed.tokens.find((t) => t.path === 'size.nav.tabs.link.border-bottom.width');
      const borderWidth = parsed.tokens.find((t) => t.path === 'size.nav.tabs.border.width');

      expect(linkWidth).toBeDefined();
      expect(linkWidth.diagnostics).toContain('no-direct-usage');
      expect(linkWidth.diagnostics).toContain('variant-only:.nav-inverse-tabs');

      expect(borderWidth).toBeDefined();
      expect(borderWidth.diagnostics).toContain('cross-variant:tabs,pills');
      expect(borderWidth.diagnostics.some((d) => d.startsWith('shared-across-states:'))).toBe(true);

      expect(parsed.hardcodedValues.some((h) => h.scssOrigin === 'src/Nav/index.scss:249')).toBe(true);
    }, 30000);
  });
});
