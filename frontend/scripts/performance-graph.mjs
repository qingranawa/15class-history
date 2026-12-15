import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const manifestPath = ".vite/manifest.json";
const javaScriptExtension = /\.(?:m?js)$/i;
const cssExtension = /\.css$/i;

function listFiles(root, relative = "") {
  return fs
    .readdirSync(path.join(root, relative), { withFileTypes: true })
    .flatMap((entry) => {
      const child = relative ? `${relative}/${entry.name}` : entry.name;
      if (entry.isDirectory()) return listFiles(root, child);
      assert.ok(entry.isFile(), `unsupported build output entry: ${child}`);
      return [child];
    })
    .sort();
}

function parseAttributes(source) {
  const attributes = new Map();
  const pattern = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
  for (const match of source.matchAll(pattern)) {
    attributes.set(
      match[1].toLowerCase(),
      match[2] ?? match[3] ?? match[4] ?? "",
    );
  }
  return attributes;
}

function srcsetUrls(srcset) {
  const urls = [];
  let offset = 0;
  while (offset < srcset.length) {
    while (offset < srcset.length && /[\s,]/.test(srcset[offset])) offset += 1;
    if (offset >= srcset.length) break;
    const start = offset;
    while (offset < srcset.length && !/\s/.test(srcset[offset])) offset += 1;
    const url = srcset.slice(start, offset).replace(/,+$/, "");
    if (url) urls.push(url);
    while (offset < srcset.length && srcset[offset] !== ",") offset += 1;
    if (srcset[offset] === ",") offset += 1;
  }
  return urls;
}

function htmlResourceReferences(html) {
  const references = [];
  const inlineStyles = [];
  const tagPattern =
    /<(script|link|img|source|video|audio|object|embed)\b([^>]*)>/gi;
  const linkRelations = new Set([
    "stylesheet",
    "modulepreload",
    "preload",
    "icon",
    "apple-touch-icon",
    "mask-icon",
  ]);

  for (const match of html.matchAll(tagPattern)) {
    const tag = match[1].toLowerCase();
    const attributes = parseAttributes(match[2]);
    if (tag === "link") {
      const relations = (attributes.get("rel") || "")
        .toLowerCase()
        .split(/\s+/);
      if (
        relations.some((relation) => linkRelations.has(relation)) &&
        attributes.has("href")
      )
        references.push(attributes.get("href"));
      continue;
    }
    if (attributes.has("src")) references.push(attributes.get("src"));
    if (tag === "video" && attributes.has("poster"))
      references.push(attributes.get("poster"));
    if ((tag === "img" || tag === "source") && attributes.has("srcset")) {
      references.push(...srcsetUrls(attributes.get("srcset")));
    }
    if (tag === "object" && attributes.has("data"))
      references.push(attributes.get("data"));
  }

  for (const match of html.matchAll(/<[a-z][^>]*>/gi)) {
    const attributes = parseAttributes(match[0].slice(1, -1));
    if (attributes.has("style")) inlineStyles.push(attributes.get("style"));
  }
  for (const match of html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi))
    inlineStyles.push(match[1]);
  return { references, inlineStyles };
}

