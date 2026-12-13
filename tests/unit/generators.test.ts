import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import ts from "typescript";
import { describe, it, expect } from "vitest";
import {
  BDDGenerator,
  PageObjectGenerator,
  PlaywrightGenerator,
  ProjectGenerator,
  StepDefinitionGenerator,
  generateBasePageContent,
  type UIElement,
  type BDDFeature,
} from "../../src/index.js";

function assertValidTypeScriptSyntax(code: string, fileName = "generated.ts"): void {
  const result = ts.transpileModule(code, {
    fileName,
    reportDiagnostics: true,
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.NodeNext,
      strict: true,
    },
  });
  const errors = (result.diagnostics || []).filter((d) => d.category === ts.DiagnosticCategory.Error);
  expect(errors.map((e) => ts.flattenDiagnosticMessageText(e.messageText, "\n"))).toEqual([]);
}

const adversarialElements: UIElement[] = [
  {
    id: "el-1",
    tag: "input",
    ariaRole: "textbox",
    accessibleName: "2FA O'Brien's \"Code\"\nEvil",
    visible: true,
    enabled: true,
    inShadowDom: false,
    attributes: { "data-test": "user-code" },
    locators: [
      {
        selector: '[data-test="user-code"]',
        strategy: "test-id",
        confidence: 0.98,
        isResilient: true,
        verifiedUnique: true,
        spec: { kind: "testId", value: "user-code", frameChain: [], verifiedUnique: true },
      },
    ],
    pageUrl: "http://127.0.0.1/auth",
  },
  {
    id: "el-2",
    tag: "button",
    ariaRole: "button",
    accessibleName: "class",
    text: "Submit",
    visible: true,
    enabled: true,
    inShadowDom: false,
    attributes: { type: "submit" },
    locators: [
      {
        selector: 'role=button[name="Submit"]',
        strategy: "role",
        confidence: 0.94,
        isResilient: true,
        verifiedUnique: true,
        spec: { kind: "role", value: "Submit", role: "button", name: "Submit", frameChain: [], verifiedUnique: true },
      },
    ],
    pageUrl: "http://127.0.0.1/auth",
  },
  {
    id: "el-3",
    tag: "button",
    ariaRole: "button",
    accessibleName: "class",
    text: "Submit",
    visible: true,
    enabled: true,
    inShadowDom: false,
    attributes: {},
    locators: [
      {
        selector: 'role=button[name="Submit"]',
        strategy: "role",
        confidence: 0.9,
        isResilient: true,
        verifiedUnique: false,
        spec: { kind: "role", value: "Submit", role: "button", name: "Submit", frameChain: [], verifiedUnique: false },
      },
    ],
    pageUrl: "http://127.0.0.1/auth",
  },
];

