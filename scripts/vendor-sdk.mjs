#!/usr/bin/env node
/**
 * Packs the Mulla Node SDK into vendor/ and points package.json at it.
 *
 * Why: the app uses SDK features that aren't released to npm yet. A packed copy keeps installs
 * reproducible (CI, Docker, other machines) instead of following a sibling folder. Once the
 * features are on npm, replace the dependency with "@mulla/nodejs": "^<version>" and delete vendor/.
 *
 * Usage: npm run sdk:vendor [-- <path to mulla-node>]   (default: ../mulla-node)
 * Then:  npm install
 */
import { execSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync, mkdirSync, copyFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const appDir = resolve(import.meta.dirname, "..");
const sdkDir = resolve(appDir, process.argv[2] ?? "../mulla-node");
const vendorDir = join(appDir, "vendor");
const run = (cmd, cwd) => execSync(cmd, { cwd, stdio: ["ignore", "pipe", "inherit"] }).toString().trim();

const sdkPkg = JSON.parse(readFileSync(join(sdkDir, "package.json"), "utf8"));
if (sdkPkg.name !== "@mulla/nodejs") throw new Error(`${sdkDir} is not the @mulla/nodejs package.`);

const dirty = run("git status --porcelain", sdkDir);
if (dirty) {
  console.error(`Refusing to pack: ${sdkDir} has uncommitted changes. Commit them so the vendored copy maps to a commit.`);
  process.exit(1);
}
const commit = run("git rev-parse --short HEAD", sdkDir);

console.log(`Building @mulla/nodejs at ${commit}…`);
run("npm run build", sdkDir);

const tmp = mkdtempSync(join(tmpdir(), "mulla-sdk-"));
// npm ≤ 11 prints an array; npm 12 prints an object keyed by package name.
const packOutput = JSON.parse(run(`npm pack --json --pack-destination "${tmp}"`, sdkDir));
const packed = Array.isArray(packOutput) ? packOutput[0] : packOutput[sdkPkg.name];
if (!packed?.filename) throw new Error(`Unexpected npm pack output: ${JSON.stringify(packOutput).slice(0, 200)}`);
const fileName = `mulla-nodejs-${commit}.tgz`;

mkdirSync(vendorDir, { recursive: true });
for (const old of readdirSync(vendorDir).filter((f) => f.startsWith("mulla-nodejs-") && f.endsWith(".tgz"))) {
  rmSync(join(vendorDir, old));
}
try {
  renameSync(join(tmp, packed.filename), join(vendorDir, fileName));
} catch {
  copyFileSync(join(tmp, packed.filename), join(vendorDir, fileName)); // across drives on Windows
}
rmSync(tmp, { recursive: true, force: true });

const pkgPath = join(appDir, "package.json");
const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
pkg.dependencies["@mulla/nodejs"] = `file:vendor/${fileName}`;
writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + "\n");

console.log(`Vendored @mulla/nodejs ${sdkPkg.version} (${commit}) → vendor/${fileName}`);
console.log("Now run: npm install");
