#!/usr/bin/env bash
set -euo pipefail
export DSH_VERSION=0.2.2-rc.5

echo ===== A1 install node and dsh =====
apt-get update -qq >/dev/null 2>&1
apt-get install -y -qq curl xz-utils ca-certificates python3 >/dev/null 2>&1
curl -fsSL https://nodejs.org/dist/v24.9.0/node-v24.9.0-linux-arm64.tar.xz | tar -xJ -C /usr/local --strip-components=1
node -v
npm install -g "@deepseek-ai/dsh@${DSH_VERSION}" pnpm@11 2>&1 | tail -1

echo ===== A2 patch-guest-modules on the nested root =====
G="$(npm root -g)/@deepseek-ai/dsh/node_modules"
python3 /scripts/patch-guest-modules.py "$G" 2>&1 | grep -cE "applied|already patched" | xargs echo "patch ops:"
echo "gate relax present: $(grep -c "DSH_ANDROID !==" "$G/@deepseek-ai/dsh-cua/lib/index.js")"

echo ===== B1 mock bridge on 3081 =====
cat > /tmp/mockbridge.js <<MEOF
const http = require("http");
const PNG = Buffer.from("89504e470d0a1a0a0000000d494844520000000100000001080600000" + "01f15c4890000000d49444154789c6360000002000148afa4710000000049454e44ae426082", "hex");
http.createServer((req, res) => {
  if (req.url === "/screenshot") {
    res.writeHead(200, { "Content-Type": "image/png" });
    res.end(PNG);
  } else if (req.url === "/tree") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ pkg: "mock", nodes: 1, tree: { cls: "root" } }));
  } else {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: true, dispatched: true }));
  }
}).listen(3081, () => console.log("mock bridge up"));
MEOF
node /tmp/mockbridge.js & sleep 1

echo ===== B2 adapter end-to-end frames =====
cat > /tmp/frames.js <<FEOF
const { spawn } = require("child_process");
const child = spawn(process.execPath, ["/opt/adapter.js"], {
  env: { ...process.env, BRIDGE_URL: "http://127.0.0.1:3081" },
  stdio: ["pipe", "pipe", "pipe"],
});
const frames = [
  { id: "1", method: "getCapabilities", params: {} },
  { id: "2", method: "screenshot", params: { windowId: 1 } },
  { id: "3", method: "click", params: { x: 100, y: 200 } },
  { id: "4", method: "getState", params: {} },
];
let out = "";
child.stdout.on("data", (d) => { out += d.toString(); });
for (const f of frames) child.stdin.write(JSON.stringify(f) + "\n");
setTimeout(() => {
  const replies = out.trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));
  const cap = replies.find((r) => r.id === "1");
  const shot = replies.find((r) => r.id === "2");
  const click = replies.find((r) => r.id === "3");
  const state = replies.find((r) => r.id === "4");
  console.log("caps.platform:", cap && cap.result && cap.result.platform);
  console.log("shot pixel:", (shot && shot.result && shot.result.pixelWidth) + "x" + (shot && shot.result && shot.result.pixelHeight), "space:", shot && shot.result && shot.result.coordinateSpace);
  console.log("click dispatched:", click && click.result && click.result.dispatched);
  console.log("state pkg:", JSON.parse((state && state.result && state.result.tree) || "{}").pkg);
  const errs = replies.filter((r) => r.error);
  console.log("errors:", errs.length ? JSON.stringify(errs) : "none");
  child.kill();
  process.exit(replies.length === 4 && errs.length === 0 ? 0 : 1);
}, 2500);
FEOF
ls /opt/adapter.js || { echo "adapter.js not staged"; exit 1; }
node /tmp/frames.js
echo ===== ALL-PASS =====
