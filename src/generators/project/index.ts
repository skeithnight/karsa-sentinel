import { promises as fs } from "node:fs";
import path from "node:path";
import type {
  AutomationAction,
  BDDFeature,
  RoutePageEvidence,
  UIElement,
  VerifiedTraceIR,
} from "../../core/schemas/index.js";
import { assertInsideWorkspace } from "../../core/security/index.js";
import { ActionResolver } from "../../resolver/action/index.js";
import { BDDGenerator } from "../bdd/index.js";
import { PlaywrightGenerator } from "../playwright/index.js";
import { PageObjectGenerator } from "../page-object/index.js";
import { generateBasePageContent } from "../page-object/base-page.js";
import {
  FixtureGenerator,
  mergeFixtureEntries,
  scanWorkspacePages,
  type PageFixtureEntry,
} from "../fixture/index.js";
import {
  StepDefinitionGenerator,
  scanExistingStepPatterns,
} from "../steps/index.js";
import { detectImportExtension, toKebabSlug } from "../emitter/index.js";

export interface GeneratedArtifacts {
  featureFile: string;
  specFile?: string;
  pageObjectFile?: string;
  pageObjectFiles: string[];
  stepFile?: string;
  fixtureFile?: string;
  fixtureRegistryFile?: string;
  plannedFiles: Array<{ path: string; action: "create" | "update" | "skip" }>;
  dryRun: boolean;
}

export interface ProjectGeneratorOptions {
  mode?: "enterprise" | "standalone";
  targetUrl?: string;
  baseDir?: string;
  featuresDir?: string;
  pagesDir?: string;
  stepsDir?: string;
  fixturesDir?: string;
  moduleFormat?: "auto" | "esm" | "cjs";
  policy?: "strict" | "warn";
  errorSelector?: string;
  titleSelector?: string;
  dryRun?: boolean;
  traceIR?: VerifiedTraceIR;
}

/**
 * Pure-compiler ProjectGenerator with:
 * - Workspace path-jail on every write (`assertInsideWorkspace`)
 * - Idempotent multi-feature fixture merging (`pages.generated.ts` + create-once `base.fixture.ts`)
 * - Route-based Multi-Page Object generation when `VerifiedTraceIR` captures multiple routes
 * - Global step deduplication across workspace `*.steps.ts` (prevents `bddgen` duplicate-step crash)
 * - Clean enterprise output (stops dumping duplicate `generated/*.spec.ts` in enterprise mode)
 * - Full `--dry-run` preview mode (computes exact file plan without writing to disk)
 */
export class ProjectGenerator {
  private bddGen = new BDDGenerator();
  private playwrightGen = new PlaywrightGenerator();
  private poGen = new PageObjectGenerator();
  private fixtureGen = new FixtureGenerator();
  private stepGen = new StepDefinitionGenerator();
  private actionResolver = new ActionResolver();

