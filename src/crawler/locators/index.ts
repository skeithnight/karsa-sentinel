import type { LocatorCandidate, LocatorSpec } from "../../core/schemas/index.js";

export interface RawElementInfo {
  tag: string;
  id?: string;
  name?: string;
  type?: string;
  role?: string;
  ariaRole?: string;
  accessibleName?: string;
  ariaLabel?: string;
  placeholder?: string;
  text?: string;
  dataTestId?: string;
  dataTestAttr?: string;
  labelText?: string;
  containerText?: string;
  containerRole?: string;
  frameSelector?: string;
  classes?: string;
}

const VALID_ROLES = new Set([
  "button",
  "link",
  "textbox",
  "checkbox",
  "radio",
  "combobox",
  "listbox",
  "option",
  "menuitem",
  "tab",
  "heading",
  "alert",
  "status",
  "dialog",
  "listitem",
  "row",
  "searchbox",
  "spinbutton",
  "switch",
]);

function escapeAttrValue(val: string): string {
  return val.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

function inferImplicitRole(info: RawElementInfo): string | undefined {
  if (info.ariaRole && VALID_ROLES.has(info.ariaRole)) return info.ariaRole;
  if (info.role && VALID_ROLES.has(info.role)) return info.role;

  const tag = info.tag.toLowerCase();
  const type = (info.type || "").toLowerCase();
  if (tag === "button") return "button";
  if (tag === "a") return "link";
  if (tag === "select") return "combobox";
  if (tag === "textarea") return "textbox";
  if (/^h[1-6]$/.test(tag)) return "heading";
  if (tag === "input") {
    if (type === "submit" || type === "button" || type === "reset") return "button";
    if (type === "checkbox") return "checkbox";
    if (type === "radio") return "radio";
    if (type === "search") return "searchbox";
    if (type === "number") return "spinbutton";
    if (type !== "hidden") return "textbox";
  }
  return undefined;
}

/**
 * Compiles a structured LocatorSpec into safe, idiomatic Playwright locator TypeScript code.
 * Every string literal is emitted via JSON.stringify() so code injection is impossible.
 */
export function compileLocatorSpecToCode(spec: LocatorSpec, rootVar = "page"): string {
  let chain = rootVar;

  if (spec.frameChain && spec.frameChain.length > 0) {
    for (const frameSel of spec.frameChain) {
      chain += `.frameLocator(${JSON.stringify(frameSel)})`;
    }
  }

  if (spec.filterText) {
    const containerRole = spec.containerRole && VALID_ROLES.has(spec.containerRole) ? spec.containerRole : "listitem";
    chain += `.getByRole(${JSON.stringify(containerRole)}).filter({ hasText: ${JSON.stringify(spec.filterText)} })`;
  }

  switch (spec.kind) {
    case "testId":
      chain += `.getByTestId(${JSON.stringify(spec.value)})`;
      break;
    case "role": {
      const role = spec.role || "button";
      if (spec.name) {
        const opts = spec.exact ? `{ name: ${JSON.stringify(spec.name)}, exact: true }` : `{ name: ${JSON.stringify(spec.name)} }`;
        chain += `.getByRole(${JSON.stringify(role)}, ${opts})`;
      } else {
        chain += `.getByRole(${JSON.stringify(role)})`;
      }
      break;
    }
    case "label":
      chain += `.getByLabel(${JSON.stringify(spec.value)})`;
      break;
    case "placeholder":
      chain += `.getByPlaceholder(${JSON.stringify(spec.value)})`;
      break;
    case "text":
      chain += `.getByText(${JSON.stringify(spec.value)})`;
      break;
    case "css":
    case "xpath":
    default:
      chain += `.locator(${JSON.stringify(spec.value)})`;
      break;
  }

  if (spec.nth !== undefined && spec.nth >= 0) {
    chain += `.nth(${spec.nth})`;
  }

  return chain;
}

/**
 * Compiles either a structured LocatorSpec or fallback raw selector string into Playwright code.
 */
export function compileTargetToPlaywrightCode(
  locator: string | undefined,
  spec: LocatorSpec | undefined,
  rootVar = "page"
): string {
  if (spec) {
    return compileLocatorSpecToCode(spec, rootVar);
  }
  return `${rootVar}.locator(${JSON.stringify(locator || "body")})`;
}

export class LocatorGenerator {
  generate(info: RawElementInfo): LocatorCandidate[] {
    const candidates: LocatorCandidate[] = [];
    const frameChain = info.frameSelector ? [info.frameSelector] : [];
    const role = inferImplicitRole(info);
    const accessibleName = (info.accessibleName || info.ariaLabel || info.labelText || info.text || "").trim();

    // 1. Test ID attribute (highest resilience)
    if (info.dataTestId) {
      const attr = info.dataTestAttr || "data-test";
      const escapedVal = escapeAttrValue(info.dataTestId);
      const isDefaultTestId = attr === "data-testid" || attr === "data-test";
      candidates.push({
        selector: `[${attr}="${escapedVal}"]`,
        strategy: "test-id",
        confidence: 0.98,
        isResilient: true,
        verifiedUnique: false,
        spec: isDefaultTestId
          ? {
              kind: "testId",
              value: info.dataTestId,
              frameChain,
              verifiedUnique: false,
            }
          : {
              kind: "css",
              value: `[${attr}="${escapedVal}"]`,
              frameChain,
              verifiedUnique: false,
            },
      });
    }

    // 2. Semantic ARIA role + accessible name
    if (role && accessibleName && accessibleName.length <= 80) {
      candidates.push({
        selector: `role=${role}[name="${escapeAttrValue(accessibleName)}"]`,
        strategy: "role",
        confidence: 0.94,
        isResilient: true,
        verifiedUnique: false,
        spec: {
          kind: "role",
          value: accessibleName,
          role,
          name: accessibleName,
          frameChain,
          verifiedUnique: false,
        },
      });
    }

    // 3. Explicit <label> or aria-label
    const labelStr = (info.labelText || info.ariaLabel || "").trim();
    if (labelStr && labelStr.length <= 80) {
      candidates.push({
        selector: `label=${labelStr}`,
        strategy: "label",
        confidence: 0.92,
        isResilient: true,
        verifiedUnique: false,
        spec: {
          kind: "label",
          value: labelStr,
          frameChain,
          verifiedUnique: false,
        },
      });
    }

    // 4. Placeholder (inputs/textareas)
    if (info.placeholder && info.placeholder.trim().length > 0) {
      const ph = info.placeholder.trim();
      candidates.push({
        selector: `[placeholder="${escapeAttrValue(ph)}"]`,
        strategy: "placeholder",
        confidence: 0.88,
        isResilient: true,
        verifiedUnique: false,
        spec: {
          kind: "placeholder",
          value: ph,
          frameChain,
          verifiedUnique: false,
        },
      });
    }

    // 5. Stable #id (avoid dynamic random hashes)
    if (info.id && !/^\d/.test(info.id) && !/[a-f0-9]{10,}/i.test(info.id)) {
      candidates.push({
        selector: `#${info.id}`,
        strategy: "css",
        confidence: 0.85,
        isResilient: true,
        verifiedUnique: false,
        spec: {
          kind: "css",
          value: `#${info.id}`,
          frameChain,
          verifiedUnique: false,
        },
      });
    }

    // 6. Name attribute
    if (info.name && info.name.trim()) {
      const escaped = escapeAttrValue(info.name.trim());
      candidates.push({
        selector: `${info.tag}[name="${escaped}"]`,
        strategy: "css",
        confidence: 0.82,
        isResilient: true,
        verifiedUnique: false,
        spec: {
          kind: "css",
          value: `${info.tag}[name="${escaped}"]`,
          frameChain,
          verifiedUnique: false,
        },
      });
    }

    // 7. Visible text fallback
    if (info.text && info.text.trim().length > 0 && info.text.trim().length <= 60) {
      const cleanText = info.text.trim();
      candidates.push({
        selector: `text="${escapeAttrValue(cleanText)}"`,
        strategy: "text",
        confidence: 0.78,
        isResilient: true,
        verifiedUnique: false,
        spec: {
          kind: "text",
          value: cleanText,
          frameChain,
          verifiedUnique: false,
        },
      });
    }

    // 8. Scoped container fallback (e.g., repeated "Add to cart" buttons inside product cards)
    if (role && accessibleName && info.containerText) {
      candidates.push({
        selector: `role=${info.containerRole || "listitem"} >> text="${escapeAttrValue(info.containerText)}" >> role=${role}[name="${escapeAttrValue(accessibleName)}"]`,
        strategy: "role",
        confidence: 0.91,
        isResilient: true,
        verifiedUnique: false,
        spec: {
          kind: "role",
          value: accessibleName,
          role,
          name: accessibleName,
          filterText: info.containerText,
          containerRole: info.containerRole || "listitem",
          frameChain,
          verifiedUnique: false,
        },
      });
    }

    if (candidates.length === 0) {
      candidates.push({
        selector: info.tag,
        strategy: "css",
        confidence: 0.3,
        isResilient: false,
        verifiedUnique: false,
        spec: {
          kind: "css",
          value: info.tag,
          frameChain,
          verifiedUnique: false,
        },
      });
    }

    return candidates.sort((a, b) => b.confidence - a.confidence);
  }
}
