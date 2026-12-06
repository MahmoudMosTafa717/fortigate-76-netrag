import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const srcDir = path.join(__dirname, 'src');
const distDir = path.join(__dirname, 'dist');
const assetsDir = path.join(distDir, 'assets');

fs.rmSync(distDir, { recursive: true, force: true });
fs.mkdirSync(assetsDir, { recursive: true });

// 1. Copy CSS bundle
const cssContent = fs.readFileSync(path.join(srcDir, 'styles.css'), 'utf8');
fs.writeFileSync(path.join(assetsDir, 'styles.css'), cssContent, 'utf8');

// 2. Collect vendor CJS production modules + app TypeScript modules
const modules = {};

modules['scheduler'] = fs.readFileSync(
  path.join(__dirname, 'node_modules/scheduler/cjs/scheduler.production.min.js'),
  'utf8'
);
modules['react'] = fs.readFileSync(
  path.join(__dirname, 'node_modules/react/cjs/react.production.min.js'),
  'utf8'
);
modules['react/jsx-runtime'] = fs.readFileSync(
  path.join(__dirname, 'node_modules/react/cjs/react-jsx-runtime.production.min.js'),
  'utf8'
);
modules['react-dom'] = fs.readFileSync(
  path.join(__dirname, 'node_modules/react-dom/cjs/react-dom.production.min.js'),
  'utf8'
);
modules['react-dom/client'] = `
var m = require('react-dom');
exports.createRoot = m.createRoot;
exports.hydrateRoot = m.hydrateRoot;
`;
modules['./src/styles.css'] = `module.exports = {};`;

function walkTsFiles(dir) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...walkTsFiles(full));
    } else if (/\.(ts|tsx)$/.test(entry.name)) {
      files.push(full);
    }
  }
  return files;
}

for (const filePath of walkTsFiles(srcDir)) {
  const relFromRoot =
    './' +
    path
      .relative(__dirname, filePath)
      .replace(/\\/g, '/')
      .replace(/\.(ts|tsx)$/, '');

  const source = fs.readFileSync(filePath, 'utf8');
  const transpiled = ts.transpileModule(source, {
    fileName: filePath,
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX,
      esModuleInterop: true,
      isolatedModules: true,
    },
  });

  modules[relFromRoot] = transpiled.outputText;
}

// 3. Emit self-contained browser bundle with CommonJS path resolver
const moduleEntries = Object.entries(modules)
  .map(
    ([id, code]) =>
      `${JSON.stringify(id)}: function(module, exports, require) {\n${code}\n}`
  )
  .join(',\n');

const bundleJs = `(function() {
  var process = { env: { NODE_ENV: 'production' } };
  var modules = {
${moduleEntries}
  };
  var cache = {};

  function normalizePath(baseId, req) {
    if (!req.startsWith('.')) return req;
    var baseParts = baseId.split('/').slice(0, -1);
    var reqParts = req.split('/');
    for (var i = 0; i < reqParts.length; i++) {
      var seg = reqParts[i];
      if (seg === '.' || seg === '') continue;
      if (seg === '..') baseParts.pop();
      else baseParts.push(seg);
    }
    var joined = baseParts.join('/');
    if (!joined.startsWith('./')) joined = './' + joined;
    return joined;
  }

  function loadModule(id) {
    if (cache[id]) return cache[id].exports;
    var fn = modules[id];
    if (!fn && id.endsWith('.css')) {
      return {};
    }
    if (!fn) {
      throw new Error('Module not found in bundle: ' + id);
    }
    var mod = { exports: {} };
    cache[id] = mod;
    fn(mod, mod.exports, function(req) {
      return loadModule(normalizePath(id, req));
    });
    return mod.exports;
  }

  loadModule('./src/main');
})();
`;

fs.writeFileSync(path.join(assetsDir, 'app.js'), bundleJs, 'utf8');

// 4. Generate production index.html with SEO, OpenGraph, and inline SVG favicon (zero 404s)
const faviconSvg = encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="7" fill="#ee3124"/><path d="M16 5l9 3.5V16c0 5.5-3.8 9.7-9 11.5C10.8 25.7 7 21.5 7 16V8.5L16 5z" fill="none" stroke="#fff" stroke-width="2.2"/><path d="M12.5 16l2.5 2.5 4.8-5" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`
);

const indexHtml = `<!doctype html>
<html lang="en" data-theme="dark">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta
      name="description"
      content="FortiGate 7.6 NetRAG — Zero-hallucination bilingual Arabic & English Source-of-Truth RAG chatbot over FortiGate Administration (FortiOS 7.6) with Hybrid BM25 + Gemini Embeddings, Multi-LLM Failover Factory, and live PDF Page Inspector."
    />
    <meta property="og:title" content="FortiGate 7.6 NetRAG — Verified Source-of-Truth Assistant" />
    <meta
      property="og:description"
      content="Ask anything in Arabic or English about FortiOS 7.6 with clickable page citations and live GUI/diagram previews."
    />
    <meta name="theme-color" content="#090c10" />
    <link rel="icon" type="image/svg+xml" href="data:image/svg+xml,${faviconSvg}" />
    <title>FortiGate 7.6 NetRAG — Verified Source-of-Truth Assistant</title>
    <link rel="preconnect" href="https://fonts.googleapis.com" />
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
    <link
      rel="preload"
      as="style"
      href="https://fonts.googleapis.com/css2?family=IBM+Plex+Sans+Arabic:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500;600&family=Space+Grotesk:wght@500;600;700&display=swap"
    />
    <link
      href="https://fonts.googleapis.com/css2?family=IBM+Plex+Sans+Arabic:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500;600&family=Space+Grotesk:wght@500;600;700&display=swap"
      rel="stylesheet"
      media="print"
      onload="this.media='all'"
    />
    <noscript>
      <link
        href="https://fonts.googleapis.com/css2?family=IBM+Plex+Sans+Arabic:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500;600&family=Space+Grotesk:wght@500;600;700&display=swap"
        rel="stylesheet"
      />
    </noscript>
    <link rel="stylesheet" href="/assets/styles.css" />
  </head>
  <body>
    <div id="root"></div>
    <script defer src="/assets/app.js"></script>
  </body>
</html>
`;

fs.writeFileSync(path.join(distDir, 'index.html'), indexHtml, 'utf8');
console.log('Built frontend/dist successfully:', {
  jsBytes: Buffer.byteLength(bundleJs),
  cssBytes: Buffer.byteLength(cssContent),
});
