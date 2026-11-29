#!/usr/bin/env node
// patch-guest-modules.mjs — apply the DSH-Android native-bridge patches to a
// freshly-installed guest node_modules tree. Node port of the python original
// (node exists everywhere: PC, CI, guest, containers — python3 didn't).
// Idempotent (markers) + fail-loud (anchors). Usage: node patch-guest-modules.mjs <nm-root>
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const ROOT = process.argv[2] || "node_modules";

function patch(rel, anchor, replacement, marker) {
  const p = join(ROOT, rel);
  let src;
  try { src = readFileSync(p, "utf8"); } catch { throw new Error(`FAIL ${rel}: not found`); }
  if (src.includes(marker)) { console.log(`[patch] ${rel}: already patched, skip`); return; }
  if (!src.includes(anchor)) throw new Error(`FAIL ${rel}: anchor not found (upstream drift?) :: ${anchor.slice(0, 90)}`);
  src = src.replace(anchor, replacement);
  writeFileSync(p, src);
  console.log(`[patch] ${rel}: applied (${marker.slice(0, 40)})`);
}

// 1) dsh-native-command
const NC = "@deepseek-ai/dsh-native-command/lib/index.js";
patch(NC,
  "async function openNativePathWithIntent(path, signal, intent, internals = {}) {\n",
  'async function openNativePathWithIntent(path, signal, intent, internals = {}) {\n\tif (process.env.DSH_ANDROID === "1") {\n\t\tprocess.stdout.write("DSH_ANDROID_OPEN:" + path + "\\n");\n\t\treturn;\n\t}\n',
  'DSH_ANDROID_OPEN:" + path');
patch(NC,
  "function canOpenNativePath(internals = {}) {\n",
  'function canOpenNativePath(internals = {}) {\n\tif (process.env.DSH_ANDROID === "1") return true;\n',
  'canOpenNativePath(internals = {}) {\n\tif (process.env.DSH_ANDROID');
patch(NC,
  "async function revealNativePath(path, signal, internals = {}) {\n",
  'async function revealNativePath(path, signal, internals = {}) {\n\tif (process.env.DSH_ANDROID === "1") {\n\t\tprocess.stdout.write("DSH_ANDROID_REVEAL:" + path + "\\n");\n\t\treturn;\n\t}\n',
  'DSH_ANDROID_REVEAL:" + path');

// 2) dsh-host-open-in-app
const OIA = "@deepseek-ai/dsh-host-open-in-app/lib/index.js";
patch(OIA,
  "const launchDetachedApp = (command, args, options) => new Promise((resolve, reject) => {\n",
  'const launchDetachedApp = (command, args, options) => new Promise((resolve, reject) => {\n\tif (process.env.DSH_ANDROID === "1") {\n\t\tconst target = (Array.isArray(args) ? args : []).find((a) => typeof a === "string" && a.startsWith("/")) || "";\n\t\tprocess.stdout.write("DSH_ANDROID_OPEN:" + target + "\\n");\n\t\treturn Promise.resolve();\n\t}\n',
  'DSH_ANDROID_OPEN:" + target');
patch(OIA,
  "const OPEN_IN_APP_CATALOG = [\n",
  'const OPEN_IN_APP_CATALOG = [\n\t{\n\t\tid: "filemanager",\n\t\tplatforms: { linux: spec({\n\t\t\tkind: "fixed",\n\t\t\tlaunch: { kind: "argv", command: "open", args: [] }\n\t\t}) }\n\t},\n',
  'id: "filemanager",\n\t\tplatforms: { linux: spec({\n\t\t\tkind: "fixed"');

// 2b) dsh-cua: relax the screenshot modality gate on Android
patch("@deepseek-ai/dsh-cua/lib/index.js",
  'if (!info.inputModalities?.includes("image")) throw new Error(`CUA screenshots require model "${model}" to declare image input`);',
  'if (!info.inputModalities?.includes("image") && process.env.DSH_ANDROID !== "1") throw new Error(`CUA screenshots require model "${model}" to declare image input`);',
  'DSH_ANDROID !== "1") throw new Error(`CUA screenshots require model');

// 3) api-session-controller
patch("@deepseek-ai/dsh-api-session-controller/lib/index.js",
  "workspaceDesktop() {\n",
  'workspaceDesktop() {\n\t\t\tif (process.env.DSH_ANDROID === "1") return { name: hostname(), available: true, fileManager: "directory" };\n',
  'if (process.env.DSH_ANDROID === "1") return { name: hostname()');

// 4) client-ui-settings
const SET = "@deepseek-ai/dsh-client-ui-settings/lib/client.js";
patch(SET,
  "else{const held=this.store.getSnapshot();this.store.set({status:held.view===void 0?`idle`:`ready`,view:held.view,error:outcome.failure})}",
  "else{const held=this.store.getSnapshot();this.store.set({status:held.view===void 0?`idle`:`ready`,view:held.view,error:outcome.failure});try{var _m=outcome.failure&&String(outcome.failure);if(_m&&_m!==`undefined`&&_m!==`null`)window.DshAndroid&&window.DshAndroid.reportError&&window.DshAndroid.reportError(_m)}catch(_e){}}",
  "reportError&&window.DshAndroid.reportError(_m)");
patch(SET,
  "catch(error){outcome={failure:error instanceof Error?error.message:String(error)}}",
  "catch(error){outcome={failure:error instanceof Error?error.message:String(error)}}try{var _m=outcome.failure&&String(outcome.failure);if(_m&&_m!==`undefined`&&_m!==`null`)window.DshAndroid&&window.DshAndroid.reportError&&window.DshAndroid.reportError(_m)}catch(_e){}",
  "reportError&&window.DshAndroid.reportError(_m)");

console.log("[patch] all guest-module patches applied to", ROOT);
