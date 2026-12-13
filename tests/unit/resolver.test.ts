import { describe, it, expect } from "vitest";
import { ActionResolver, type UIElement, type BDDStep } from "../../src/index.js";

const mockElements: UIElement[] = [
  {
    id: "el-user",
    tag: "input",
    ariaRole: "textbox",
    accessibleName: "Username",
    name: "user-name",
    visible: true,
    enabled: true,
    inShadowDom: false,
    attributes: { "data-test": "username", placeholder: "Username", required: "" },
    locators: [
      {
        selector: '[data-test="username"]',
        strategy: "test-id",
        confidence: 0.98,
        isResilient: true,
        verifiedUnique: true,
        spec: { kind: "testId", value: "username", frameChain: [], verifiedUnique: true },
      },
    ],
    pageUrl: "http://127.0.0.1/login",
  },
  {
    id: "el-pass",
    tag: "input",
    ariaRole: "textbox",
    accessibleName: "Password",
    name: "password",
    visible: true,
    enabled: true,
    inShadowDom: false,
    attributes: { "data-test": "password", type: "password", required: "" },
    locators: [
      {
        selector: '[data-test="password"]',
        strategy: "test-id",
        confidence: 0.98,
        isResilient: true,
        verifiedUnique: true,
        spec: { kind: "testId", value: "password", frameChain: [], verifiedUnique: true },
      },
    ],
    pageUrl: "http://127.0.0.1/login",
  },
  {
    id: "el-login",
    tag: "button",
    ariaRole: "button",
    accessibleName: "Login",
    text: "Login",
    visible: true,
    enabled: true,
    inShadowDom: false,
    attributes: { "data-test": "login-button", type: "submit" },
    locators: [
      {
        selector: '[data-test="login-button"]',
        strategy: "test-id",
        confidence: 0.98,
        isResilient: true,
        verifiedUnique: true,
        spec: { kind: "testId", value: "login-button", frameChain: [], verifiedUnique: true },
      },
    ],
    pageUrl: "http://127.0.0.1/login",
  },
  {
    id: "el-sort",
    tag: "select",
    ariaRole: "combobox",
    accessibleName: "Sort by",
    visible: true,
    enabled: true,
    inShadowDom: false,
    attributes: { "data-test": "product-sort" },
    locators: [
      {
        selector: '[data-test="product-sort"]',
        strategy: "test-id",
        confidence: 0.98,
        isResilient: true,
        verifiedUnique: true,
        spec: { kind: "testId", value: "product-sort", frameChain: [], verifiedUnique: true },
      },
    ],
    pageUrl: "http://127.0.0.1/inventory",
  },
  {
    id: "el-stock",
    tag: "input",
    ariaRole: "checkbox",
    accessibleName: "In stock only",
    visible: true,
    enabled: true,
    inShadowDom: false,
    attributes: { "data-test": "in-stock", type: "checkbox" },
    locators: [
      {
        selector: '[data-test="in-stock"]',
        strategy: "test-id",
        confidence: 0.98,
        isResilient: true,
        verifiedUnique: true,
        spec: { kind: "testId", value: "in-stock", frameChain: [], verifiedUnique: true },
      },
    ],
    pageUrl: "http://127.0.0.1/inventory",
  },
  {
    id: "el-add-bp",
    tag: "button",
    ariaRole: "button",
    accessibleName: "Add to cart",
    text: "Add to cart",
    containerText: "Sauce Labs Backpack",
    containerRole: "listitem",
    visible: true,
    enabled: true,
    inShadowDom: false,
    attributes: { "data-test": "add-to-cart-backpack" },
    locators: [
      {
        selector: '[data-test="add-to-cart-backpack"]',
        strategy: "test-id",
        confidence: 0.98,
        isResilient: true,
        verifiedUnique: true,
        spec: { kind: "role", value: "Add to cart", role: "button", name: "Add to cart", frameChain: [], verifiedUnique: false },
      },
    ],
    pageUrl: "http://127.0.0.1/inventory",
  },
  {
    id: "el-add-bike",
    tag: "button",
    ariaRole: "button",
    accessibleName: "Add to cart",
    text: "Add to cart",
    containerText: "Sauce Labs Bike Light",
    containerRole: "listitem",
    visible: true,
    enabled: true,
    inShadowDom: false,
    attributes: { "data-test": "add-to-cart-bike-light" },
    locators: [
      {
        selector: '[data-test="add-to-cart-bike-light"]',
        strategy: "test-id",
        confidence: 0.98,
        isResilient: true,
        verifiedUnique: true,
        spec: { kind: "role", value: "Add to cart", role: "button", name: "Add to cart", frameChain: [], verifiedUnique: false },
      },
    ],
    pageUrl: "http://127.0.0.1/inventory",
  },
];