function cssResourceReferences(css) {
  const uncommented = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const references = [];
  const pattern = /url\(\s*(?:"([^"\n]*)"|'([^'\n]*)'|([^)'"\s][^)]*?))\s*\)/gi;
  for (const match of uncommented.matchAll(pattern)) {
    const value = match[1] ?? match[2] ?? match[3] ?? "";
    if (value) references.push(value.trim().replace(/\\([\\'"()\s])/g, "$1"));
  }
  return references;
}

function resolveOutputFile(reference, files, label) {
  if (typeof reference !== "string" || !reference.trim()) return null;
  const clean = reference.trim().split(/[?#]/, 1)[0];
  if (!clean || /^(?:https?:|data:|blob:|javascript:|\/\/|#)/i.test(clean))
    return null;

  let decoded;
  try {
    decoded = decodeURIComponent(clean);
  } catch {
    assert.fail(`${label} contains a malformed URL-encoded path: ${reference}`);
  }
  const relative = path.posix.normalize(
    decoded.replace(/^\/+/, "").replace(/^(?:\.\/)+/, ""),
  );
  assert.ok(
    relative && relative !== "." && !relative.startsWith("../"),
    `${label} escapes the build output: ${reference}`,
  );
  assert.ok(
    files.has(relative),
    `${label} references missing output file: ${relative}`,
  );
  return relative;
}

function resolveCssOutputFile(reference, cssFile, files, label) {
  if (typeof reference !== "string" || !reference.trim()) return null;
  const clean = reference.trim().split(/[?#]/, 1)[0];
  if (!clean || /^(?:https?:|data:|blob:|javascript:|\/\/|#)/i.test(clean))
    return null;
  const fromOutputRoot = clean.startsWith("/")
    ? clean
    : path.posix.join(path.posix.dirname(cssFile), clean);
  return resolveOutputFile(fromOutputRoot, files, label);
}

function entryFiles(entry, files, label) {
  const result = new Set();
  for (const field of [
    entry.file,
    ...(entry.css || []),
    ...(entry.assets || []),
  ]) {
    const file = resolveOutputFile(field, files, label);
    if (file) result.add(file);
  }
  return result;
}

export function analyzeViteBuild(outputRoot) {
  const artifactFiles = listFiles(outputRoot);
  const fileSet = new Set(artifactFiles);
  assert.ok(fileSet.has("index.html"), "Vite build must contain index.html");
  assert.ok(
    fileSet.has(manifestPath),
    `Vite build manifest ${manifestPath} is required to budget static and dynamic dependencies`,
  );

  const manifest = JSON.parse(
    fs.readFileSync(path.join(outputRoot, manifestPath), "utf8"),
  );
  assert.ok(
    manifest && typeof manifest === "object" && !Array.isArray(manifest),
    "Vite build manifest must be an object",
  );
  const entries = Object.entries(manifest);
  const byFile = new Map();
  for (const [key, entry] of entries) {
    assert.ok(
      entry && typeof entry === "object",
      `invalid Vite manifest entry: ${key}`,
    );
    assert.ok(
      typeof entry.file === "string",
      `Vite manifest entry ${key} has no output file`,
    );
    resolveOutputFile(entry.file, fileSet, `Vite manifest entry ${key}`);
    for (const field of ["imports", "dynamicImports", "css", "assets"]) {
      if (entry[field] !== undefined)
        assert.ok(
          Array.isArray(entry[field]),
          `Vite manifest entry ${key}.${field} must be an array`,
        );
    }
    const keys = byFile.get(entry.file) || [];
    keys.push(key);
    byFile.set(entry.file, keys);
  }

  const html = fs.readFileSync(path.join(outputRoot, "index.html"), "utf8");
  const directFiles = new Set(["index.html"]);
  const directScriptFiles = new Set();
  const htmlReferences = htmlResourceReferences(html);
  for (const reference of htmlReferences.references) {
    const file = resolveOutputFile(reference, fileSet, "index.html");
    if (!file) continue;
    directFiles.add(file);
    if (javaScriptExtension.test(file)) directScriptFiles.add(file);
  }
  for (const style of htmlReferences.inlineStyles) {
    for (const reference of cssResourceReferences(style)) {
      const file = resolveOutputFile(
        reference,
        fileSet,
        "index.html inline style",
      );
      if (file) directFiles.add(file);
    }
  }

  const htmlEntries = entries.filter(
    ([key, entry]) =>
      entry.isEntry && (key === "index.html" || entry.src === "index.html"),
  );
  assert.equal(
    htmlEntries.length,
    1,
    "the SPA must have exactly one Vite HTML entry; update the budget model before adding more entries",
  );
  const initialEntryKeys = new Set();
  for (const [, entry] of htmlEntries) {
    if (javaScriptExtension.test(entry.file)) {
      const matchingKeys = byFile.get(entry.file) || [];
      assert.ok(
        matchingKeys.length > 0,
        `HTML entry points to untracked JavaScript: ${entry.file}`,
      );
      for (const key of matchingKeys) initialEntryKeys.add(key);
    }
  }
  for (const file of directScriptFiles) {
    const keys = byFile.get(file) || [];
    assert.ok(
      keys.length > 0,
      `index.html JavaScript is missing from the Vite manifest: ${file}`,
    );
    for (const key of keys) initialEntryKeys.add(key);
  }
  assert.ok(
    initialEntryKeys.size > 0,
    "index.html must load a JavaScript entry",
  );

  function staticEntryKeys(startKeys) {
    const visited = new Set();
    const visit = (key) => {
      if (visited.has(key)) return;
      const entry = manifest[key];
      assert.ok(entry, `Vite manifest references missing entry: ${key}`);
      visited.add(key);
      for (const imported of entry.imports || []) visit(imported);
    };
    for (const key of startKeys) visit(key);
    return visited;
  }

  function filesForEntries(keys) {
    const files = new Set();
    for (const key of keys) {
      for (const file of entryFiles(
        manifest[key],
        fileSet,
        `Vite manifest entry ${key}`,
      ))
        files.add(file);
    }
    return files;
  }

  function includeCssResources(files, label) {
    const pending = [...files].filter((file) => cssExtension.test(file));
    const visited = new Set();
    while (pending.length) {
      const cssFile = pending.pop();
      if (visited.has(cssFile)) continue;
      visited.add(cssFile);
      const css = fs.readFileSync(path.join(outputRoot, cssFile), "utf8");
      for (const reference of cssResourceReferences(css)) {
        const file = resolveCssOutputFile(
          reference,
          cssFile,
          fileSet,
          `${label} CSS ${cssFile}`,
        );
        if (!file) continue;
        files.add(file);
        if (cssExtension.test(file) && !visited.has(file)) pending.push(file);
      }
    }
  }

  const initialKeys = staticEntryKeys(initialEntryKeys);
  const initialFiles = filesForEntries(initialKeys);
  for (const file of directFiles) initialFiles.add(file);
  includeCssResources(initialFiles, "initial graph");

  const dynamicRoutes = [];
  const dynamicJavaScriptFiles = new Set();
  const discoveredDynamicPaths = new Set();
  function visitDynamicEntry(key, alreadyLoadedFiles, alreadyLoadedKeys, parentPath) {
    assert.ok(
      manifest[key],
      `Vite manifest references missing dynamic entry: ${key}`,
    );
    if (alreadyLoadedKeys.has(key)) return;
    const routePath = [...parentPath, key];
    const routePathId = JSON.stringify(routePath);
    if (discoveredDynamicPaths.has(routePathId)) return;
    discoveredDynamicPaths.add(routePathId);
    const routeKeys = staticEntryKeys([key]);
    const newKeys = [...routeKeys].filter((staticKey) => !alreadyLoadedKeys.has(staticKey));
    const loadedKeys = new Set([...alreadyLoadedKeys, ...newKeys]);
    const routeFiles = filesForEntries(routeKeys);
    includeCssResources(routeFiles, `dynamic route ${routePath.join(" -> ")}`);
    const loadedFiles = new Set([...alreadyLoadedFiles, ...routeFiles]);
    const incrementalFiles = [...loadedFiles]
      .filter((file) => !initialFiles.has(file))
      .sort();
    for (const file of incrementalFiles) {
      if (javaScriptExtension.test(file)) dynamicJavaScriptFiles.add(file);
    }
    dynamicRoutes.push({
      entry: key,
      path: routePath,
      files: incrementalFiles,
    });
    // A chunk importing the already-running app shell must not cause the
    // shell's other (independent) routes to appear as nested business loads.
    for (const staticKey of newKeys) {
      for (const imported of manifest[staticKey].dynamicImports || []) {
        visitDynamicEntry(imported, loadedFiles, loadedKeys, routePath);
      }
    }
  }
  for (const key of initialKeys) {
    for (const imported of manifest[key].dynamicImports || [])
      visitDynamicEntry(imported, new Set(), initialKeys, []);
  }

  const allJavaScriptFiles = artifactFiles.filter((file) =>
    javaScriptExtension.test(file),
  );
  const initialJavaScriptFiles = [...initialFiles]
    .filter((file) => javaScriptExtension.test(file))
    .sort();
  const unreferencedJavaScriptFiles = allJavaScriptFiles.filter(
    (file) => !initialFiles.has(file) && !dynamicJavaScriptFiles.has(file),
  );

  return {
    artifactFiles,
    initialFiles: [...initialFiles].sort(),
    initialJavaScriptFiles,
    initialCssFiles: [...initialFiles]
      .filter((file) => cssExtension.test(file))
      .sort(),
    initialOtherAssetFiles: [...initialFiles]
      .filter(
        (file) =>
          file !== "index.html" &&
          !javaScriptExtension.test(file) &&
          !cssExtension.test(file),
      )
      .sort(),
    dynamicJavaScriptFiles: [...dynamicJavaScriptFiles].sort(),
    dynamicRoutes: dynamicRoutes.sort((a, b) =>
      a.path.join("\0").localeCompare(b.path.join("\0")),
    ),
    unreferencedJavaScriptFiles,
  };
}
