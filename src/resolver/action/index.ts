import type {
  AutomationAction,
  BDDStep,
  LocatorSpec,
  ResolutionResult,
  UIElement,
} from "../../core/schemas/index.js";
import type { IAIProvider } from "../../core/contracts/index.js";
import type { ResolutionMemory } from "../../memory/resolutions/index.js";
import { logger } from "../../core/logger/index.js";

export interface ScoredCandidate {
  element: UIElement;
  score: number;
  reasons: string[];
}

export interface ElementMatchResult {
  element?: UIElement;
  score: number;
  confidence: number;
  status: "resolved" | "ambiguous" | "unresolved";
  reasons: string[];
  candidates: ScoredCandidate[];
}

export interface ResolveStepOptions {
  targetUrl?: string;
  effectiveClause?: "Given" | "When" | "Then";
  provider?: IAIProvider;
  useAiTieBreaker?: boolean;
  resolutionMemory?: ResolutionMemory;
}

const UI_STOP_WORDS = new Set([
  "the",
  "a",
  "an",
  "on",
  "in",
  "at",
  "to",
  "of",
  "for",
  "with",
  "into",
  "from",
  "by",
  "and",
  "or",
  "is",
  "are",
  "be",
  "should",
  "must",
  "user",
  "page",
  "field",
  "input",
  "textbox",
  "button",
  "btn",
  "link",
  "icon",
  "element",
  "box",
  "dropdown",
  "select",
  "checkbox",
  "form",
  "section",
  "area",
  // Bahasa Indonesia stop words
  "di",
  "ke",
  "dari",
  "pada",
  "dengan",
  "dan",
  "atau",
  "yang",
  "pengguna",
  "halaman",
  "kolom",
  "kotak",
  "tombol",
  "tautan",
  "bidang",
  "elemen",
  "harus",
  "akan",
  "menjadi",
  "tersebut",
]);

const NON_FILLABLE_TYPES = new Set(["submit", "button", "reset", "hidden", "checkbox", "radio", "file", "image"]);

// Cross-lingual EN <-> ID synonym map for high-accuracy bilingual matching
const BILINGUAL_SYNONYMS: Record<string, string[]> = {
  masuk: ["login", "sign in", "signin"],
  login: ["masuk", "sign in"],
  daftar: ["register", "sign up", "signup"],
  keluar: ["logout", "sign out"],
  sandi: ["password", "pass"],
  password: ["sandi", "kata sandi"],
  pengguna: ["username", "user"],
  username: ["nama pengguna", "user-name"],
  keranjang: ["cart", "bag", "basket"],
  cart: ["keranjang"],
  produk: ["product", "products", "item", "items"],
  tambah: ["add", "new", "create"],
  simpan: ["save", "submit"],
  hapus: ["delete", "remove"],
  cari: ["search", "find"],
  urutkan: ["sort", "order"],
  pesan: ["error", "message", "alert", "toast"],
  kesalahan: ["error", "alert"],
};

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/['"`]/g, " ")
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 2 && !UI_STOP_WORDS.has(w));
}

function expandTokens(tokens: string[]): string[] {
  const expanded = new Set<string>(tokens);
  for (const t of tokens) {
    const syns = BILINGUAL_SYNONYMS[t];
    if (syns) {
      for (const s of syns) {
        for (const sub of s.split(/\s+/)) {
          if (sub.length >= 2) expanded.add(sub);
        }
      }
    }
  }
  return [...expanded];
}

