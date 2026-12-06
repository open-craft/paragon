/* eslint-disable no-console */
const fs = require('fs');
const path = require('path');
const { pathToFileURL, fileURLToPath } = require('url');
const minimist = require('minimist');
const chalk = require('chalk');
const sass = require('sass');
const postcss = require('postcss');
const {
  initializeStyleDictionary,
  getTokensStudioTransforms,
  colorTransform,
} = require('../tokens/style-dictionary');

const REPO_ROOT = path.resolve(__dirname, '..');

const SASS_DEPRECATIONS_TO_SILENCE = [
  'abs-percent',
  'color-functions',
  'import',
  'mixed-decls',
  'global-builtin',
  'legacy-js-api',
  'if-function',
];

const HARDCODED_THEMEABLE_PROPERTIES = new Set([
  'border',
  'border-top',
  'border-right',
  'border-bottom',
  'border-left',
  'border-width',
  'border-top-width',
  'border-right-width',
  'border-bottom-width',
  'border-left-width',
  'border-radius',
  'border-top-left-radius',
  'border-top-right-radius',
  'border-bottom-left-radius',
  'border-bottom-right-radius',
  'border-color',
  'color',
  'background',
  'background-color',
  'padding',
  'padding-top',
  'padding-right',
  'padding-bottom',
  'padding-left',
  'padding-inline',
  'padding-inline-start',
  'padding-inline-end',
  'padding-block',
  'padding-block-start',
  'padding-block-end',
  'margin',
  'margin-top',
  'margin-right',
  'margin-bottom',
  'margin-left',
  'margin-inline',
  'margin-inline-start',
  'margin-inline-end',
  'margin-block',
  'margin-block-start',
  'margin-block-end',
  'gap',
  'row-gap',
  'column-gap',
  'font-size',
  'line-height',
  'box-shadow',
]);

const PSEUDO_STATE_PATTERNS = [
  { state: 'focus', regex: /:focus(?:-visible|-within)?/i },
  { state: 'hover', regex: /:hover/i },
  { state: 'active', regex: /(?::active|\.active\b)/i },
  { state: 'disabled', regex: /(?::disabled|\.disabled\b)/i },
  { state: 'checked', regex: /:checked/i },
  { state: 'invalid', regex: /(?::invalid|\.is-invalid\b)/i },
  { state: 'valid', regex: /(?::valid|\.is-valid\b)/i },
];

const MODIFIER_CLASSES_FOR_VARIANT_CHECK = [
  '.nav-inverse-tabs',
  '.nav-inverse-pills',
  '.nav-pills',
  '.nav-tabs',
];

const GENERIC_STATE_CLASSES = new Set([
  '.disabled',
  '.active',
  '.focus',
  '.show',
  '.collapsed',
  '.fade',
  '.in',
  '.open',
  '.is-invalid',
  '.is-valid',
  '.small',
  '.large',
]);

/**
 * Normalizes a file path to POSIX forward slashes relative to repoRoot.
 *
 * @param {string} filePath - Path to normalize.
 * @param {string} [repoRoot=REPO_ROOT] - Repository root directory.
 * @returns {string} Relative POSIX path.
 */
function toRepoRelativePath(filePath, repoRoot = REPO_ROOT) {
  if (!filePath) {
    return '';
  }
  const resolved = filePath.startsWith('file://') ? fileURLToPath(filePath) : filePath;
  const rel = path.isAbsolute(resolved) ? path.relative(repoRoot, resolved) : resolved;
  return rel.replace(/\\/g, '/');
}

/**
 * Extracts component directory names from `src/`.
 *
 * @param {string} [repoRoot=REPO_ROOT] - Repository root directory.
 * @returns {Set<string>} Set of component directory names under `src/`.
 */
function getComponentDirectories(repoRoot = REPO_ROOT) {
  const srcDir = path.join(repoRoot, 'src');
  if (!fs.existsSync(srcDir)) {
    return new Set();
  }
  const ignored = new Set(['__mocks__', 'hooks', 'i18n', 'utils']);
  return new Set(
    fs.readdirSync(srcDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && !ignored.has(entry.name))
      .map((entry) => entry.name),
  );
}

/**
 * Extracts `{token.path}` references from a raw token value (string or composite object).
 *
 * @param {*} rawValue - Original token `$value` or `value`.
 * @returns {string[]} Normalized token paths referenced by this value.
 */
function extractTokenReferences(rawValue) {
  const refs = new Set();

  const walkValue = (val) => {
    if (typeof val === 'string') {
      const matches = val.matchAll(/\{([^}]+)\}/g);
      Array.from(matches).forEach((match) => {
        const cleaned = match[1].trim().replace(/\.value$/, '');
        if (cleaned) {
          refs.add(cleaned);
        }
      });
    } else if (Array.isArray(val)) {
      val.forEach(walkValue);
    } else if (val && typeof val === 'object') {
      Object.values(val).forEach(walkValue);
    }
  };

  walkValue(rawValue);
  return Array.from(refs);
}

/**
 * Extracts `var(--custom-prop)` names from a CSS value string.
 *
 * @param {string} cssValue - CSS declaration value.
 * @returns {string[]} Deduplicated CSS variable names (each starting with `--`).
 */
