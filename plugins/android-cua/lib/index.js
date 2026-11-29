import Schema from "@deepseek-ai/schemastery";
import { CuaConfigFields } from "@deepseek-ai/dsh-cua/config";
import { installCua } from "@deepseek-ai/dsh-cua";
import { ComputerUseRegistry } from "@deepseek-ai/dsh-computer-use";
import { fileURLToPath } from "node:url";
import { dirname } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const adapterPath = here + "/adapter.js";

export const name = "android-cua";

export const Config = Schema.intersect([
  Schema.object({
    bridgeUrl: Schema.string().default("http://127.0.0.1:3081").description("Android 无障碍桥地址（壳内 NativeBridgeServer）"),
  }),
  Schema.object(CuaConfigFields),
]);

export function apply(ctx, config) {
  // mount the exclusive computer-use slot, then hand installCua our backend
  new ComputerUseRegistry(ctx);
  ctx.effect(() => installCua(ctx, config, {
    helperPath: adapterPath,
    guidance: "Android 手机操控：先 getState 或 screenshot 看到屏幕，再对目标坐标执行 click/scroll/typeText。坐标以最近一次截图的像素为基准。",
    capabilities: {
      platform: "android",
      permissions: { accessibility: true, screenRecording: true },
      appLevelAccessibility: false,
      systemPointer: false,
      keyboard: ["app"],
      browser: false,
      methods: ["getCapabilities", "listApps", "getApp", "listWindows", "getState", "screenshot", "click", "scroll", "drag", "typeText", "pressKey", "paste"],
      coordinateSpace: "screenshot-pixels",
      sessionLocked: false,
    },
    createChannel: (owner, cfg) => {
      const child = owner.subprocess.spawn(process.execPath, [adapterPath], {
        env: { ...process.env, BRIDGE_URL: config.bridgeUrl },
        stdio: ["pipe", "pipe", "pipe"],
      });
      const done = new Promise((resolve) => child.on("close", resolve));
      return {
        stdin: child.stdin,
        stdout: child.stdout,
        done,
        close: () => { try { child.kill(); } catch {} },
        waitForClose: () => done,
      };
    },
    permissionParameters: () => ({}),
  }));
}