describe("Clause-Aware ActionResolver v2", () => {
  const resolver = new ActionResolver();

  it("NEVER converts Then assertions into .fill() mutations (Smoking Gun regression fix)", () => {
    const steps: BDDStep[] = [
      { keyword: "When", text: 'Enter "standard_user" into username' },
      { keyword: "Then", text: 'Username input field contains "standard_user"' },
      { keyword: "And", text: "Password input field is filled" },
    ];
    const actions = resolver.resolveScenario(steps, mockElements);

    expect(actions[0].type).toBe("fill");
    expect(actions[0].target?.locator).toBe('[data-test="username"]');

    // Inherited Then clause -> assert_value, NEVER fill!
    expect(actions[1].type).toBe("assert_value");
    expect(actions[1].expected).toBe("standard_user");
    expect(actions[2].type).toBe("assert_value");
    expect(actions[2].target?.locator).toBe('[data-test="password"]');
  });

  it("resolves backtick-quoted values, <select>, checkbox, and container-scoped clicks", () => {
    const fillAction = resolver.resolveStep(
      { keyword: "When", text: "user enters username `standard_user`" },
      mockElements
    );
    expect(fillAction.type).toBe("fill");
    expect(fillAction.value).toBe("standard_user");
    expect(fillAction.target?.locator).toBe('[data-test="username"]');

    const selectAction = resolver.resolveStep(
      { keyword: "When", text: 'user selects "Price (low to high)" from Sort by dropdown' },
      mockElements
    );
    expect(selectAction.type).toBe("select");
    expect(selectAction.target?.locator).toBe('[data-test="product-sort"]');

    const checkAction = resolver.resolveStep(
      { keyword: "When", text: 'user checks "In stock only" checkbox' },
      mockElements
    );
    expect(checkAction.type).toBe("check");
    expect(checkAction.target?.locator).toBe('[data-test="in-stock"]');

    const scopedClick = resolver.resolveStep(
      { keyword: "When", text: 'Click "Add to cart" button on "Sauce Labs Backpack"' },
      mockElements
    );
    expect(scopedClick.type).toBe("click");
    expect(scopedClick.target?.locator).toBe('[data-test="add-to-cart-backpack"]');
    expect(scopedClick.target?.spec?.filterText).toBe("Sauce Labs Backpack");
  });

  it("supports Bahasa Indonesia steps mapped cross-lingually to English UI labels", () => {
    const steps: BDDStep[] = [
      { keyword: "Given", text: 'pengguna membuka "http://127.0.0.1/login"' },
      { keyword: "When", text: 'pengguna memasukkan "standard_user" ke kolom username' },
      { keyword: "And", text: 'pengguna memasukkan "secret_sauce" ke kata sandi' },
      { keyword: "And", text: 'pengguna klik tombol "Masuk"' },
      { keyword: "Then", text: 'pengguna diarahkan ke "/inventory"' },
    ];
    const actions = resolver.resolveScenario(steps, mockElements);
    expect(actions[0].type).toBe("navigate");
    expect(actions[1].type).toBe("fill");
    expect(actions[1].target?.locator).toBe('[data-test="username"]');
    expect(actions[2].type).toBe("fill");
    expect(actions[2].target?.locator).toBe('[data-test="password"]');
    expect(actions[3].type).toBe("click");
    expect(actions[3].target?.locator).toBe('[data-test="login-button"]');
    expect(actions[4].type).toBe("assert_url");
    expect(actions[4].expected).toBe("/inventory");
  });

  it("refuses to match generic 'button' to login-button when target is missing (unresolved)", () => {
    const action = resolver.resolveStep(
      { keyword: "When", text: 'Click "Download Invoice" button' },
      mockElements.slice(0, 3)
    );
    expect(action.type).toBe("unresolved");
    expect(action.resolution?.status).toBe("unresolved");
  });
});