function extractCssVarNames(cssValue) {
  if (!cssValue || typeof cssValue !== 'string') {
    return [];
  }
  const matches = cssValue.matchAll(/var\(\s*(--[a-zA-Z0-9_-]+)/g);
  return Array.from(new Set(Array.from(matches, (m) => m[1])));
}

/**
 * Computes interactive pseudo-states present in a CSS selector.
 *
 * @param {string} selector - CSS selector string.
 * @returns {string[]} Array of state names (`['base']` when none).
 */
function extractSelectorStates(selector) {
  const states = PSEUDO_STATE_PATTERNS
    .filter(({ regex }) => regex.test(selector))
    .map(({ state }) => state);
  return states.length > 0 ? states : ['base'];
}

/**
 * Strips interactive pseudo-classes and pseudo-elements so a selector can be
 * matched against DOM nodes via `querySelector`.
 *
 * @param {string} selector - Single CSS selector.
 * @returns {string} Base selector without pseudo-elements/interactive states.
 */
function stripInteractivePseudos(selector) {
  return selector
    .replace(/::(?:before|after|placeholder|selection|backdrop|marker)/gi, '')
    .replace(/:(?:hover|focus-visible|focus-within|focus|active|visited|disabled|checked)/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Derives token layer, tier, and component ownership from its source file path.
 *
 * @param {string} relSourceFile - Repo-relative POSIX path to token file.
 * @returns {{ layer: string, tier: string, component: string|null }} Token metadata.
 */
function classifyTokenSource(relSourceFile) {
  const coreMatch = relSourceFile.match(/^tokens\/src\/core\/([^/]+)\/(.+)$/);
  if (coreMatch) {
    const tier = coreMatch[1];
    const rest = coreMatch[2];
    const component = tier === 'components'
      ? rest.split('/')[0].replace(/\.(json|toml)$/i, '')
      : null;
    return { layer: 'core', tier, component };
  }

  const themeMatch = relSourceFile.match(/^tokens\/src\/themes\/[^/]+\/([^/]+)\/(.+)$/);
  if (themeMatch) {
    const tier = themeMatch[1];
    const rest = themeMatch[2];
    const component = tier === 'components'
      ? rest.split('/')[0].replace(/\.(json|toml)$/i, '')
      : null;
    return { layer: 'theme', tier, component };
  }

  return { layer: 'core', tier: 'other', component: null };
}

/**
 * Builds the Style Dictionary token graph from resolved per-theme token lists.
 *
 * @param {Object} params - Input dictionaries keyed by theme variant.
 * @param {Object.<string, Array<Object>>} params.tokensByTheme - Map of theme name to `allTokens` arrays.
 * @param {string} [params.repoRoot=REPO_ROOT] - Repository root directory.
 * @returns {Object.<string, Object>} Map of token dot-path to structured token entry.
 */
function buildTokenGraphFromDictionaries({ tokensByTheme, repoRoot = REPO_ROOT }) {
  const tokens = {};
  const cssVarToPath = {};

  Object.entries(tokensByTheme).forEach(([themeName, allTokens]) => {
    allTokens.forEach((token) => {
      if (!token || !Array.isArray(token.path) || token.path.length === 0) {
        return;
      }
      const relSourceFile = toRepoRelativePath(token.filePath, repoRoot);
      if (relSourceFile.includes('/utilities/') || token.path.includes('overrides')) {
        return;
      }

      const tokenPath = token.path.join('.');
      const cssVar = `--${token.name}`;
      const rawValue = token.original?.$value ?? token.original?.value ?? token.$value ?? token.value;
      const resolvedValue = token.$value ?? token.value;
      const { layer, tier, component } = classifyTokenSource(relSourceFile);

      if (!tokens[tokenPath]) {
        tokens[tokenPath] = {
          path: tokenPath,
          cssVar,
          type: token.$type || token.type || token.attributes?.category || 'other',
          category: token.path[0],
          description: token.$description || token.comment || '',
          sourceScssVar: token.original?.source || token.source || null,
          sourceFile: relSourceFile,
          layer,
          tier,
          component,
          rawValue,
          values: {},
          modify: token.modify || token.original?.modify || null,
          outputReferences: token.outputReferences ?? token.original?.outputReferences ?? !token.modify,
          references: [],
          referencedBy: [],
          directCssUsages: [],
          transitiveCssUsages: [],
          utilityUsages: [],
          customMediaUsages: [],
          states: [],
          diagnostics: [],
        };
      }

      tokens[tokenPath].values[themeName] = resolvedValue;
      cssVarToPath[cssVar] = tokenPath;
    });
  });

  // Resolve references and reverse references across all collected token paths
  const allTokenPaths = Object.keys(tokens);
  const refSets = {};
  const refBySets = {};
  allTokenPaths.forEach((p) => {
    refSets[p] = new Set();
    refBySets[p] = new Set();
  });

  allTokenPaths.forEach((tokenPath) => {
    const entry = tokens[tokenPath];
    const refs = extractTokenReferences(entry.rawValue);
    refs.forEach((refPath) => {
      if (tokens[refPath]) {
        refSets[tokenPath].add(refPath);
        refBySets[refPath].add(tokenPath);
      } else {
        // Composite tokens (e.g. border-color.*) expand into `.top`, `.right`, etc.
        const prefix = `${refPath}.`;
        allTokenPaths.forEach((candidatePath) => {
          if (candidatePath.startsWith(prefix)) {
            refSets[tokenPath].add(candidatePath);
            refBySets[candidatePath].add(tokenPath);
          }
        });
      }
    });
  });

  allTokenPaths.forEach((p) => {
    tokens[p].references = Array.from(refSets[p]).sort();
    tokens[p].referencedBy = Array.from(refBySets[p]).sort();
  });

  return { tokens, cssVarToPath };
}

/**
 * Loads Style Dictionary v4 token dictionaries for each requested theme variant.
 *
 * @param {Object} [options] - Configuration options.
 * @param {string[]} [options.themes=['light']] - Theme variants to resolve.
 * @param {string} [options.repoRoot=REPO_ROOT] - Repository root directory.
 * @returns {Promise<{ tokensByTheme: Object.<string, Array<Object>> }>} Resolved token arrays per theme.
 */
async function loadStyleDictionaryDictionaries({ themes = ['light'], repoRoot = REPO_ROOT } = {}) {
  const StyleDictionary = await initializeStyleDictionary({ themes });
  const { expandTypesMap } = await getTokensStudioTransforms();
  const tokensByTheme = {};

  // Build sequentially or in parallel per theme
  await Promise.all(themes.map(async (themeVariant) => {
    const coreGlobJson = path.join(repoRoot, 'tokens/src/core/**/*.json');
    const coreGlobToml = path.join(repoRoot, 'tokens/src/core/**/*.toml');
    const themeGlobJson = path.join(repoRoot, `tokens/src/themes/${themeVariant}/**/*.json`);
    const themeGlobToml = path.join(repoRoot, `tokens/src/themes/${themeVariant}/**/*.toml`);

    const sd = new StyleDictionary({
      include: [coreGlobJson, coreGlobToml],
      source: [themeGlobJson, themeGlobToml],
      parsers: ['toml-parser'],
      preprocessors: ['pgn-annotate-token-extensions-with-references', 'tokens-studio'],
      expand: { typesMap: expandTypesMap },
      transform: {
        'color/sass-color-functions': {
          ...StyleDictionary.hooks.transforms['color/sass-color-functions'],
          transform: (token) => colorTransform(token, themeVariant),
        },
      },
      platforms: {
        css: {
          prefix: 'pgn',
          transformGroup: 'paragon-css',
          buildPath: 'build/',
        },
      },
      log: {
        verbosity: 'silent',
      },
    });

    const platformTokens = await sd.getPlatformTokens('css');
    tokensByTheme[themeVariant] = platformTokens.allTokens || [];
  }));

  return { tokensByTheme };
}

/**
 * Compiles Paragon's core SCSS stylesheet with source maps enabled.
 *
 * @param {Object} [options] - Compilation options.
 * @param {string} [options.corePath] - Path to `core.scss`.
 * @param {string} [options.repoRoot=REPO_ROOT] - Repository root directory.
 * @returns {{ css: string, sourceMap: Object, corePath: string }} Compiled CSS and normalized source map.
 */
function compileCoreScss({ corePath, repoRoot = REPO_ROOT } = {}) {
  const resolvedCorePath = corePath || path.join(repoRoot, 'styles/scss/core/core.scss');

  const compiled = sass.compile(resolvedCorePath, {
    sourceMap: true,
    quietDeps: true,
    logger: sass.Logger.silent,
    importers: [{
      findFileUrl(url) {
        if (!url.startsWith('~')) {
          return null;
        }
        const specifier = url.substring(1);
        const packageName = specifier.match(/^(?:@[^/]+\/)?[^/]+/)[0];
        const searchPaths = require.resolve.paths(packageName) || [];
        const dir = searchPaths.find((nodeModules) => fs.existsSync(path.join(nodeModules, packageName)));
        return dir ? pathToFileURL(path.join(dir, specifier)) : null;
      },
    }],
    silenceDeprecations: SASS_DEPRECATIONS_TO_SILENCE,
  });

  const normalizedSourceMap = compiled.sourceMap
    ? {
      ...compiled.sourceMap,
      sources: (compiled.sourceMap.sources || []).map((src) => (
        src.startsWith('file://') ? fileURLToPath(src) : src
      )),
    }
    : undefined;

  return {
    css: compiled.css,
    sourceMap: normalizedSourceMap,
    corePath: resolvedCorePath,
  };
}

/**
 * Resolves the source-mapped origin `{ file, line }` of a PostCSS node.
 *
 * @param {Object} node - PostCSS AST node.
 * @param {string} repoRoot - Repository root directory.
 * @returns {{ originFile: string, originLine: number|null }} Repo-relative origin info.
 */
function resolvePostcssOrigin(node, repoRoot) {
  const input = node.source?.input;
  const start = node.source?.start;
  if (input && start && typeof input.origin === 'function') {
    const mapped = input.origin(start.line, start.column);
    if (mapped && mapped.file) {
      return {
        originFile: toRepoRelativePath(mapped.file, repoRoot),
        originLine: mapped.line || null,
      };
    }
  }
  return {
    originFile: toRepoRelativePath(input?.file || '', repoRoot),
    originLine: start?.line || null,
  };
}

/**
 * Strips `var(...)` expressions (handling nested parentheses such as fallbacks)
 * so remaining literal colors/dimensions can be audited.
 *
 * @param {string} cssValue - Raw CSS declaration value.
 * @returns {string} Value with all `var(...)` calls removed.
 */
function stripVarExpressions(cssValue) {
  let result = '';
  let i = 0;
  while (i < cssValue.length) {
    if (cssValue.slice(i, i + 4) === 'var(') {
      let depth = 1;
      i += 4;
      while (i < cssValue.length && depth > 0) {
        if (cssValue[i] === '(') {
          depth += 1;
        } else if (cssValue[i] === ')') {
          depth -= 1;
        }
        i += 1;
      }
      result += ' ';
    } else {
      result += cssValue[i];
      i += 1;
    }
  }
  return result;
}

/**
 * Checks whether a component SCSS declaration uses hardcoded literal colors or
 * non-zero `px`/`rem` dimensions instead of design tokens.
 *
 * @param {Object} params - Declaration metadata.
 * @param {string} params.originFile - Repo-relative origin file path.
 * @param {number|null} params.originLine - Origin line number.
 * @param {string} params.selector - Rule selector.
 * @param {string} params.prop - CSS property name.
 * @param {string} params.value - CSS declaration value.
 * @param {string|null} params.scssComponent - Component directory name if inside `src/<Comp>/`.
 * @returns {Object|null} Hardcoded finding object or `null`.
 */
function detectHardcodedDeclaration({
  originFile,
  originLine,
  selector,
  prop,
  value,
  scssComponent,
}) {
  if (!scssComponent || !originFile.endsWith('.scss')) {
    return null;
  }
  if (prop.startsWith('--') || !HARDCODED_THEMEABLE_PROPERTIES.has(prop)) {
    return null;
  }

  const stripped = stripVarExpressions(value);
  const hasLiteralColor = /#[0-9a-fA-F]{3,8}\b/.test(stripped) || /\b(?:rgb|hsl)a?\(/i.test(stripped);
  const dimMatches = Array.from(stripped.matchAll(/(?<![-\w.])(\d*\.\d+|\d+)(px|rem)\b/g));
  const hasNonZeroDimension = dimMatches.some((m) => parseFloat(m[1]) !== 0);

  if (!hasLiteralColor && !hasNonZeroDimension) {
    return null;
  }

  return {
    component: scssComponent,
    selector: selector.replace(/\s+/g, ' ').trim(),
    property: prop,
    value,
    reason: hasLiteralColor ? 'hardcoded-color' : 'hardcoded-dimension',
    scssOrigin: originLine ? `${originFile}:${originLine}` : originFile,
  };
}

/**
 * Walks compiled core CSS, abstraction CSS, utility CSS, and custom-media CSS
 * to collect token usages, custom-property chains, component class ownership,
 * and hardcoded SCSS values.
 *
 * @param {Object} params - Analysis inputs.
 * @param {string} params.coreCss - Compiled core CSS string.
 * @param {Object} [params.coreSourceMap] - Normalized Sass source map.
 * @param {string} [params.corePath] - Path to `core.scss`.
 * @param {string[]} [params.abstractionCssFiles=[]] - Paths to `abstraction-variables.css` files.
 * @param {string[]} [params.utilityCssFiles=[]] - Paths to `utility-classes.css` files.
 * @param {string[]} [params.customMediaCssFiles=[]] - Paths to `custom-media-breakpoints.css` files.
 * @param {Set<string>} params.knownTokenCssVars - Set of Style Dictionary `--pgn-*` CSS variable names.
 * @param {Set<string>} [params.componentDirs] - Component directory names under `src/`.
 * @param {string} [params.repoRoot=REPO_ROOT] - Repository root directory.
 * @returns {Object} Structured CSS analysis results.
 */
function analyzeCompiledCss({
  coreCss,
  coreSourceMap,
  corePath,
  abstractionCssFiles = [],
  utilityCssFiles = [],
  customMediaCssFiles = [],
  knownTokenCssVars,
  componentDirs = getComponentDirectories(REPO_ROOT),
  repoRoot = REPO_ROOT,
}) {
  const directUsagesByCssVar = new Map();
  const utilityUsagesByCssVar = new Map();
  const customMediaUsagesByCssVar = new Map();
  const unmatchedCssVars = new Set();
  const hardcodedValues = [];
  const componentOwnedClasses = new Map();
  const componentInheritedScssComponents = new Map();
  const scssDirectCssVarsByComponent = new Map();

  // Track intermediate non-token custom properties (abstraction vars + component-local vars)
  const localPropDefs = [];
  const localPropConsumers = new Map();

  const ensureMapSet = (map, key) => {
    if (!map.has(key)) {
      map.set(key, new Set());
    }
    return map.get(key);
  };

  const ensureMapArray = (map, key) => {
    if (!map.has(key)) {
      map.set(key, []);
    }
    return map.get(key);
  };

  const getComponentFromOrigin = (originFile) => {
    const match = originFile.match(/^src\/([^/]+)\//);
    if (match && componentDirs.has(match[1])) {
      return match[1];
    }
    return null;
  };

  const recordDirectUsage = (cssVar, usage) => {
    if (!knownTokenCssVars.has(cssVar)) {
      if (cssVar.startsWith('--pgn-')) {
        unmatchedCssVars.add(cssVar);
      }
      return;
    }
    ensureMapArray(directUsagesByCssVar, cssVar).push(usage);
    if (usage.scssComponent) {
      ensureMapSet(scssDirectCssVarsByComponent, usage.scssComponent).add(cssVar);
    }
  };

  const processCssRoot = (root, { isUtilityFile = false, isAbstractionFile = false, defaultOrigin = '' } = {}) => {
    root.walkDecls((decl) => {
      const { parent } = decl;
      if (!parent || parent.type !== 'rule') {
        return;
      }

      const mapped = resolvePostcssOrigin(decl, repoRoot);
      const originFile = mapped.originFile || defaultOrigin;
      const { originLine } = mapped;

      // Never treat generated `:root` token declarations as CSS usages
      if (/^styles\/css\/.*\/variables\.css$/.test(originFile)) {
        return;
      }

      const scssOrigin = originLine ? `${originFile}:${originLine}` : originFile;
      const scssComponent = getComponentFromOrigin(originFile);
      const selectors = parent.selectors || [parent.selector];
      const varNames = extractCssVarNames(decl.value);

      if (isUtilityFile) {
        varNames.forEach((cssVar) => {
          selectors.forEach((rawSel) => {
            const selector = rawSel.replace(/\s+/g, ' ').trim();
            ensureMapArray(utilityUsagesByCssVar, cssVar).push({
              selector,
              property: decl.prop,
              scssOrigin,
            });
          });
        });
        return;
      }

      // Record owned top-level classes and cross-component mixin/selector links
      if (scssComponent) {
        selectors.forEach((rawSel) => {
          const base = stripInteractivePseudos(rawSel);
          const firstSegment = base.split(/\s+/)[0] || '';
          const classMatches = Array.from(firstSegment.matchAll(/\.[a-zA-Z0-9_-]+/g), (m) => m[0]);
          // Only record top-level ownership if originating from that component's own main scss (not _mixins)
          if (!path.basename(originFile).startsWith('_')) {
            classMatches.forEach((cls) => {
              if (!GENERIC_STATE_CLASSES.has(cls)) {
                ensureMapSet(componentOwnedClasses, scssComponent).add(cls);
              }
            });
          }
          // If a rule inside `src/<FileComp>/` uses a mixin from `src/<MixinComp>/_mixins.scss`
          const declRuleOrigin = resolvePostcssOrigin(parent, repoRoot);
          const ruleComponent = getComponentFromOrigin(declRuleOrigin.originFile);
          if (ruleComponent && ruleComponent !== scssComponent) {
            ensureMapSet(componentInheritedScssComponents, ruleComponent).add(scssComponent);
          }
        });
      }

      if (!isAbstractionFile && scssComponent) {
        selectors.forEach((rawSel) => {
          const finding = detectHardcodedDeclaration({
            originFile,
            originLine,
            selector: rawSel,
            prop: decl.prop,
            value: decl.value,
            scssComponent,
          });
          if (finding) {
            hardcodedValues.push(finding);
          }
        });
      }

      if (varNames.length === 0) {
        return;
      }

      if (decl.prop.startsWith('--')) {
        // Intermediate custom property definition (either abstraction-variables.css or component-local `--pgn-*`)
        selectors.forEach((rawSel) => {
          const selector = rawSel.replace(/\s+/g, ' ').trim();
          localPropDefs.push({
            propName: decl.prop,
            selector,
            baseSelector: stripInteractivePseudos(selector),
            states: extractSelectorStates(selector),
            scssOrigin,
            scssComponent,
            sourceCssVars: varNames,
          });
        });
        return;
      }

      // Standard CSS property consuming `var(--...)`
      selectors.forEach((rawSel) => {
        const selector = rawSel.replace(/\s+/g, ' ').trim();
        const baseSelector = stripInteractivePseudos(selector);
        const states = extractSelectorStates(selector);

        varNames.forEach((cssVar) => {
          if (knownTokenCssVars.has(cssVar)) {
            recordDirectUsage(cssVar, {
              selector,
              baseSelector,
              property: decl.prop,
              states,
              scssOrigin,
              scssComponent,
            });
          } else {
            ensureMapArray(localPropConsumers, cssVar).push({
              selector,
              baseSelector,
              property: decl.prop,
              states,
              scssOrigin,
              scssComponent,
            });
          }
        });
      });
    });

    // Also inspect @media / @custom-media for breakpoint token references
    root.walkAtRules((atRule) => {
      if (atRule.name === 'custom-media' || atRule.name === 'media') {
        const matches = atRule.params.matchAll(/(--pgn-size-breakpoint-(?:min|max)-width-([a-z0-9-]+))/gi);
        Array.from(matches).forEach((m) => {
          const bpKey = m[2];
          const tokenCssVar = `--pgn-size-breakpoint-${bpKey}`;
          if (knownTokenCssVars.has(tokenCssVar)) {
            ensureMapArray(customMediaUsagesByCssVar, tokenCssVar).push({
              atRule: `@${atRule.name} ${atRule.params}`,
              scssOrigin: resolvePostcssOrigin(atRule, repoRoot).originFile || defaultOrigin,
            });
          }
        });
      }
    });
  };

  // Parse abstraction-variables.css first so `:root` abstractions are registered
  abstractionCssFiles.forEach((absPath) => {
    if (fs.existsSync(absPath)) {
      const content = fs.readFileSync(absPath, 'utf8');
      const absRoot = postcss.parse(content, { from: absPath });
      processCssRoot(absRoot, {
        isAbstractionFile: true,
        defaultOrigin: toRepoRelativePath(absPath, repoRoot),
      });
    }
  });

  // Parse compiled core CSS with Sass source map
  const coreRoot = postcss.parse(coreCss, {
    from: corePath || path.join(repoRoot, 'styles/scss/core/core.scss'),
    map: coreSourceMap ? { prev: coreSourceMap } : false,
  });
  processCssRoot(coreRoot, { defaultOrigin: 'styles/scss/core/core.scss' });

  // Parse utility-classes.css files separately
  utilityCssFiles.forEach((utilPath) => {
    if (fs.existsSync(utilPath)) {
      const content = fs.readFileSync(utilPath, 'utf8');
      const utilRoot = postcss.parse(content, { from: utilPath });
      processCssRoot(utilRoot, {
        isUtilityFile: true,
        defaultOrigin: toRepoRelativePath(utilPath, repoRoot),
      });
    }
  });

  // Parse custom-media-breakpoints.css files separately
  customMediaCssFiles.forEach((cmPath) => {
    if (fs.existsSync(cmPath)) {
      const content = fs.readFileSync(cmPath, 'utf8');
      const cmRoot = postcss.parse(content, { from: cmPath });
      processCssRoot(cmRoot, { defaultOrigin: toRepoRelativePath(cmPath, repoRoot) });
    }
  });

  // Index localPropDefs by propName to handle multi-hop custom-property aliases
  const localDefsByProp = new Map();
  localPropDefs.forEach((def) => {
    ensureMapArray(localDefsByProp, def.propName).push(def);
  });

  const resolveLocalPropConsumers = (propName, visited = new Set()) => {
    if (visited.has(propName)) {
      return [];
    }
    visited.add(propName);
    const directConsumers = localPropConsumers.get(propName) || [];
    const downstreamConsumers = [];
    localPropDefs.forEach((def) => {
      if (def.sourceCssVars.includes(propName)) {
        downstreamConsumers.push(...resolveLocalPropConsumers(def.propName, visited));
      }
    });
    return [...directConsumers, ...downstreamConsumers];
  };

  // Propagate intermediate custom-property definitions back to underlying tokens
  localPropDefs.forEach((def) => {
    const consumers = resolveLocalPropConsumers(def.propName);
    if (consumers.length === 0) {
      // Fallback: if no consumer found (e.g., unused local var), record the definition itself
      def.sourceCssVars.forEach((srcVar) => {
        recordDirectUsage(srcVar, {
          selector: def.selector,
          baseSelector: def.baseSelector,
          property: def.propName,
          states: def.states,
          scssOrigin: def.scssOrigin,
          scssComponent: def.scssComponent,
        });
      });
      return;
    }

    consumers.forEach((consumer) => {
      const isRootDef = def.selector === ':root';
      const combinedStates = Array.from(new Set(
        [...def.states, ...consumer.states].filter((s) => s !== 'base'),
      ));
      const resolvedStates = combinedStates.length > 0 ? combinedStates : ['base'];

      def.sourceCssVars.forEach((srcVar) => {
        recordDirectUsage(srcVar, {
          selector: isRootDef ? consumer.selector : `${def.selector} (${consumer.selector})`,
          baseSelector: isRootDef ? consumer.baseSelector : def.baseSelector,
          property: consumer.property,
          states: resolvedStates,
          scssOrigin: isRootDef ? consumer.scssOrigin : def.scssOrigin,
          scssComponent: def.scssComponent || consumer.scssComponent,
          viaCssVar: def.propName,
        });
      });
    });
  });

  // Deduplicate direct usages, utility usages, and hardcoded findings
  const dedupeUsages = (arr, keyFn) => {
    const seen = new Set();
    return arr.filter((item) => {
      const key = keyFn(item);
      if (seen.has(key)) {
        return false;
      }
      seen.add(key);
      return true;
    });
  };

  directUsagesByCssVar.forEach((arr, key) => {
    directUsagesByCssVar.set(
      key,
      dedupeUsages(arr, (u) => `${u.selector}|${u.property}|${u.scssOrigin}|${u.viaCssVar || ''}`),
    );
  });

  utilityUsagesByCssVar.forEach((arr, key) => {
    utilityUsagesByCssVar.set(
      key,
      dedupeUsages(arr, (u) => `${u.selector}|${u.property}`),
    );
  });

  const uniqueHardcoded = dedupeUsages(
    hardcodedValues,
    (h) => `${h.scssOrigin}|${h.selector}|${h.property}|${h.value}`,
  );

  // Detect shared root CSS class overlap between components (e.g. Tabs targeting `.nav-tabs` owned by Nav)
  const classToOwnerComponents = new Map();
  componentOwnedClasses.forEach((classes, compName) => {
    classes.forEach((cls) => {
      ensureMapSet(classToOwnerComponents, cls).add(compName);
    });
  });

  // Re-walk component SCSS rules in coreRoot to link shared class selectors
  coreRoot.walkRules((rule) => {
    const mapped = resolvePostcssOrigin(rule, repoRoot);
    const ruleComp = getComponentFromOrigin(mapped.originFile);
    if (!ruleComp) {
      return;
    }
    (rule.selectors || [rule.selector]).forEach((rawSel) => {
      const firstSegment = stripInteractivePseudos(rawSel).split(/\s+/)[0] || '';
      const classes = Array.from(firstSegment.matchAll(/\.[a-zA-Z0-9_-]+/g), (m) => m[0]);
      classes.forEach((cls) => {
        if (GENERIC_STATE_CLASSES.has(cls)) {
          return;
        }
        const owners = classToOwnerComponents.get(cls);
        if (owners) {
          owners.forEach((ownerComp) => {
            if (ownerComp !== ruleComp) {
              ensureMapSet(componentInheritedScssComponents, ruleComp).add(ownerComp);
            }
          });
        }
      });
    });
  });

  return {
    directUsagesByCssVar,
    utilityUsagesByCssVar,
    customMediaUsagesByCssVar,
    unmatchedCssVars: Array.from(unmatchedCssVars).sort(),
    hardcodedValues: uniqueHardcoded,
    componentInheritedScssComponents,
    scssDirectCssVarsByComponent,
  };
}

/**
 * Scans `src/<Component>/*.{js,jsx,ts,tsx}` to find composed sibling components
 * (e.g. `Tabs` importing `Bubble` and `Dropdown`).
 *
 * @param {Object} [params] - Scan parameters.
 * @param {Set<string>} [params.componentDirs] - Known component directories in `src/`.
 * @param {string} [params.repoRoot=REPO_ROOT] - Repository root directory.
 * @returns {Object.<string, string[]>} Map of component name to sorted composed component names.
 */
function scanComposedComponents({
  componentDirs = getComponentDirectories(REPO_ROOT),
  repoRoot = REPO_ROOT,
} = {}) {
  const composedMap = {};

  componentDirs.forEach((compDir) => {
    const dirPath = path.join(repoRoot, 'src', compDir);
    if (!fs.existsSync(dirPath)) {
      return;
    }
    const composed = new Set();
    const entries = fs.readdirSync(dirPath, { withFileTypes: true });
    entries.forEach((entry) => {
      if (!entry.isFile()) {
        return;
      }
      if (!/\.(js|jsx|ts|tsx)$/.test(entry.name) || /\.test\./.test(entry.name)) {
        return;
      }
      const content = fs.readFileSync(path.join(dirPath, entry.name), 'utf8');
      const importMatches = content.matchAll(/from\s+['"]\.\.\/([A-Za-z0-9_-]+)(?:\/[^'"]*)?['"]/g);
      Array.from(importMatches).forEach((m) => {
        const target = m[1];
        if (target !== compDir && componentDirs.has(target)) {
          composed.add(target);
        }
      });
    });
    composedMap[compDir] = Array.from(composed).sort();
  });

  return composedMap;
}

/**
 * Computes transitive usages and diagnostic classifications for each token.
 *
 * @param {Object} params - Graph + CSS analysis inputs.
 * @param {Object.<string, Object>} params.tokens - Token map from `buildTokenGraphFromDictionaries`.
 * @param {Object.<string, string>} params.cssVarToPath - Mapping from `--pgn-*` to token path.
 * @param {Object} params.cssAnalysis - Output of `analyzeCompiledCss`.
 * @param {Object.<string, string[]>} [params.composedComponentsByDir={}] - JS composition map.
 * @returns {Object} Manifest `{ generatedAt, summary, tokens, components, unmatchedCssVars, hardcodedValues }`.
 */
function crossReferenceTokensAndCss({
  tokens,
  cssVarToPath,
  cssAnalysis,
  composedComponentsByDir = {},
}) {
  const {
    directUsagesByCssVar,
    utilityUsagesByCssVar,
    customMediaUsagesByCssVar,
    unmatchedCssVars,
    hardcodedValues,
    componentInheritedScssComponents,
    scssDirectCssVarsByComponent,
  } = cssAnalysis;

  // Attach direct, utility, and custom-media usages to each token
  Object.values(tokens).forEach((token) => {
    token.directCssUsages = directUsagesByCssVar.get(token.cssVar) || [];
    token.utilityUsages = utilityUsagesByCssVar.get(token.cssVar) || [];
    token.customMediaUsages = customMediaUsagesByCssVar.get(token.cssVar) || [];
  });

  // Compute transitive CSS usages via BFS over `referencedBy`
  Object.values(tokens).forEach((token) => {
    const visited = new Set([token.path]);
    const queue = [...token.referencedBy];
    const transitive = [];
    const seenKeys = new Set();

    while (queue.length > 0) {
      const refPath = queue.shift();
      if (!visited.has(refPath)) {
        visited.add(refPath);
        const downstream = tokens[refPath];
        if (downstream) {
          downstream.directCssUsages.forEach((usage) => {
            const key = `${downstream.path}|${usage.selector}|${usage.property}|${usage.scssOrigin}`;
            if (!seenKeys.has(key)) {
              seenKeys.add(key);
              transitive.push({
                viaToken: downstream.path,
                ...usage,
              });
            }
          });
          downstream.referencedBy.forEach((nextPath) => {
            if (!visited.has(nextPath)) {
              queue.push(nextPath);
            }
          });
        }
      }
    }

    token.transitiveCssUsages = transitive;
  });

  // Compute states and diagnostic flags for every token
  Object.values(tokens).forEach((token) => {
    const effectiveUsages = [...token.directCssUsages, ...token.transitiveCssUsages];
    const stateSet = new Set();
    effectiveUsages.forEach((u) => {
      (u.states || ['base']).forEach((s) => stateSet.add(s));
    });
    token.states = Array.from(stateSet);

    const diagnostics = [];

    if (
      token.directCssUsages.length === 0
      && token.transitiveCssUsages.length === 0
      && token.utilityUsages.length === 0
      && token.customMediaUsages.length === 0
    ) {
      diagnostics.push('unused');
    } else if (
      token.directCssUsages.length === 0
      && token.transitiveCssUsages.length > 0
      && token.tier === 'components'
    ) {
      diagnostics.push('no-direct-usage');
    }

    if (token.tier === 'components' && effectiveUsages.length > 0) {
      // Check if every effective usage is gated to a single modifier class (e.g. `.nav-inverse-tabs`)
      const restrictedModifier = MODIFIER_CLASSES_FOR_VARIANT_CHECK.find((modifierClass) => {
        const modWord = modifierClass.slice(1).replace(/^nav-/, '');
        const tokenMentionsModifier = token.path.includes(modWord)
          || (modifierClass.includes('inverse') && token.path.includes('inverse'));
        if (tokenMentionsModifier) {
          return false;
        }
        return effectiveUsages.every((u) => u.selector.includes(modifierClass));
      });
      if (restrictedModifier) {
        diagnostics.push(`variant-only:${restrictedModifier}`);
      }

      // Check for overloaded layout/border/spacing tokens across many states or sub-variants
      if (
        (token.category === 'size' || token.category === 'spacing' || token.category === 'border-color')
        && effectiveUsages.length > 1
      ) {
        const nonBaseStates = token.states.filter((s) => s !== 'base');
        const distinctProps = new Set(effectiveUsages.map((u) => u.property));
        if (
          (token.states.includes('focus') && token.states.length >= 3)
          || (token.states.includes('focus') && distinctProps.size >= 2)
          || (nonBaseStates.length >= 3)
        ) {
          diagnostics.push(`shared-across-states:${token.states.join(',')}`);
        }
      }

      if (token.path.includes('.tabs.') && effectiveUsages.some((u) => u.selector.includes('.nav-pills'))) {
        diagnostics.push('cross-variant:tabs,pills');
      } else if (token.path.includes('.pills.') && effectiveUsages.some((u) => u.selector.includes('.nav-tabs'))) {
        diagnostics.push('cross-variant:pills,tabs');
      }
    }

    token.diagnostics = diagnostics;
  });

  // Build per-component metadata index
  const componentNames = new Set([
    ...Object.keys(composedComponentsByDir),
    ...Array.from(componentInheritedScssComponents.keys()),
    ...Array.from(scssDirectCssVarsByComponent.keys()),
  ]);
  Object.values(tokens).forEach((t) => {
    if (t.component) {
      componentNames.add(t.component);
    }
  });

  const components = {};
  Array.from(componentNames).sort().forEach((compName) => {
    const ownedTokenPaths = Object.values(tokens)
      .filter((t) => t.component && t.component.toLowerCase() === compName.toLowerCase())
      .map((t) => t.path);

    const scssUsedTokenPaths = Array.from(scssDirectCssVarsByComponent.get(compName) || [])
      .map((cssVar) => cssVarToPath[cssVar])
      .filter(Boolean);

    const directTokenSet = new Set([...ownedTokenPaths, ...scssUsedTokenPaths]);
    const inheritedStyleComponents = Array.from(
      componentInheritedScssComponents.get(compName) || [],
    ).sort();
    const composedComponents = composedComponentsByDir[compName] || [];
    const compHardcoded = hardcodedValues.filter((h) => h.component === compName);

    components[compName] = {
      directTokens: Array.from(directTokenSet).sort(),
      inheritedStyleComponents,
      composedComponents,
      hardcodedValues: compHardcoded,
    };
  });

  const allTokenValues = Object.values(tokens);
  const summary = {
    totalTokens: allTokenValues.length,
    unusedTokens: allTokenValues.filter((t) => t.diagnostics.includes('unused')).length,
    noDirectUsageTokens: allTokenValues.filter((t) => t.diagnostics.includes('no-direct-usage')).length,
    multiStateTokens: allTokenValues.filter((t) => t.diagnostics.some((d) => d.startsWith('shared-across-states:'))).length,
    unmatchedCssVars: unmatchedCssVars.length,
    hardcodedValues: hardcodedValues.length,
  };

  return {
    generatedAt: new Date().toISOString(),
    summary,
    tokens,
    components,
    unmatchedCssVars,
    hardcodedValues,
  };
}

/**
 * Runs the full build-time Token ↔ CSS AST analysis pipeline.
 *
 * @param {Object} [options] - Analysis options.
 * @param {string[]} [options.themes=['light']] - Theme variants to analyze.
 * @param {string} [options.repoRoot=REPO_ROOT] - Repository root directory.
 * @returns {Promise<Object>} Full token usage manifest.
 */
async function analyzeTokens({ themes = ['light'], repoRoot = REPO_ROOT } = {}) {
  const { tokensByTheme } = await loadStyleDictionaryDictionaries({ themes, repoRoot });
  const { tokens, cssVarToPath } = buildTokenGraphFromDictionaries({ tokensByTheme, repoRoot });
  const componentDirs = getComponentDirectories(repoRoot);

  const { css: coreCss, sourceMap: coreSourceMap, corePath } = compileCoreScss({ repoRoot });

  const abstractionCssFiles = [
    path.join(repoRoot, 'styles/css/core/abstraction-variables.css'),
    ...themes.map((t) => path.join(repoRoot, `styles/css/themes/${t}/abstraction-variables.css`)),
  ];
  const utilityCssFiles = themes.map((t) => path.join(repoRoot, `styles/css/themes/${t}/utility-classes.css`));
  const customMediaCssFiles = [path.join(repoRoot, 'styles/css/core/custom-media-breakpoints.css')];

  const cssAnalysis = analyzeCompiledCss({
    coreCss,
    coreSourceMap,
    corePath,
    abstractionCssFiles,
    utilityCssFiles,
    customMediaCssFiles,
    knownTokenCssVars: new Set(Object.keys(cssVarToPath)),
    componentDirs,
    repoRoot,
  });

  const composedComponentsByDir = scanComposedComponents({ componentDirs, repoRoot });

  return crossReferenceTokensAndCss({
    tokens,
    cssVarToPath,
    cssAnalysis,
    composedComponentsByDir,
  });
}

/**
 * Builds the serializable page-context payload for a single Gatsby component doc page.
 * Includes direct tokens, inherited style tokens (e.g. `Nav` tokens for `Tabs`),
 * composed component links, and hardcoded SCSS warnings.
 *
 * @param {Object} manifest - Manifest returned by `analyzeTokens`.
 * @param {Object} params - Component page metadata.
 * @param {string} params.componentDirName - Directory name under `src/` (e.g. `'Tabs'`).
 * @param {string[]} [params.frontmatterComponents=[]] - Frontmatter `components` array.
 * @param {Object.<string, string>} [params.componentSlugMap={}] - Map of component name to Gatsby slug.
 * @returns {Object} Compact page payload for `ComponentVariablesTable`.
 */
function getTokensForComponentPage(
  manifest,
  { componentDirName, frontmatterComponents = [], componentSlugMap = {} },
) {
  const candidateNames = Array.from(new Set([componentDirName, ...frontmatterComponents].filter(Boolean)));
  const componentIndexKeys = Object.keys(manifest.components || {});

  const resolveKey = (name) => componentIndexKeys.find((k) => k.toLowerCase() === name.toLowerCase());

  const tokenRowsMap = new Map();
  const inheritedSet = new Set();
  const composedSet = new Set();
  const hardcodedList = [];
  const seenHardcoded = new Set();

  const serializeToken = (token, relation, inheritedFrom = null) => ({
    path: token.path,
    cssVar: token.cssVar,
    type: token.type,
    category: token.category,
    description: token.description,
    sourceFile: token.sourceFile,
    layer: token.layer,
    tier: token.tier,
    component: token.component,
    rawValue: token.rawValue,
    values: token.values,
    modify: token.modify,
    references: token.references,
    referencedBy: token.referencedBy,
    states: token.states,
    diagnostics: token.diagnostics,
    directCssUsages: token.directCssUsages.slice(0, 30),
    transitiveCssUsages: token.transitiveCssUsages.slice(0, 30),
    totalUsageCount: token.directCssUsages.length + token.transitiveCssUsages.length,
    relation,
    inheritedFrom,
  });

  candidateNames.forEach((name) => {
    const key = resolveKey(name);
    const compEntry = key ? manifest.components[key] : null;
    if (!compEntry) {
      return;
    }

    compEntry.directTokens.forEach((tokenPath) => {
      const token = manifest.tokens[tokenPath];
      if (token && !tokenRowsMap.has(tokenPath)) {
        tokenRowsMap.set(tokenPath, serializeToken(token, 'direct', null));
      }
    });

    compEntry.inheritedStyleComponents.forEach((parentComp) => {
      if (!candidateNames.some((c) => c.toLowerCase() === parentComp.toLowerCase())) {
        inheritedSet.add(parentComp);
      }
    });

    compEntry.composedComponents.forEach((childComp) => {
      if (!candidateNames.some((c) => c.toLowerCase() === childComp.toLowerCase())) {
        composedSet.add(childComp);
      }
    });

    compEntry.hardcodedValues.forEach((item) => {
      const hKey = `${item.scssOrigin}|${item.selector}|${item.property}|${item.value}`;
      if (!seenHardcoded.has(hKey)) {
        seenHardcoded.add(hKey);
        hardcodedList.push(item);
      }
    });
  });

  // Include inherited style component tokens (e.g. `Nav` tokens on `Tabs`)
  inheritedSet.forEach((inheritedComp) => {
    const key = resolveKey(inheritedComp);
    const inheritedEntry = key ? manifest.components[key] : null;
    if (!inheritedEntry) {
      return;
    }

    inheritedEntry.directTokens.forEach((tokenPath) => {
      const token = manifest.tokens[tokenPath];
      if (!token || tokenRowsMap.has(tokenPath)) {
        return;
      }
      // For Button inheritance on wrapper components, keep base/structural tokens
      // unless Button itself is one of the documented components.
      if (inheritedComp === 'Button' && token.path.includes('.btn.') && token.category === 'color') {
        return;
      }
      tokenRowsMap.set(tokenPath, serializeToken(token, 'inherited', inheritedComp));
    });
  });

  const tokensList = Array.from(tokenRowsMap.values()).sort((a, b) => {
    if (a.relation !== b.relation) {
      return a.relation === 'direct' ? -1 : 1;
    }
    return a.path.localeCompare(b.path);
  });

  const isWarningDiagnostic = (diag) => (
    diag === 'unused' || diag === 'no-direct-usage' || diag.startsWith('variant-only:')
  );

  const inheritedComponents = Array.from(inheritedSet).sort().map((name) => ({
    name,
    slug: componentSlugMap[name] || componentSlugMap[name.toLowerCase()] || null,
  }));

  const composedComponents = Array.from(composedSet).sort().map((name) => ({
    name,
    slug: componentSlugMap[name] || componentSlugMap[name.toLowerCase()] || null,
  }));

  return {
    componentDirName,
    tokens: tokensList,
    inheritedComponents,
    composedComponents,
    hardcodedValues: hardcodedList,
    summary: {
      total: tokensList.length,
      direct: tokensList.filter((t) => t.relation === 'direct').length,
      inherited: tokensList.filter((t) => t.relation === 'inherited').length,
      warnings: tokensList.filter((t) => t.diagnostics.some(isWarningDiagnostic)).length,
      hardcoded: hardcodedList.length,
    },
  };
}

/**
 * Formats a human-readable CLI audit report for a manifest (optionally filtered to one component).
 *
 * @param {Object} manifest - Manifest from `analyzeTokens`.
 * @param {Object} [options] - Formatting options.
 * @param {string} [options.component] - Optional component name filter.
 * @returns {{ reportText: string, hasStrictFailures: boolean }} Report string and strict status flag.
 */
function formatAuditReport(manifest, { component } = {}) {
  const lines = [];
  const allTokens = Object.values(manifest.tokens);
  const componentKeys = Object.keys(manifest.components || {});

  const matchedKey = component
    ? componentKeys.find((k) => k.toLowerCase() === component.toLowerCase())
    : null;

  const targetTokens = component
    ? allTokens.filter((t) => {
      if (t.component && t.component.toLowerCase() === component.toLowerCase()) {
        return true;
      }
      if (matchedKey && manifest.components[matchedKey]?.directTokens.includes(t.path)) {
        return true;
      }
      return false;
    })
    : allTokens;

  const targetHardcoded = component
    ? manifest.hardcodedValues.filter((h) => h.component.toLowerCase() === component.toLowerCase())
    : manifest.hardcodedValues;

  const unused = targetTokens.filter((t) => t.diagnostics.includes('unused'));
  const noDirectUsage = targetTokens.filter((t) => t.diagnostics.includes('no-direct-usage'));
  const variantOnly = targetTokens.filter(
    (t) => !t.diagnostics.includes('no-direct-usage') && t.diagnostics.some((d) => d.startsWith('variant-only:')),
  );
  const multiState = targetTokens.filter(
    (t) => t.diagnostics.some((d) => d.startsWith('shared-across-states:') || d.startsWith('cross-variant:')),
  );

  const scopeLabel = component ? `Component: ${matchedKey || component}` : 'All Paragon Design Tokens';
  lines.push(chalk.bold.cyan(`\nParagon Token ↔ CSS AST Audit (${scopeLabel})`));
  lines.push(chalk.gray(`Tokens inspected: ${targetTokens.length}`));

  if (matchedKey && manifest.components[matchedKey]) {
    const compInfo = manifest.components[matchedKey];
    if (compInfo.inheritedStyleComponents.length > 0) {
      lines.push(chalk.gray(`Inherited style components: ${compInfo.inheritedStyleComponents.join(', ')}`));
    }
    if (compInfo.composedComponents.length > 0) {
      lines.push(chalk.gray(`Composed JS components: ${compInfo.composedComponents.join(', ')}`));
    }
  }

  if (noDirectUsage.length > 0) {
    lines.push(chalk.yellow.bold(`\n⚠ No direct CSS usage (${noDirectUsage.length}):`));
    noDirectUsage.forEach((t) => {
      const via = t.transitiveCssUsages.slice(0, 3)
        .map((u) => `${u.selector} (${u.scssOrigin}) via ${u.viaToken}`)
        .join('; ');
      lines.push(`  - ${chalk.yellow(t.path)} (${t.cssVar})`);
      if (via) {
        lines.push(`    ${chalk.gray(`Only reached via alias: ${via}`)}`);
      }
    });
  }

  if (variantOnly.length > 0) {
    lines.push(chalk.yellow.bold(`\n⚠ Restricted to single modifier variant (${variantOnly.length}):`));
    variantOnly.forEach((t) => {
      const tag = t.diagnostics.find((d) => d.startsWith('variant-only:'));
      lines.push(`  - ${chalk.yellow(t.path)} [${tag}]`);
    });
  }

  if (unused.length > 0) {
    lines.push(chalk.red.bold(`\n✖ Unused tokens (${unused.length}):`));
    unused.slice(0, 50).forEach((t) => {
      lines.push(`  - ${chalk.red(t.path)} (${t.sourceFile})`);
    });
    if (unused.length > 50) {
      lines.push(chalk.gray(`  ... and ${unused.length - 50} more`));
    }
  }

  if (multiState.length > 0) {
    lines.push(chalk.blue.bold(`\nℹ Multi-state / cross-variant blast radius (${multiState.length}):`));
    multiState.slice(0, 30).forEach((t) => {
      const flags = t.diagnostics
        .filter((d) => d.startsWith('shared-across-states:') || d.startsWith('cross-variant:'))
        .join(', ');
      lines.push(`  - ${chalk.blue(t.path)} (${t.directCssUsages.length} CSS rules) [${flags}]`);
    });
    if (multiState.length > 30) {
      lines.push(chalk.gray(`  ... and ${multiState.length - 30} more`));
    }
  }

  if (targetHardcoded.length > 0) {
    lines.push(chalk.yellow.bold(`\n⚠ Hardcoded SCSS values (${targetHardcoded.length}):`));
    targetHardcoded.slice(0, 40).forEach((h) => {
      lines.push(`  - ${h.scssOrigin}: ${h.selector} { ${h.property}: ${h.value}; }`);
    });
    if (targetHardcoded.length > 40) {
      lines.push(chalk.gray(`  ... and ${targetHardcoded.length - 40} more`));
    }
  }

  if (!component && manifest.unmatchedCssVars.length > 0) {
    lines.push(chalk.yellow.bold(`\n⚠ Unmatched --pgn-* CSS variables (${manifest.unmatchedCssVars.length}):`));
    manifest.unmatchedCssVars.slice(0, 30).forEach((cssVar) => {
      lines.push(`  - ${cssVar}`);
    });
  }

  const hasStrictFailures = unused.length > 0
    || noDirectUsage.length > 0
    || targetHardcoded.length > 0
    || (!component && manifest.unmatchedCssVars.length > 0);

  return {
    reportText: lines.join('\n'),
    hasStrictFailures,
  };
}

/**
 * CLI executor for `paragon audit-tokens`.
 *
 * @param {string[]} commandArgs - Raw CLI arguments after `audit-tokens`.
 * @returns {Promise<Object>} Generated manifest.
 */
async function auditTokensCommand(commandArgs = []) {
  const {
    out,
    component,
    format,
    themes,
    strict,
  } = minimist(commandArgs, {
    alias: {
      out: 'o',
      component: 'c',
      format: 'f',
      themes: 't',
    },
    default: {
      out: '',
      component: '',
      format: 'text',
      themes: 'light',
      strict: false,
    },
    boolean: ['strict'],
  });

  const themesList = Array.isArray(themes)
    ? themes
    : String(themes || 'light').split(',').map((t) => t.trim()).filter(Boolean);

  const manifest = await analyzeTokens({ themes: themesList });

  if (out) {
    const resolvedOut = path.resolve(process.cwd(), out);
    fs.mkdirSync(path.dirname(resolvedOut), { recursive: true });
    fs.writeFileSync(resolvedOut, `${JSON.stringify(manifest, null, 2)}\n`);
    if (format !== 'json') {
      console.log(chalk.green(`Wrote token usage manifest to ${resolvedOut}`));
    }
  }

  const { reportText, hasStrictFailures } = formatAuditReport(manifest, {
    component: component || undefined,
  });

  if (format === 'json') {
    const outputPayload = component
      ? {
        component,
        tokens: Object.values(manifest.tokens).filter(
          (t) => (t.component && t.component.toLowerCase() === component.toLowerCase()),
        ),
        hardcodedValues: manifest.hardcodedValues.filter(
          (h) => h.component.toLowerCase() === component.toLowerCase(),
        ),
      }
      : manifest;
    console.log(JSON.stringify(outputPayload, null, 2));
  } else {
    console.log(reportText);
  }

  if (strict && hasStrictFailures) {
    throw new Error('Token audit failed in --strict mode.');
  }

  return manifest;
}

module.exports = {
  REPO_ROOT,
  toRepoRelativePath,
  getComponentDirectories,
  extractTokenReferences,
  extractCssVarNames,
  extractSelectorStates,
  stripInteractivePseudos,
  classifyTokenSource,
  buildTokenGraphFromDictionaries,
  loadStyleDictionaryDictionaries,
  compileCoreScss,
  stripVarExpressions,
  detectHardcodedDeclaration,
  analyzeCompiledCss,
  scanComposedComponents,
  crossReferenceTokensAndCss,
  analyzeTokens,
  getTokensForComponentPage,
  formatAuditReport,
  auditTokensCommand,
};
