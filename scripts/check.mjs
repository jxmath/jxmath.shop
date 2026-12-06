// Run with `npm run check`. Static sanity checks so a broken page never reaches the live site.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = new URL("..", import.meta.url).pathname;
const APP = join(ROOT, "app");
const AD_HOST = "profitableratecpmnetwork.com";
const TOKENS = ["--bg", "--surface", "--surface-2", "--line", "--text", "--muted", "--accent", "--on-accent"];

const failures = [];
const fail = (message) => failures.push(message);
const read = (path) => readFileSync(path, "utf8");

// 1. every script parses
const scripts = readdirSync(join(APP, "js")).map((name) => join(APP, "js", name));
for (const file of scripts) {
    try { execFileSync(process.execPath, ["--check", file], { stdio: "pipe" }); } catch (error) { fail(`syntax error in ${file}\n${error.stderr}`); }
}

// 2. every app page: theme before paint, ad tag, themes.css before style.css, local assets exist and share one version
const pages = [...readdirSync(APP).filter((name) => name.endsWith(".html")).map((name) => join(APP, name)), join(ROOT, "404.html")];
const versions = new Set();
for (const page of pages) {
    const html = read(page);
    const name = page.replace(ROOT, "");
    if (!html.includes("js/theme.js")) fail(`${name}: missing js/theme.js`);
    if (!html.includes("js/page-loader.js")) fail(`${name}: missing js/page-loader.js (the load cover would never lift)`);
    if (!html.includes(AD_HOST)) fail(`${name}: missing ad script`);
    const themes = html.indexOf("css/themes.css");
    const style = html.indexOf("css/style.css");
    if (style !== -1 && (themes === -1 || themes > style)) fail(`${name}: css/themes.css must load before css/style.css`);
    for (const [, path, version] of html.matchAll(/(?:href|src)="((?:css|js)\/[\w.-]+)\?v=(\d+)"/g)) {
        versions.add(version);
        if (!existsSync(join(APP, path))) fail(`${name}: ${path} does not exist`);
    }
    for (const [, path] of html.matchAll(/(?:href|src)="((?:css|js)\/[\w.-]+\.(?:css|js))"/g)) fail(`${name}: ${path} has no ?v= cache-bust`);
}
if (versions.size > 1) fail(`asset versions disagree: ${[...versions].join(", ")}`);

// 3. every theme defines every token, and the settings swatches match the CSS
const css = read(join(APP, "css", "themes.css"));
const cssThemes = [...css.matchAll(/\[data-theme="(\w+)"\]\s*\{([^}]*)\}/g)];
for (const [, id, body] of cssThemes) {
    for (const token of TOKENS) if (!new RegExp(`${token}:`).test(body)) fail(`theme "${id}" is missing ${token}`);
}
const settingsSource = read(join(APP, "js", "settings.js"));
const swatchIds = [...settingsSource.matchAll(/\{ id: "(\w+)", name:/g)].map((match) => match[1]).sort();
const cssIds = [...new Set(cssThemes.map((match) => match[1]))].sort();
if (swatchIds.join() !== cssIds.join()) fail(`settings.js themes [${swatchIds}] do not match themes.css [${cssIds}]`);

// 4. every tab cloak icon exists on disk
for (const [, icon] of settingsSource.matchAll(/icon: "(images\/cloaks\/[^"]+)"/g)) {
    if (!existsSync(join(APP, icon))) fail(`missing cloak icon ${icon}`);
}

if (failures.length) {
    console.error(`\n${failures.length} problem(s):\n- ${failures.join("\n- ")}\n`);
    process.exit(1);
}
console.log(`ok: ${scripts.length} scripts, ${pages.length} pages, ${cssIds.length} themes`);
