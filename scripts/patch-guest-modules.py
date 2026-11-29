#!/usr/bin/env python3
"""patch-guest-modules.py — apply the DSH-Android native-bridge patches to a
freshly-installed guest node_modules tree (CI appliance build AND local trees).

Why: every patch below exists because the desktop DSH assumes a desktop host
(xdg-open/display/finder). The Android shell needs those call sites to route
through the DSH_ANDROID stdout bridge (parsed by the shell's engine pump).

Idempotent: each patch asserts its anchor and skips when its marker is already
present, so running twice (local bake + CI build) is safe. Fail-loud: a missing
anchor aborts the build rather than shipping a silently-unpatched appliance.

Usage: python3 patch-guest-modules.py <node_modules-root>
  <root> is the dir CONTAINING @deepseek-ai (npm root -g on CI, or
  dist/guest-preload/node_modules locally).
"""
import io
import os
import sys

ROOT = sys.argv[1] if len(sys.argv) > 1 else "node_modules"
ENVCHK = 'process.env.DSH_ANDROID === "1"'


def patch(rel, anchor, replacement, marker):
    p = os.path.join(ROOT, rel)
    src = io.open(p, encoding="utf-8").read()
    if marker in src:
        print(f"[patch] {rel}: already patched, skip")
        return
    if anchor not in src:
        raise SystemExit(f"[patch] FAIL {rel}: anchor not found (upstream changed?)\n  anchor: {anchor[:90]}")
    src = src.replace(anchor, replacement, 1)
    io.open(p, "w", encoding="utf-8", newline="").write(src)
    print(f"[patch] {rel}: applied ({marker[:40]})")


# ---- 1) dsh-native-command: the native open/reveal/can-open call sites ----
NC = "@deepseek-ai/dsh-native-command/lib/index.js"
patch(
    NC,
    "async function openNativePathWithIntent(path, signal, intent, internals = {}) {\n",
    'async function openNativePathWithIntent(path, signal, intent, internals = {}) {\n'
    '\tif (process.env.DSH_ANDROID === "1") {\n'
    '\t\tprocess.stdout.write("DSH_ANDROID_OPEN:" + path + "\\n");\n'
    '\t\treturn;\n'
    '\t}\n',
    'DSH_ANDROID_OPEN:" + path',
)
patch(
    NC,
    "function canOpenNativePath(internals = {}) {\n",
    'function canOpenNativePath(internals = {}) {\n'
    '\tif (process.env.DSH_ANDROID === "1") return true;\n',
    'canOpenNativePath(internals = {}) {\n\tif (process.env.DSH_ANDROID',
)
patch(
    NC,
    "async function revealNativePath(path, signal, internals = {}) {\n",
    'async function revealNativePath(path, signal, internals = {}) {\n'
    '\tif (process.env.DSH_ANDROID === "1") {\n'
    '\t\tprocess.stdout.write("DSH_ANDROID_REVEAL:" + path + "\\n");\n'
    '\t\treturn;\n'
    '\t}\n',
    'DSH_ANDROID_REVEAL:" + path',
)

# ---- 2) dsh-host-open-in-app: catalog entry + launch bridge ----
OIA = "@deepseek-ai/dsh-host-open-in-app/lib/index.js"
patch(
    OIA,
    "const launchDetachedApp = (command, args, options) => new Promise((resolve, reject) => {\n",
    'const launchDetachedApp = (command, args, options) => new Promise((resolve, reject) => {\n'
    '\tif (process.env.DSH_ANDROID === "1") {\n'
    '\t\tconst target = (Array.isArray(args) ? args : []).find((a) => typeof a === "string" && a.startsWith("/")) || "";\n'
    '\t\tprocess.stdout.write("DSH_ANDROID_OPEN:" + target + "\\n");\n'
    '\t\treturn Promise.resolve();\n'
    '\t}\n',
    "DSH_ANDROID_OPEN:\" + target",
)
patch(
    OIA,
    'const OPEN_IN_APP_CATALOG = [\n',
    'const OPEN_IN_APP_CATALOG = [\n'
    '\t{\n'
    '\t\tid: "filemanager",\n'
    '\t\tplatforms: { linux: spec({\n'
    '\t\t\tkind: "fixed",\n'
    '\t\t\tlaunch: { kind: "argv", command: "open", args: [] }\n'
    '\t\t}) }\n'
    '\t},\n',
    'id: "filemanager",\n\t\tplatforms: { linux: spec({\n\t\t\tkind: "fixed"',
)

# ---- 2b) dsh-cua: relax the screenshot modality gate on Android ----
CUA = '@deepseek-ai/dsh-cua/lib/index.js'
patch(
    CUA,
    'if (!info.inputModalities?.includes("image")) throw new Error(`CUA screenshots require model "${model}" to declare image input`);',
    'if (!info.inputModalities?.includes("image") && process.env.DSH_ANDROID !== "1") throw new Error(`CUA screenshots require model "${model}" to declare image input`);',
    'DSH_ANDROID !== "1") throw new Error',
)

# ---- 3) api-session-controller: workspaceDesktop unconditional on Android ----
ASC = "@deepseek-ai/dsh-api-session-controller/lib/index.js"
patch(
    ASC,
    "workspaceDesktop() {\n",
    'workspaceDesktop() {\n'
    '\t\t\tif (process.env.DSH_ANDROID === "1") return { name: hostname(), available: true, fileManager: "directory" };\n',
    'if (process.env.DSH_ANDROID === "1") return { name: hostname()',
)

# ---- 4) client-ui-settings: the reportError diagnostic noise guard ----
SET = "@deepseek-ai/dsh-client-ui-settings/lib/client.js"
patch(
    SET,
    'else{const held=this.store.getSnapshot();this.store.set({status:held.view===void 0?`idle`:`ready`,view:held.view,error:outcome.failure})}',
    'else{const held=this.store.getSnapshot();this.store.set({status:held.view===void 0?`idle`:`ready`,view:held.view,error:outcome.failure});'
    'try{var _m=outcome.failure&&String(outcome.failure);if(_m&&_m!==`undefined`&&_m!==`null`)window.DshAndroid&&window.DshAndroid.reportError&&window.DshAndroid.reportError(_m)}catch(_e){}}',
    "reportError&&window.DshAndroid.reportError(_m)",
)
patch(
    SET,
    'catch(error){outcome={failure:error instanceof Error?error.message:String(error)}}',
    'catch(error){outcome={failure:error instanceof Error?error.message:String(error)}}'
    'try{var _m=outcome.failure&&String(outcome.failure);if(_m&&_m!==`undefined`&&_m!==`null`)window.DshAndroid&&window.DshAndroid.reportError&&window.DshAndroid.reportError(_m)}catch(_e){}',
    "reportError&&window.DshAndroid.reportError(_m)",
)

print("[patch] all guest-module patches applied to", ROOT)