  async generate(
    feature: BDDFeature,
    outputDir: string,
    discoveredElements: UIElement[] = [],
    options: ProjectGeneratorOptions = {}
  ): Promise<GeneratedArtifacts> {
    const mode = options.mode || "enterprise";
    const baseDir = path.resolve(options.baseDir || process.cwd());
    const outDir = assertInsideWorkspace(baseDir, outputDir);
    const dryRun = options.dryRun ?? false;
    const safeName = toKebabSlug(feature.title, "feature");
    const importExt = await detectImportExtension(baseDir, options.moduleFormat ?? "auto");
    const policy = options.policy ?? "strict";

    // Build scenario -> AutomationAction[] map (preferring VerifiedTraceIR from Execute-then-Compile!)
    const resolvedActions = new Map<string, AutomationAction[]>();
    if (options.traceIR) {
      for (const scenario of feature.scenarios) {
        resolvedActions.set(scenario.id, options.traceIR.actionsByScenario[scenario.id] || []);
      }
    } else {
      for (const scenario of feature.scenarios) {
        const actions = this.actionResolver.resolveScenario(
          scenario.steps,
          discoveredElements,
          options.targetUrl || feature.targetUrl
        );
        resolvedActions.set(scenario.id, actions);
      }
    }

    const featureContent = this.bddGen.formatGherkin(feature, resolvedActions);
    const plannedWrites: Array<{ path: string; content: string; createOnly?: boolean }> = [];

    let featureFile: string;
    let specFile: string | undefined;
    let stepFile: string | undefined;
    let fixtureFile: string | undefined;
    let fixtureRegistryFile: string | undefined;
    const pageObjectFiles: string[] = [];

    if (mode === "enterprise") {
      const featuresDir = assertInsideWorkspace(baseDir, options.featuresDir || path.join(baseDir, "features"));
      const pagesDir = assertInsideWorkspace(baseDir, options.pagesDir || path.join(baseDir, "src", "pages"));
      const stepsDir = assertInsideWorkspace(baseDir, options.stepsDir || path.join(baseDir, "src", "steps"));
      const fixturesDir = assertInsideWorkspace(baseDir, options.fixturesDir || path.join(baseDir, "src", "fixtures"));

      // 1. Feature file in features/
      featureFile = assertInsideWorkspace(featuresDir, path.join(featuresDir, `${safeName}.feature`));
      plannedWrites.push({ path: featureFile, content: featureContent });

      // 2. BasePage (create once — never overwrite user customizations)
      const basePagePath = assertInsideWorkspace(pagesDir, path.join(pagesDir, "base.page.ts"));
      plannedWrites.push({
        path: basePagePath,
        content: generateBasePageContent({
          errorSelector: options.errorSelector,
          titleSelector: options.titleSelector,
        }),
        createOnly: true,
      });

      // 3. Route-based Multi-Page Objects (if traceIR visited >= 2 distinct routes) or single feature POM
      const routes: RoutePageEvidence[] =
        options.traceIR && options.traceIR.routes.length > 0
          ? options.traceIR.routes
          : [
              {
                routeKey: "/",
                pageUrl: options.targetUrl || feature.targetUrl || "",
                pageName: feature.title,
                elements: discoveredElements,
              },
            ];

      const newFixtureEntries: PageFixtureEntry[] = [];
      for (const route of routes) {
        const pageTitle = routes.length > 1 ? route.pageName : feature.title;
        const meta = this.poGen.buildPageObject(pageTitle, route.elements, {
          targetUrl: route.pageUrl || options.targetUrl,
          importExt,
          extendBasePage: true,
        });
        const poPath = assertInsideWorkspace(pagesDir, path.join(pagesDir, meta.fileName));
        pageObjectFiles.push(poPath);
        plannedWrites.push({ path: poPath, content: meta.content });
        newFixtureEntries.push({
          className: meta.className,
          fileName: meta.fileName,
          propName: meta.propName,
        });
      }

      // 4. Idempotent multi-feature fixture registry (`pages.generated.ts`) + user-owned `base.fixture.ts`
      const existingPages = await scanWorkspacePages(pagesDir);
      const mergedPages = mergeFixtureEntries(existingPages, newFixtureEntries);

      fixtureRegistryFile = assertInsideWorkspace(fixturesDir, path.join(fixturesDir, "pages.generated.ts"));
      plannedWrites.push({
        path: fixtureRegistryFile,
        content: this.fixtureGen.generatePagesRegistry(mergedPages, importExt),
      });

      fixtureFile = assertInsideWorkspace(fixturesDir, path.join(fixturesDir, "base.fixture.ts"));
      plannedWrites.push({
        path: fixtureFile,
        content: this.fixtureGen.generateUserOwnedBaseFixture(importExt),
        createOnly: true,
      });

      // 5. Globally deduplicated Step Definitions
      const stepFileName = `${safeName}.steps.ts`;
      stepFile = assertInsideWorkspace(stepsDir, path.join(stepsDir, stepFileName));
      const existingPatterns = await scanExistingStepPatterns(stepsDir, stepFileName);
      const stepContent = this.stepGen.generateStepDefinitions(feature, {
        targetUrl: options.targetUrl || feature.targetUrl,
        importExt,
        resolvedActions,
        existingStepPatterns: existingPatterns,
        policy,
      });
      plannedWrites.push({ path: stepFile, content: stepContent });
    } else {
      // Standalone mode: write cleanly into outputDir ONLY
      featureFile = assertInsideWorkspace(outDir, path.join(outDir, `${safeName}.feature`));
      plannedWrites.push({ path: featureFile, content: featureContent });

      specFile = assertInsideWorkspace(outDir, path.join(outDir, `${safeName}.spec.ts`));
      const specContent = this.playwrightGen.generateSpec(feature, resolvedActions, {
        targetUrl: options.targetUrl || feature.targetUrl,
        policy,
      });
      plannedWrites.push({ path: specFile, content: specContent });

      if (discoveredElements.length > 0) {
        const meta = this.poGen.buildPageObject(feature.title, discoveredElements, {
          targetUrl: options.targetUrl || feature.targetUrl,
          importExt,
          extendBasePage: false,
        });
        const poPath = assertInsideWorkspace(outDir, path.join(outDir, "pages", meta.fileName));
        pageObjectFiles.push(poPath);
        plannedWrites.push({ path: poPath, content: meta.content });
      }
    }

    const plannedFiles: GeneratedArtifacts["plannedFiles"] = [];

    for (const item of plannedWrites) {
      let exists = false;
      try {
        await fs.access(item.path);
        exists = true;
      } catch {
        exists = false;
      }

      if (item.createOnly && exists) {
        plannedFiles.push({ path: item.path, action: "skip" });
        continue;
      }

      plannedFiles.push({ path: item.path, action: exists ? "update" : "create" });

      if (!dryRun) {
        await fs.mkdir(path.dirname(item.path), { recursive: true });
        await fs.writeFile(item.path, item.content, "utf-8");
      }
    }

    return {
      featureFile,
      specFile,
      pageObjectFile: pageObjectFiles[0],
      pageObjectFiles,
      stepFile,
      fixtureFile,
      fixtureRegistryFile,
      plannedFiles,
      dryRun,
    };
  }
}
