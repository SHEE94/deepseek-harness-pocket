#!/usr/bin/env node
// JSONL stdio adapter: bridges the official DSH CUA NativeClient protocol
// ({"id","method","params"} requests on stdin -> {"id","result"} on stdout)
// to the accessibility HTTP bridge at 127.0.0.1:3081 (X-Token from
// /root/.dsh/native-token.txt).
import fs from "node:fs";
import readline from "node:readline";

const BRIDGE = process.env.BRIDGE_URL || "http://127.0.0.1:3081";
function token() {
  try { return fs.readFileSync("/root/.dsh/native-token.txt", "utf8").trim(); } catch { return ""; }
}

let screenW = 0;
let screenH = 0;

async function bridge(method, path, body) {
  const res = await fetch(BRIDGE + path, {
    method: body ? "POST" : "GET",
    headers: { "X-Token": token(), "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  if (!res.ok) throw Object.assign(new Error("bridge " + res.status + ": " + text.slice(0, 160)), { code: "BRIDGE_" + res.status });
  return res.headers.get("content-type")?.includes("json") ? JSON.parse(text) : { raw: true };
}

function pngSize(buf) {
  // PNG IHDR: width at offset 16, height at 20 (big-endian)
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

async function b64(url) {
  const res = await fetch(url, { headers: { "X-Token": token() } });
  if (!res.ok) throw Object.assign(new Error("bridge " + res.status), { code: "BRIDGE_" + res.status });
  return Buffer.from(await res.arrayBuffer()).toString("base64");
}

const OPS = {
  async getCapabilities() {
    return {
      platform: "android",
      permissions: { accessibility: true, screenRecording: true },
      appLevelAccessibility: false,
      systemPointer: false,
      keyboard: ["app"],
      sessionLocked: false,
      methods: ["getCapabilities", "listApps", "getApp", "listWindows", "getState", "screenshot", "click", "scroll", "drag", "typeText", "pressKey", "paste"],
      coordinateSpace: "screenshot-pixels",
      browser: false,
    };
  },
  async listApps() {
    return [{ pid: 1, name: "Android device", bundleId: "android.device" }];
  },
  async getApp(params) {
    const id = params.packageName || "android.device";
    const name = params.packageName || "Android device";
    const sha = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(id));
    const authorization = { id: Buffer.from(sha).toString("hex"), name, persistable: true };
    return { appHandle: 1, name, running: true, authorization };
  },
  async listWindows() {
    return {
      appHandle: 1,
      windows: [{ windowId: 1, appName: "Android device", title: "Screen", bounds: { x: 0, y: 0, width: screenW || 1, height: screenH || 1 }, isOnScreen: true, onCurrentSpace: true }],
      truncated: false,
    };
  },
  async getState() {
    const tree = await bridge("GET", "/tree");
    return {
      appHandle: 1,
      windowId: 1,
      focusedWindowId: 1,
      snapshotId: "snap-" + Date.now(),
      tree: typeof tree === "string" ? tree : JSON.stringify(tree),
      windows: [{ windowId: 1, appName: "Android device", title: "Screen", bounds: { x: 0, y: 0, width: screenW || 1, height: screenH || 1 }, isOnScreen: true, onCurrentSpace: true }],
      truncated: false,
    };
  },
  async screenshot(params) {
    const res = await fetch(BRIDGE + "/screenshot", { headers: { "X-Token": token() } });
    if (!res.ok) throw Object.assign(new Error("bridge " + res.status), { code: "BRIDGE_" + res.status });
    const buf = Buffer.from(await res.arrayBuffer());
    const { width, height } = pngSize(buf);
    screenW = width; screenH = height;
    const bounds = { x: 0, y: 0, width, height };
    return { mimeType: "image/png", data: buf.toString("base64"), pixelWidth: width, pixelHeight: height, windowId: params.windowId ?? 1, bounds, coordinateSpace: "screenshot-pixels" };
  },
  async click(params) {
    const p = params.nativePoint || params.point || params;
    return { dispatched: await bridge("POST", "/tap", { x: p.x, y: p.y }) };
  },
  async scroll(params) {
    const p = params;
    const dy = (p.deltaY !== undefined ? p.deltaY : p.amount || 300);
    return { dispatched: await bridge("POST", "/swipe", { x1: p.x ?? p.nativePoint?.x ?? 540, y1: p.y ?? p.nativePoint?.y ?? 800, x2: p.x ?? p.nativePoint?.x ?? 540, y2: (p.y ?? p.nativePoint?.y ?? 800) - dy, ms: 200 }) };
  },
  async drag(params) {
    const a = params.nativeStartPoint || params.startPoint || params;
    const b = params.nativeEndPoint || params.endPoint || { x: a.x, y: a.y };
    return { dispatched: await bridge("POST", "/swipe", { x1: a.x, y1: a.y, x2: b.x, y2: b.y, ms: params.durationMs || 500 }) };
  },
  async typeText(params) {
    return { dispatched: await bridge("POST", "/text", { text: params.text ?? "" }) };
  },
  async paste() { return { dispatched: false }; },
  async pressKey(params) {
    const map = { back: "back", home: "home", recents: "recents", notifications: "notifications" };
    return { dispatched: await bridge("POST", "/key", { key: map[params.key] || params.key }) };
  },
};

const rl = readline.createInterface({ input: process.stdin, terminal: false });
let busy = null;
rl.on("line", async (line) => {
  let frame;
  try { frame = JSON.parse(line); } catch { return; }
  if (frame.type === "cancel") return; // best effort: let the in-flight request finish
  if (frame.method === undefined) return;
  if (busy) {
    process.stdout.write(JSON.stringify({ id: frame.id, error: { code: "NATIVE_BUSY", message: "serial adapter: one request at a time" } }) + "\n");
    return;
  }
  busy = frame.id;
  try {
    const op = OPS[frame.method] || null;
    if (!op) throw Object.assign(new Error("unsupported method " + frame.method), { code: "NATIVE_UNSUPPORTED" });
    const result = await op(frame.params || {});
    if (frame.method === "screenshot") { /* result already shaped */ }
    process.stdout.write(JSON.stringify({ id: frame.id, result }) + "\n");
  } catch (e) {
    process.stdout.write(JSON.stringify({ id: frame.id, error: { code: e.code || "NATIVE_ERROR", message: String(e.message).slice(0, 200) } }) + "\n");
  } finally { busy = null; }
});
process.on("close", () => process.exit(0));