function extractQuotedStrings(text: string): string[] {
  const results: string[] = [];
  const regex = /"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'|`([^`]*)`/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    const raw = match[1] !== undefined ? match[1] : match[2] !== undefined ? match[2] : match[3];
    results.push(raw.replace(/\\(['"])/g, "$1"));
  }
  return results;
}

function buildResolutionSummary(match: ElementMatchResult): ResolutionResult {
  return {
    status: match.status,
    confidence: match.confidence,
    reasons: match.reasons,
    elementId: match.element?.id,
    candidates: match.candidates.slice(0, 5).map((c) => ({
      elementId: c.element.id,
      label: c.element.accessibleName || c.element.text || c.element.name || c.element.tag,
      selector: c.element.locators[0]?.selector || c.element.tag,
      score: c.score,
    })),
  };
}

function bestLocatorAndSpec(
  el: UIElement,
  scopeText?: string
): { locator: string; strategy: string; spec: LocatorSpec } {
  // If container scope was specified, prefer or construct a container-scoped LocatorSpec
  if (scopeText) {
    const baseRole = el.locators.find((l) => l.spec?.kind === "role")?.spec;
    const baseSpec = el.locators[0]?.spec;
    if (baseRole) {
      const scopedSpec: LocatorSpec = {
        ...baseRole,
        filterText: scopeText,
        containerRole: el.containerRole || "listitem",
      };
      return {
        locator: el.locators[0]?.selector || el.tag,
        strategy: "role",
        spec: scopedSpec,
      };
    }
    if (baseSpec) {
      return {
        locator: el.locators[0]?.selector || el.tag,
        strategy: el.locators[0]?.strategy || "css",
        spec: { ...baseSpec, filterText: scopeText, containerRole: el.containerRole || "listitem" },
      };
    }
  }

  const best = el.locators[0];
  return {
    locator: best?.selector || el.tag,
    strategy: best?.strategy || "css",
    spec: best?.spec || {
      kind: "css",
      value: best?.selector || el.tag,
      frameChain: [],
      verifiedUnique: false,
    },
  };
}

/**
 * Clause-Aware ActionResolver v2.
 *
 * Guarantees:
 * - `effectiveClause` (Given / When / Then) is strictly tracked and inherited across And/But.
 * - `Then` steps ALWAYS resolve to assertions (`assert_*`) or `unresolved` — NEVER `.fill()` or `.click()`.
 * - Empty HTML attributes never earn points; UI stop-words are used only for tag/role compatibility.
 * - Supports English + Bahasa Indonesia specs, container scoping ("Add to cart" on "Backpack"),
 *   `<select>`, checkboxes, hovers, key presses, value/visibility/count assertions, and bounded AI tie-breaking.
 */
export class ActionResolver {
  resolveScenario(
    steps: BDDStep[],
    elements: UIElement[],
    targetUrl?: string
  ): AutomationAction[] {
    let effectiveClause: "Given" | "When" | "Then" = "Given";
    return steps.map((step) => {
      if (step.keyword === "Given" || step.keyword === "When" || step.keyword === "Then") {
        effectiveClause = step.keyword;
      }
      return this.resolveStep(step, elements, targetUrl, effectiveClause);
    });
  }

  async resolveScenarioAsync(
    steps: BDDStep[],
    elements: UIElement[],
    options: Omit<ResolveStepOptions, "effectiveClause"> = {}
  ): Promise<AutomationAction[]> {
    let effectiveClause: "Given" | "When" | "Then" = "Given";
    const results: AutomationAction[] = [];
    for (const step of steps) {
      if (step.keyword === "Given" || step.keyword === "When" || step.keyword === "Then") {
        effectiveClause = step.keyword;
      }
      const action = await this.resolveStepAsync(step, elements, {
        ...options,
        effectiveClause,
      });
      results.push(action);
    }
    return results;
  }

  async resolveStepAsync(
    step: BDDStep,
    elements: UIElement[],
    options: ResolveStepOptions = {}
  ): Promise<AutomationAction> {
    const base = this.resolveStep(step, elements, options.targetUrl, options.effectiveClause);
    if (base.resolution?.status !== "ambiguous" || !base.resolution.candidates.length) {
      return base;
    }

    const pageUrl = options.targetUrl || elements[0]?.pageUrl || "";

    // 1. Check persisted HITL resolution memory first
    if (options.resolutionMemory) {
      const remembered = await options.resolutionMemory.getChoice(pageUrl, step.text);
      if (remembered) {
        const chosen = elements.find((e) => e.id === remembered.elementId);
        if (chosen && base.target) {
          const picked = bestLocatorAndSpec(chosen, base.target.scope);
          return {
            ...base,
            target: { ...base.target, locator: picked.locator, strategy: picked.strategy, spec: picked.spec },
            resolution: {
              ...base.resolution,
              status: "resolved",
              confidence: 0.99,
              elementId: chosen.id,
              reasons: [...base.resolution.reasons, "Resolved via persisted HITL choice"],
            },
          };
        }
      }
    }

    // 2. Bounded AI tie-breaker (can ONLY pick an elementId from top-K live candidates)
    if (options.useAiTieBreaker && options.provider?.disambiguateElement && options.provider.name !== "mock") {
      try {
        const pickedId = await options.provider.disambiguateElement({
          stepText: step.text,
          clause: base.clause || "When",
          candidates: base.resolution.candidates,
        });
        if (pickedId) {
          const chosen = elements.find((e) => e.id === pickedId);
          if (chosen && base.target) {
            const picked = bestLocatorAndSpec(chosen, base.target.scope);
            return {
              ...base,
              target: { ...base.target, locator: picked.locator, strategy: picked.strategy, spec: picked.spec },
              resolution: {
                ...base.resolution,
                status: "resolved",
                confidence: Math.max(base.resolution.confidence, 0.85),
                elementId: chosen.id,
                reasons: [...base.resolution.reasons, "Disambiguated by bounded AI tie-breaker"],
              },
            };
          }
        }
      } catch (err) {
        logger.debug("RESOLVER:TIEBREAK_SKIP", `AI tie-breaker skipped: ${(err as Error).message}`);
      }
    }

    return base;
  }

  resolveStep(
    step: BDDStep,
    elements: UIElement[],
    targetUrl?: string,
    inheritedClause?: "Given" | "When" | "Then"
  ): AutomationAction {
    const clause: "Given" | "When" | "Then" =
      step.keyword === "Given" || step.keyword === "When" || step.keyword === "Then"
        ? step.keyword
        : inheritedClause || "When";

    const rawText = step.text.trim();
    const lower = rawText.toLowerCase();
    const quoted = extractQuotedStrings(rawText);
    const pageUrl = targetUrl || elements[0]?.pageUrl;

    // ════════════════════════════════════════════════════════════════════
    // BRANCH 1: THEN (Assertions ONLY — NEVER mutates DOM via fill/click!)
    // ════════════════════════════════════════════════════════════════════
    if (clause === "Then") {
      return this.resolveAssertionStep(step, rawText, lower, quoted, elements, pageUrl);
    }

    // ════════════════════════════════════════════════════════════════════
    // BRANCH 2: GIVEN / WHEN (Navigation & Interactions)
    // ════════════════════════════════════════════════════════════════════

    // 2.1 Navigation
    if (
      /\b(navigates?\s+to|opens?|visits?|goes?\s+to|loads?|is\s+on\s+the|on\s+the\s+.*page|buka|membuka|kunjungi|berada\s+di\s+halaman|masuk\s+ke\s+halaman)\b/i.test(
        lower
      )
    ) {
      const urlMatch = rawText.match(/https?:\/\/[^\s"'`]+/);
      const pathMatch = rawText.match(/['"`](\/[^\s"'`]*)['"`]/);
      let dest = urlMatch?.[0] || targetUrl || "";
      if (!urlMatch && pathMatch && targetUrl) {
        try {
          dest = new URL(pathMatch[1], targetUrl).toString();
        } catch {
          dest = targetUrl;
        }
      } else if (!urlMatch && quoted[0] && /^https?:\/\//i.test(quoted[0])) {
        dest = quoted[0];
      }

      return {
        type: "navigate",
        clause,
        pageUrl: dest || pageUrl,
        value: dest,
        comment: `${step.keyword} ${rawText}`,
        verifiedLive: false,
        resolution: {
          status: dest ? "resolved" : "unresolved",
          confidence: dest ? 1.0 : 0,
          reasons: dest ? [`Navigation target: ${dest}`] : ["No target URL configured or found in step"],
          candidates: [],
        },
      };
    }

    // 2.2 Explicit Wait
    if (/\b(waits?\s+for|menunggu)\b/i.test(lower)) {
      const msMatch = rawText.match(/(\d+)\s*(?:ms|milliseconds?)/i);
      const secMatch = rawText.match(/(\d+)\s*(?:s|sec|seconds?|detik)/i);
      const waitVal = msMatch ? msMatch[1] : secMatch ? String(Number(secMatch[1]) * 1000) : "1000";
      return {
        type: "wait",
        clause,
        pageUrl,
        value: waitVal,
        comment: `${step.keyword} ${rawText}`,
        verifiedLive: false,
        resolution: { status: "resolved", confidence: 0.9, reasons: ["Explicit wait step"], candidates: [] },
      };
    }

    // 2.3 Select dropdown option
    if (/\b(selects?|chooses?|memilih|pilih\s+opsi)\b/i.test(lower) && /\b(from|in|dropdown|sort|option|dari|urutkan)\b/i.test(lower)) {
      const optionValue = quoted[0] || "";
      const targetHint = rawText
        .replace(/["'][^"']*["']/g, " ")
        .replace(/\b(user|selects?|chooses?|memilih|from|in|option|opsi|dari)\b/gi, " ")
        .trim();
      const match = this.findBestElement(targetHint || "select", elements, {
        preferredTags: ["select"],
        preferredRoles: ["combobox", "listbox"],
      });

      if (match.element && optionValue) {
        const picked = bestLocatorAndSpec(match.element);
        return {
          type: "select",
          clause,
          pageUrl,
          target: { semantic: targetHint || "select", ...picked },
          value: optionValue,
          comment: `${step.keyword} ${rawText}`,
          verifiedLive: false,
          resolution: buildResolutionSummary(match),
        };
      }
    }

    // 2.4 Checkbox check / uncheck
    if (/\b(checks?|ticks?|enables?|centang|mencentang)\b/i.test(lower) && !/\b(checkout|check\s+that|check\s+if)\b/i.test(lower)) {
      const isUncheck = /\b(unchecks?|unticks?|disables?|hapus\s+centang)\b/i.test(lower);
      const targetHint = (quoted[0] || rawText).replace(/\b(user|checks?|unchecks?|ticks?|checkbox|centang|mencentang)\b/gi, " ").trim();
      const match = this.findBestElement(targetHint || "checkbox", elements, {
        preferredTags: ["input"],
        preferredRoles: ["checkbox", "switch"],
        inputTypes: ["checkbox", "radio"],
      });
      if (match.element) {
        const picked = bestLocatorAndSpec(match.element);
        return {
          type: isUncheck ? "uncheck" : "check",
          clause,
          pageUrl,
          target: { semantic: targetHint || "checkbox", ...picked },
          comment: `${step.keyword} ${rawText}`,
          verifiedLive: false,
          resolution: buildResolutionSummary(match),
        };
      }
    }

    // 2.5 Clear / Empty field
    if (/\b(leaves?\s+.*(?:empty|blank)|clears?|kosongkan|mengosongkan)\b/i.test(lower)) {
      const targetHint = rawText
        .replace(/\b(user|leaves?|clears?|empty|blank|kosongkan|mengosongkan|the|field|input)\b/gi, " ")
        .trim();
      const match = this.findBestElement(targetHint, elements, {
        preferredTags: ["input", "textarea"],
        preferredRoles: ["textbox", "searchbox"],
        fillableOnly: true,
      });
      if (match.element) {
        const picked = bestLocatorAndSpec(match.element);
        return {
          type: "clear",
          clause,
          pageUrl,
          target: { semantic: targetHint, ...picked },
          value: "",
          comment: `${step.keyword} ${rawText}`,
          verifiedLive: false,
          resolution: buildResolutionSummary(match),
        };
      }
    }

    // 2.6 Key press
    if (/\b(presses?|hits?\s+key|tekan\s+tombol\s+(?:enter|escape|tab))\b/i.test(lower)) {
      const key = quoted[0] || rawText.match(/\b(Enter|Escape|Tab|Backspace|ArrowDown|ArrowUp|Space)\b/i)?.[1] || "Enter";
      return {
        type: "press",
        clause,
        pageUrl,
        value: key,
        comment: `${step.keyword} ${rawText}`,
        verifiedLive: false,
        resolution: { status: "resolved", confidence: 0.92, reasons: [`Keyboard press: ${key}`], candidates: [] },
      };
    }

    // 2.7 Hover
    if (/\b(hovers?\s+(?:over|on)|arahkan\s+kursor)\b/i.test(lower)) {
      const targetHint = quoted[0] || rawText.replace(/\b(user|hovers?|over|on|arahkan|kursor|ke)\b/gi, " ").trim();
      const match = this.findBestElement(targetHint, elements);
      if (match.element) {
        const picked = bestLocatorAndSpec(match.element);
        return {
          type: "hover",
          clause,
          pageUrl,
          target: { semantic: targetHint, ...picked },
          comment: `${step.keyword} ${rawText}`,
          verifiedLive: false,
          resolution: buildResolutionSummary(match),
        };
      }
    }

    // 2.8 Fill / Enter / Type
    if (/\b(enters?|types?|fills?|inputs?|provides?|writes?|masukkan|memasukkan|isi|mengisi|ketik|mengetik)\b/i.test(lower)) {
      const { value, targetHint } = this.extractFillValueAndTarget(rawText, quoted);
      const match = this.findBestElement(targetHint, elements, {
        preferredTags: ["input", "textarea"],
        preferredRoles: ["textbox", "searchbox", "spinbutton"],
        fillableOnly: true,
      });

      if (match.element) {
        const picked = bestLocatorAndSpec(match.element);
        return {
          type: "fill",
          clause,
          pageUrl,
          target: { semantic: targetHint, ...picked },
          value,
          comment: `${step.keyword} ${rawText}`,
          verifiedLive: false,
          resolution: buildResolutionSummary(match),
        };
      }

      return this.unresolvedAction(step, clause, pageUrl, targetHint, match, `No matching fillable input found for "${targetHint}"`);
    }

    // 2.9 Click / Tap / Press / Submit (with optional container scoping like `"Add to cart" on "Sauce Labs Backpack"`)
    if (/\b(clicks?|taps?|submits?|presses?|opens?\s+.*modal|klik|mengklik|tekan|menekan)\b/i.test(lower)) {
      const { targetHint, scopeText } = this.extractClickTargetAndScope(rawText, quoted);
      const match = this.findBestElement(targetHint, elements, {
        preferredTags: ["button", "a", "input"],
        preferredRoles: ["button", "link", "menuitem", "tab"],
        scopeText,
      });

      if (match.element) {
        const picked = bestLocatorAndSpec(match.element, scopeText);
        return {
          type: "click",
          clause,
          pageUrl,
          target: { semantic: targetHint, scope: scopeText, ...picked },
          comment: `${step.keyword} ${rawText}`,
          verifiedLive: false,
          resolution: buildResolutionSummary(match),
        };
      }

      return this.unresolvedAction(step, clause, pageUrl, targetHint, match, `No matching clickable element found for "${targetHint}"`);
    }

    // Unrecognized Given/When step — refuse to fabricate!
    return {
      type: "unresolved",
      clause,
      pageUrl,
      comment: `${step.keyword} ${rawText}`,
      verifiedLive: false,
      resolution: {
        status: "unresolved",
        confidence: 0,
        reasons: [`No deterministic action pattern matched "${rawText}"`],
        candidates: [],
      },
    };
  }

  private resolveAssertionStep(
    step: BDDStep,
    rawText: string,
    lower: string,
    quoted: string[],
    elements: UIElement[],
    pageUrl?: string
  ): AutomationAction {
    // A1. URL assertion (redirected to /inventory, URL contains ..., diarahkan ke ...)
    const pathMatch = rawText.match(/(?:['"`](\/[^\s"'`]*)['"`]|(\/[a-zA-Z0-9._/-]+))/);
    if (
      /\b(redirected?\s+to|url\s+(?:contains?|includes?|is|matches?|should)|navigated\s+to|diarahkan\s+ke|berpindah\s+ke)\b/i.test(
        lower
      ) ||
      (pathMatch && /\b(page|url|halaman|route|inventory|dashboard|home|checkout)\b/i.test(lower))
    ) {
      const expectedUrl = pathMatch?.[1] || pathMatch?.[2] || quoted[0] || "";
      if (expectedUrl) {
        return {
          type: "assert_url",
          clause: "Then",
          pageUrl,
          expected: expectedUrl,
          comment: `${step.keyword} ${rawText}`,
          verifiedLive: false,
          resolution: {
            status: "resolved",
            confidence: 0.95,
            reasons: [`Expected URL pattern: ${expectedUrl}`],
            candidates: [],
          },
        };
      }
    }

    // A2. Input value assertion ("Username field contains 'standard_user'" / "Password input is filled")
    if (
      /\b(field|input|kolom|kotak)\b/i.test(lower) &&
      /\b(contains?|has\s+value|equals?|is\s+filled|berisi|terisi)\b/i.test(lower)
    ) {
      const expectedVal = quoted[0] || "";
      const targetHint = rawText
        .replace(/["'][^"']*["']/g, " ")
        .replace(/\b(contains?|has\s+value|equals?|is\s+filled|entered\s+value|berisi|terisi|the|field|input)\b/gi, " ")
        .trim();
      const match = this.findBestElement(targetHint, elements, {
        preferredTags: ["input", "textarea", "select"],
        preferredRoles: ["textbox", "combobox"],
        fillableOnly: true,
      });

      if (match.element) {
        const picked = bestLocatorAndSpec(match.element);
        return {
          type: "assert_value",
          clause: "Then",
          pageUrl,
          target: { semantic: targetHint, ...picked },
          expected: expectedVal,
          comment: `${step.keyword} ${rawText}`,
          verifiedLive: false,
          resolution: buildResolutionSummary(match),
        };
      }
    }

    // A3. Hidden / Not visible assertion
    if (/\b(not\s+visible|hidden|disappears?|closed|tidak\s+terlihat|tersembunyi|tertutup)\b/i.test(lower)) {
      const targetHint = quoted[0] || rawText.replace(/\b(is|should\s+be|not\s+visible|hidden|disappears?|closed|tidak\s+terlihat|tersembunyi|the)\b/gi, " ").trim();
      const match = this.findBestElement(targetHint, elements);
      if (match.element) {
        const picked = bestLocatorAndSpec(match.element);
        return {
          type: "assert_hidden",
          clause: "Then",
          pageUrl,
          target: { semantic: targetHint, ...picked },
          comment: `${step.keyword} ${rawText}`,
          verifiedLive: false,
          resolution: buildResolutionSummary(match),
        };
      }
    }

    // A4. Text / Error / Toast / Badge assertion
    const isErrorIntent = /\b(error|alert|warning|invalid|locked|required|kesalahan|gagal|peringatan)\b/i.test(lower);
    const hasTextIntent =
      isErrorIntent ||
      /\b(sees?|displays?|shows?|contains?|updates?\s+to|reads?|text|message|toast|badge|melihat|menampilkan|muncul|pesan|berubah\s+menjadi)\b/i.test(
        lower
      );

    if (hasTextIntent) {
      const expectedText = quoted[0] || "";
      const targetHint = rawText
        .replace(/["'][^"']*["']/g, " ")
        .replace(/\b(user|should|sees?|displays?|shows?|contains?|updates?\s+to|saying|with|melihat|menampilkan|muncul|yang|berisi)\b/gi, " ")
        .trim();

      const preferredRoles = isErrorIntent ? ["alert", "status"] : ["heading", "status", "alert"];
      const match = this.findBestElement(targetHint || (isErrorIntent ? "error" : expectedText), elements, {
        preferredRoles,
      });

      if (match.element) {
        const picked = bestLocatorAndSpec(match.element);
        return {
          type: expectedText ? "assert_text" : "assert_visible",
          clause: "Then",
          pageUrl,
          target: { semantic: targetHint || expectedText, ...picked },
          expected: expectedText || undefined,
          comment: `${step.keyword} ${rawText}`,
          verifiedLive: false,
          resolution: buildResolutionSummary(match),
        };
      }

      // If we have explicit quoted text and no specific element matched, assert visible text on page
      if (expectedText && !isErrorIntent) {
        return {
          type: "assert_text",
          clause: "Then",
          pageUrl,
          target: {
            semantic: expectedText,
            locator: `text="${expectedText}"`,
            strategy: "text",
            spec: { kind: "text", value: expectedText, frameChain: [], verifiedUnique: false },
          },
          expected: expectedText,
          comment: `${step.keyword} ${rawText}`,
          verifiedLive: false,
          resolution: {
            status: "resolved",
            confidence: 0.8,
            reasons: [`Page text assertion for "${expectedText}"`],
            candidates: [],
          },
        };
      }

      if (isErrorIntent) {
        return {
          type: expectedText ? "assert_text" : "assert_visible",
          clause: "Then",
          pageUrl,
          target: {
            semantic: "error message",
            locator: '[role="alert"], [data-test="error"]',
            strategy: "role",
            spec: { kind: "role", value: "alert", role: "alert", frameChain: [], verifiedUnique: false },
          },
          expected: expectedText || undefined,
          comment: `${step.keyword} ${rawText}`,
          verifiedLive: false,
          resolution: {
            status: "resolved",
            confidence: 0.78,
            reasons: ["Standard ARIA alert role assertion"],
            candidates: [],
          },
        };
      }
    }

    // A5. Generic visibility assertion
    if (/\b(visible|displayed|shown|appears?|present|loaded|terlihat|ditampilkan|tampil)\b/i.test(lower)) {
      const targetHint = quoted[0] || rawText.replace(/\b(is|are|should\s+be|visible|displayed|shown|appears?|terlihat|tampil|the)\b/gi, " ").trim();
      const match = this.findBestElement(targetHint, elements);
      if (match.element) {
        const picked = bestLocatorAndSpec(match.element);
        return {
          type: "assert_visible",
          clause: "Then",
          pageUrl,
          target: { semantic: targetHint, ...picked },
          comment: `${step.keyword} ${rawText}`,
          verifiedLive: false,
          resolution: buildResolutionSummary(match),
        };
      }
    }

    return {
      type: "unresolved",
      clause: "Then",
      pageUrl,
      comment: `${step.keyword} ${rawText}`,
      verifiedLive: false,
      resolution: {
        status: "unresolved",
        confidence: 0,
        reasons: [`No verified UI evidence matched assertion "${rawText}"`],
        candidates: [],
      },
    };
  }

  private extractFillValueAndTarget(rawText: string, quoted: string[]): { value: string; targetHint: string } {
    // Pattern A: enter "value" into "target" (or into target field)
    const intoMatch = rawText.match(
      /(?:enters?|types?|fills?|inputs?|provides?|writes?|masukkan|memasukkan|isi|mengisi|ketik)\s+["'`]([^"'`]*)["'`]\s+(?:into|in|to|ke(?:\s+dalam)?|pada)\s+(.+)$/i
    );
    if (intoMatch) {
      return {
        value: intoMatch[1],
        targetHint: intoMatch[2].replace(/["'`]/g, "").trim(),
      };
    }

    // Pattern B: enter username "standard_user" / fill password with `secret`
    const beforeQuote = rawText.match(
      /(?:enters?|types?|fills?|inputs?|provides?|writes?|masukkan|memasukkan|isi|mengisi|ketik)\s+(?:the\s+)?(.+?)\s+(?:with\s+|as\s+|dengan\s+)?["'`]([^"'`]*)["'`]/i
    );
    if (beforeQuote && beforeQuote[1].trim().length > 0 && !/^(?:valid|invalid|a|an)\s*$/i.test(beforeQuote[1].trim())) {
      return {
        value: beforeQuote[2],
        targetHint: beforeQuote[1].replace(/["'`]/g, "").trim(),
      };
    }

    // Pattern C: two quoted strings -> assume 1st is value, 2nd is target (e.g. Enter 'val' into 'field')
    if (quoted.length >= 2) {
      return { value: quoted[0], targetHint: quoted[1] };
    }

    const value = quoted[0] || "";
    const targetHint = rawText
      .replace(/["'`][^"'`]*["'`]/g, " ")
      .replace(/\b(user|enters?|types?|fills?|inputs?|provides?|writes?|into|in|with|valid|invalid|masukkan|memasukkan|isi|mengisi|ketik|ke|pada|pengguna)\b/gi, " ")
      .replace(/\s+/g, " ")
      .trim();

    return { value, targetHint };
  }

  private extractClickTargetAndScope(rawText: string, quoted: string[]): { targetHint: string; scopeText?: string } {
    // Pattern: Click "Add to cart" button on "Sauce Labs Backpack" / Click 'Add to cart' on Sauce Labs Backpack
    const scopedMatch = rawText.match(
      /(?:clicks?|taps?|presses?|klik|mengklik|tekan)\s+(?:the\s+)?(.+?)\s+(?:on|in|for|inside|pada|di)\s+(?:the\s+)?(?:row\s+|card\s+|item\s+|product\s+)?["']?([^"']+?)["']?$/i
    );

    if (scopedMatch) {
      const candidateTarget = scopedMatch[1].replace(/["'`]/g, "").trim();
      const candidateScope = scopedMatch[2].replace(/["'`]/g, "").trim();
      // Only treat as container scope if scope isn't just "the page" / "login page"
      if (candidateScope && !/^(?:the\s+)?(?:page|screen|form|halaman)$/i.test(candidateScope)) {
        return { targetHint: candidateTarget, scopeText: candidateScope };
      }
    }

    if (quoted.length >= 2) {
      return { targetHint: quoted[0], scopeText: quoted[1] };
    }

    const targetHint =
      quoted[0] ||
      rawText
        .replace(/\b(user|clicks?|taps?|submits?|presses?|the|on|klik|mengklik|tekan|menekan|pengguna)\b/gi, " ")
        .replace(/\s+/g, " ")
        .trim();

    return { targetHint };
  }

  private unresolvedAction(
    step: BDDStep,
    clause: "Given" | "When" | "Then",
    pageUrl: string | undefined,
    semantic: string,
    match: ElementMatchResult,
    reason: string
  ): AutomationAction {
    return {
      type: "unresolved",
      clause,
      pageUrl,
      target: { semantic },
      comment: `${step.keyword} ${step.text}`,
      verifiedLive: false,
      resolution: {
        status: "unresolved",
        confidence: 0,
        reasons: [reason, ...match.reasons],
        candidates: match.candidates.slice(0, 5).map((c) => ({
          elementId: c.element.id,
          label: c.element.accessibleName || c.element.text || c.element.name || c.element.tag,
          selector: c.element.locators[0]?.selector || c.element.tag,
          score: c.score,
        })),
      },
    };
  }

  findBestElement(
    noun: string,
    elements: UIElement[],
    options: {
      preferredTags?: string[];
      preferredRoles?: string[];
      inputTypes?: string[];
      fillableOnly?: boolean;
      scopeText?: string;
    } = {}
  ): ElementMatchResult {
    const cleanNoun = noun.trim();
    const baseTokens = tokenize(cleanNoun);
    const expandedTokens = expandTokens(baseTokens);
    const nounCompact = cleanNoun.toLowerCase().replace(/[^a-z0-9]/g, "");
    const scopeLower = options.scopeText?.toLowerCase().trim();

    if (elements.length === 0) {
      return { score: 0, confidence: 0, status: "unresolved", reasons: ["No UI elements discovered"], candidates: [] };
    }

    const candidates: ScoredCandidate[] = [];

    for (const el of elements) {
      // Filter non-fillable inputs when resolving fill/clear/assert_value
      if (options.fillableOnly) {
        if (el.tag === "input") {
          const t = (el.attributes.type || "text").toLowerCase();
          if (NON_FILLABLE_TYPES.has(t)) continue;
        } else if (el.tag !== "textarea" && el.tag !== "select" && el.ariaRole !== "textbox") {
          continue;
        }
      }

      if (options.inputTypes && el.tag === "input") {
        const t = (el.attributes.type || "text").toLowerCase();
        if (!options.inputTypes.includes(t)) continue;
      }

      let score = 0;
      const reasons: string[] = [];
      let semanticMatches = 0;

      // Helper to score a single semantic channel (capped per channel to prevent attribute spam)
      const scoreChannel = (channelName: string, rawVal: string | undefined, exactPts: number, tokenPts: number) => {
        if (!rawVal || !rawVal.trim()) return;
        const valLower = rawVal.toLowerCase().trim();
        const valCompact = valLower.replace(/[^a-z0-9]/g, "");
        if (!valCompact) return;

        if (nounCompact && (valCompact === nounCompact || valLower === cleanNoun.toLowerCase())) {
          score += exactPts;
          semanticMatches++;
          reasons.push(`Exact ${channelName} match: "${rawVal.slice(0, 40)}"`);
          return;
        }

        const matched = expandedTokens.filter((t) => valLower.includes(t));
        if (matched.length > 0) {
          const coverage = baseTokens.length > 0 ? Math.min(1, matched.length / baseTokens.length) : 1;
          const pts = Math.round(tokenPts * (0.6 + 0.4 * coverage) * 10) / 10;
          score += pts;
          semanticMatches += matched.length;
          reasons.push(`${channelName} match [${matched.join(", ")}]: "${rawVal.slice(0, 40)}"`);
        }
      };

      // Channel 1: Accessible name / aria-label / label
      scoreChannel("accessibleName", el.accessibleName, 8, 5);

      // Channel 2: Visible text
      if (el.text && el.text !== el.accessibleName) {
        scoreChannel("text", el.text, 7, 4.5);
      }

      // Channel 3: data-test / data-testid / id / name / placeholder (strictly non-empty!)
      const bestAttrVal =
        el.attributes["data-test"] ||
        el.attributes["data-testid"] ||
        el.attributes["data-cy"] ||
        el.attributes.placeholder ||
        el.name ||
        el.attributes.id;
      scoreChannel("attribute", bestAttrVal, 7, 4.5);

      // Channel 4: Container scope match ("Add to cart" on "Sauce Labs Backpack")
      if (scopeLower) {
        const containerMatch =
          (el.containerText && el.containerText.toLowerCase().includes(scopeLower)) ||
          (bestAttrVal && bestAttrVal.toLowerCase().includes(scopeLower.replace(/\s+/g, "-"))) ||
          (bestAttrVal && scopeLower.split(/\s+/).some((w) => w.length >= 4 && bestAttrVal.toLowerCase().includes(w)));
        if (containerMatch) {
          score += 6;
          semanticMatches++;
          reasons.push(`Container scope match: "${options.scopeText}"`);
        }
      }

      // Require real semantic overlap (prevents generic "button" from matching login-button)
      if (semanticMatches === 0 && baseTokens.length > 0) {
        continue;
      }

      // Role & tag compatibility bonuses (only applied when semantic overlap exists or noun was purely structural like "checkbox")
      if (options.preferredRoles?.length) {
        const elRole = (el.ariaRole || el.role || "").toLowerCase();
        if (elRole && options.preferredRoles.includes(elRole)) {
          score += 2.5;
          reasons.push(`Preferred role: ${elRole}`);
        }
      }

      if (options.preferredTags?.includes(el.tag)) {
        score += 2;
        reasons.push(`Preferred tag: <${el.tag}>`);
      }

      if (el.locators[0]?.verifiedUnique) {
        score += 1.5;
        reasons.push("Live verified unique locator");
      }

      if (score > 0) {
        candidates.push({ element: el, score, reasons });
      }
    }

    candidates.sort((a, b) => b.score - a.score);

    const minThreshold = baseTokens.length === 0 ? 2 : 4;
    if (candidates.length === 0 || candidates[0].score < minThreshold) {
      return {
        score: candidates[0]?.score ?? 0,
        confidence: 0,
        status: "unresolved",
        reasons: [`Score below threshold (< ${minThreshold})`],
        candidates,
      };
    }

    const top = candidates[0];
    const confidence = Math.min(1.0, Math.round((top.score / 14) * 100) / 100);
    const isAmbiguous = candidates.length > 1 && top.score - candidates[1].score <= 1;
    const status = isAmbiguous ? "ambiguous" : "resolved";

    return {
      element: top.element,
      score: top.score,
      confidence,
      status,
      reasons: top.reasons,
      candidates,
    };
  }
}