describe("Escaped Strict-TS Multi-Page Codegen (v1.0.0)", () => {
  it("emits injection-safe strict TS with constructor-initialized locators (zero TS2729) & deduplicated identifiers", () => {
    const poGen = new PageObjectGenerator();
    const standalone = poGen.buildPageObject("2FA Auth's \"Login\"\nCheck", adversarialElements, {
      targetUrl: "http://127.0.0.1/auth",
      extendBasePage: false,
    });

    assertValidTypeScriptSyntax(standalone.content, standalone.fileName);
    // Locators MUST be initialized inside constructor (fixes ES2022 TS2729!)
    expect(standalone.content).toContain("constructor(page: Page)");
    expect(standalone.content).not.toMatch(/readonly\s+\w+\s*=\s*this\.page/);
    expect(standalone.content).toContain("page.getByTestId(\"user-code\")");

    const basePage = generateBasePageContent();
    assertValidTypeScriptSyntax(basePage, "base.page.ts");
    expect(basePage).not.toContain("header_secondary_container");
  });

  it("never emits test.fail(true) on unresolved steps and escapes quotes cleanly", () => {
    const pwGen = new PlaywrightGenerator();
    const feature: BDDFeature = {
      id: "f-1",
      title: "Cart's 'Quote' Test",
      tags: ["smoke"],
      scenarios: [
        {
          id: "s-1",
          title: "Unresolved step with '1' quote",
          tags: [],
          steps: [{ keyword: "Then", text: "Shopping cart badge count updates to '1'" }],
        },
      ],
    };

    const actions = new Map([
      [
        "s-1",
        [
          {
            type: "unresolved" as const,
            clause: "Then" as const,
            comment: "Then Shopping cart badge count updates to '1'",
            verifiedLive: false,
            resolution: { status: "unresolved" as const, confidence: 0, reasons: ["Missing DOM"], candidates: [] },
          },
        ],
      ],
    ]);

    const strictSpec = pwGen.generateSpec(feature, actions, { policy: "strict" });
    assertValidTypeScriptSyntax(strictSpec, "cart.spec.ts");
    expect(strictSpec).not.toContain("test.fail(true");
    expect(strictSpec).toContain("throw new Error");

    const warnSpec = pwGen.generateSpec(feature, actions, { policy: "warn" });
    assertValidTypeScriptSyntax(warnSpec, "cart-warn.spec.ts");
    expect(warnSpec).toContain("test.fixme(true");
  });

  it("merges 2 sequential enterprise features without clobbering base.fixture.ts OR colliding Cucumber steps", async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "sentinel-multi-"));
    try {
      // CJS repo test (no "type": "module" -> extensionless imports!)
      await fs.writeFile(path.join(tmp, "package.json"), JSON.stringify({ name: "cjs-user-repo" }));
      const proj = new ProjectGenerator();
      const bdd = new BDDGenerator();

      const f1 = bdd.generateFeature("User Login", [
        {
          id: "tc-1",
          requirementId: "req-1",
          title: "Login works",
          description: "",
          preconditions: [],
          steps: [{ stepNumber: 1, keyword: "Given", action: 'user navigates to "http://127.0.0.1/login"', expectedResult: "" }],
          priority: "high",
          tags: [],
        },
      ]);

      const f2 = bdd.generateFeature("Product Catalog", [
        {
          id: "tc-2",
          requirementId: "req-2",
          title: "Catalog loads",
          description: "",
          preconditions: [],
          steps: [
            { stepNumber: 1, keyword: "Given", action: 'user navigates to "http://127.0.0.1/inventory"', expectedResult: "" },
            { stepNumber: 2, keyword: "Then", action: 'user should be redirected to "/inventory"', expectedResult: "" },
          ],
          priority: "high",
          tags: [],
        },
      ]);

      await proj.generate(f1, path.join(tmp, "generated"), adversarialElements, {
        baseDir: tmp,
        mode: "enterprise",
        targetUrl: "http://127.0.0.1/login",
      });

      // Add a custom comment inside user-owned base.fixture.ts to verify it is NEVER overwritten
      const baseFixturePath = path.join(tmp, "src/fixtures/base.fixture.ts");
      const customBase = (await fs.readFile(baseFixturePath, "utf-8")) + "\n// USER_CUSTOM_FIXTURE_PRESERVED\n";
      await fs.writeFile(baseFixturePath, customBase, "utf-8");

      const res2 = await proj.generate(f2, path.join(tmp, "generated"), adversarialElements, {
        baseDir: tmp,
        mode: "enterprise",
        targetUrl: "http://127.0.0.1/inventory",
      });

      // 1. User-owned base.fixture.ts preserved!
      expect(await fs.readFile(baseFixturePath, "utf-8")).toContain("USER_CUSTOM_FIXTURE_PRESERVED");

      // 2. pages.generated.ts contains BOTH UserLoginPage AND ProductCatalogPage!
      const registryCode = await fs.readFile(res2.fixtureRegistryFile!, "utf-8");
      assertValidTypeScriptSyntax(registryCode, "pages.generated.ts");
      expect(registryCode).toContain("UserLoginPage");
      expect(registryCode).toContain("ProductCatalogPage");
      // Extensionless imports for CJS repo!
      expect(registryCode).not.toContain(".js'");
      expect(registryCode).not.toContain('.js"');

      // 3. Feature #2 steps did NOT duplicate `Given("user navigates to {string}")`!
      const steps2Code = await fs.readFile(res2.stepFile!, "utf-8");
      assertValidTypeScriptSyntax(steps2Code, "product-catalog.steps.ts");
      expect(steps2Code).not.toContain("user navigates to {string}");
      expect(steps2Code).toContain("toHaveURL");

      // 4. Enterprise mode did NOT write duplicate generated/*.spec.ts!
      expect(res2.specFile).toBeUndefined();
    } finally {
      await fs.rm(tmp, { recursive: true, force: true });
    }
  });

  it("StepDefinitionGenerator strips embedded newlines from Gherkin tags and steps", () => {
    const bdd = new BDDGenerator();
    const gherkin = bdd.formatGherkin({
      id: "f-x",
      title: "Safe\nScenario: Injected",
      tags: ["smoke\nEvil"],
      scenarios: [{ id: "s-1", title: "Test\nGiven injected", tags: [], steps: [{ keyword: "Given", text: "open\nWhen bad" }] }],
    });
    expect(gherkin).not.toContain("\nScenario: Injected");
    expect(gherkin).not.toContain("\nGiven injected");

    const stepGen = new StepDefinitionGenerator();
    const code = stepGen.generateStepDefinitions({
      id: "f-x",
      title: "Safe",
      tags: [],
      scenarios: [],
    });
    assertValidTypeScriptSyntax(code, "safe.steps.ts");
  });
});
