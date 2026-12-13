import http from "node:http";
import type { AddressInfo } from "node:net";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { SentinelOrchestrator } from "../../agents/orchestrator/index.js";
import { ExecutionAgent } from "../../agents/execution/index.js";
import { MockAIProvider } from "../../providers/mock/index.js";
import { logger } from "../../core/logger/index.js";

const DEMO_LOGIN_HTML = `<!doctype html><html><body>
  <main>
    <h1>Karsa Sentinel Sandbox</h1>
    <form id="login-form">
      <label for="username">Username</label>
      <input id="username" data-test="username" placeholder="Username" />
      <label for="password">Password</label>
      <input id="password" data-test="password" type="password" placeholder="Password" />
      <button id="login-btn" data-test="login-button" type="submit">Login</button>
    </form>
    <div id="err" role="alert" data-test="error" style="display:none"></div>
  </main>
  <script>
    document.getElementById('login-form').addEventListener('submit', function(e) {
      e.preventDefault();
      var u = document.getElementById('username').value;
      var p = document.getElementById('password').value;
      if (u === 'standard_user' && p === 'secret_sauce') {
        window.location.href = '/inventory';
      } else {
        var err = document.getElementById('err');
        err.textContent = 'Invalid credentials';
        err.style.display = 'block';
      }
    });
  </script>
</body></html>`;

const DEMO_INVENTORY_HTML = `<!doctype html><html><body>
  <h1 data-test="title">Products</h1>
  <div>Cart: <span data-test="cart-badge">0</span></div>
  <ul role="list">
    <li role="listitem">
      <h2>Sentinel Backpack</h2>
      <button type="button" data-test="add-backpack" onclick="document.querySelector('[data-test=cart-badge]').textContent='1'">Add to cart</button>
    </li>
  </ul>
</body></html>`;

export interface DemoResult {
  workspaceDir: string;
  specFile: string;
  passed: boolean;
  totalSteps: number;
  liveVerifiedSteps: number;
  reportHtmlPath?: string;
}

/**
 * Zero-config 60-second offline sandbox (`npx karsa-sentinel demo`).
 * Spins up an embedded local HTTP app, compiles a multi-page spec via live Execute-then-Compile,
 * runs the generated Playwright test in Chromium, and writes an Evidence HTML report — all with $0 LLM cost.
 */
export async function runDemoCommand(): Promise<DemoResult> {
  const server = http.createServer((req, res) => {
    const pathname = new URL(req.url || "/", "http://127.0.0.1").pathname;
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(pathname === "/inventory" ? DEMO_INVENTORY_HTML : DEMO_LOGIN_HTML);
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "karsa-sentinel-demo-"));

  try {
    logger.info(`\n🚀 Karsa Sentinel — 60-Second Offline Sandbox`);
    logger.info(`   Local fixture app running at ${baseUrl}/login\n`);

    const specInputPath = path.join(tmpDir, "demo-checkout.md");
    await fs.writeFile(
      specInputPath,
      `# Demo Multi-Page Auth and Cart

Target URL: ${baseUrl}/login

## Scenario 1: Login and add Sentinel Backpack to cart
Given user navigates to "${baseUrl}/login"
When user enters "standard_user" into username
And user enters "secret_sauce" into password
And user clicks "Login"
Then user should be redirected to "/inventory"
When user clicks "Add to cart" on "Sentinel Backpack"
Then cart badge displays "1"
`,
      "utf-8"
    );

    const orchestrator = new SentinelOrchestrator(new MockAIProvider(), {
      memoryRoot: path.join(tmpDir, ".sentinel", "memory"),
    });

    const gen = await orchestrator.run(specInputPath, {
      baseDir: tmpDir,
      outputDir: path.join(tmpDir, "generated"),
      mode: "standalone",
      exploreMode: "live",
      targetUrl: `${baseUrl}/login`,
      force: true,
    });

    const m = gen.traceIR?.metrics;
    logger.info(
      `✅ Compiled & Live-Verified: ${m?.liveVerifiedSteps ?? 0}/${m?.totalSteps ?? 0} steps across ${gen.traceIR?.routes.length ?? 0} route(s)`
    );
    logger.info(`   Generated spec: ${gen.artifacts.specFile}`);

    const execAgent = new ExecutionAgent({ provider: new MockAIProvider() });
    const runRes = await execAgent.executeAndReport(gen.artifacts.specFile!, {
      cwd: tmpDir,
      mode: "standalone",
      baseUrl,
      repairMode: "off",
      reportDir: path.join(tmpDir, "sentinel-reports"),
      reportFormats: ["json", "html"],
    });

    logger.info(`🎉 Sandbox complete! Inspect artifacts in: ${tmpDir}`);
    if (runRes.reportPaths?.htmlPath) {
      logger.info(`📊 Evidence HTML Report: ${runRes.reportPaths.htmlPath}`);
    }

    return {
      workspaceDir: tmpDir,
      specFile: gen.artifacts.specFile!,
      passed: runRes.passed,
      totalSteps: m?.totalSteps ?? 0,
      liveVerifiedSteps: m?.liveVerifiedSteps ?? 0,
      reportHtmlPath: runRes.reportPaths?.htmlPath,
    };
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}
