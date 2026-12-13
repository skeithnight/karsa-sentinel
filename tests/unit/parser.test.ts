import { describe, it, expect } from "vitest";
import {
  DocumentParserRegistry,
  MarkdownRequirementParser,
  GherkinFeatureParser,
  CsvRequirementParser,
} from "../../src/index.js";

describe("Multi-Format Document Parsers (EN + Bahasa Indonesia)", () => {
  it("parses BOTH un-bulleted README Quickstart markdown AND bulleted markdown", async () => {
    const parser = new MarkdownRequirementParser();
    const quickstartMd = `# User Login

Target URL: https://example.com/login

## Scenario 1: Successful Login
Given user navigates to "https://example.com/login"
When user enters "standard_user" into username
And user enters "secret_sauce" into password
And user clicks "Login"
Then user should be redirected to "/inventory"
`;
    const req = await parser.parse("docs/login.md", quickstartMd);
    expect(req.id).toBe("req-login");
    expect(req.targetUrl).toBe("https://example.com/login");
    expect(req.scenarios).toHaveLength(1);
    expect(req.scenarios[0]).toContain('Given user navigates to "https://example.com/login"');
    expect(req.scenarios[0]).toContain('Then user should be redirected to "/inventory"');
  });

  it("parses Bahasa Indonesia Gherkin keywords (Diberikan/Ketika/Maka/Dan)", async () => {
    const parser = new MarkdownRequirementParser();
    const idSpec = `# Fitur Autentikasi Pengguna

Target URL: http://127.0.0.1:4173/login

## Skenario 1: Login Berhasil
Diberikan pengguna membuka "http://127.0.0.1:4173/login"
Ketika pengguna memasukkan "standard_user" ke username
Dan pengguna memasukkan "secret_sauce" ke password
Dan pengguna klik tombol "Login"
Maka pengguna diarahkan ke "/inventory"
`;
    const req = await parser.parse("specs/login-id.md", idSpec);
    expect(["id", "mixed"]).toContain(req.language);
    expect(req.scenarios).toHaveLength(1);
    expect(req.scenarios[0]).toContain('Given pengguna membuka "http://127.0.0.1:4173/login"');
    expect(req.scenarios[0]).toContain('Then pengguna diarahkan ke "/inventory"');
  });

  it("parses existing .feature files including Background steps", async () => {
    const parser = new GherkinFeatureParser();
    const featureContent = `@smoke @auth
Feature: Checkout Auth
  Background:
    Given user navigates to "https://shop.local/login"

  Scenario: Valid Login
    When user enters "alice" into username
    Then user sees "Products"
`;
    const req = await parser.parse("features/auth.feature", featureContent);
    expect(req.title).toBe("Checkout Auth");
    expect(req.tags).toContain("smoke");
    expect(req.scenarios[0]).toContain('Given user navigates to "https://shop.local/login"');
    expect(req.scenarios[0]).toContain('Then user sees "Products"');
  });

  it("imports manual QA CSV exports (Excel / TestRail / TIMS)", async () => {
    const registry = new DocumentParserRegistry();
    const csv = `Feature,Title,URL,Preconditions,Steps,Expected Result
E-Commerce Auth,Valid Login,http://127.0.0.1:4173/login,,"1. Enter ""standard_user"" into username
2. Enter ""secret_sauce"" into password
3. Click ""Login""",Redirected to "/inventory"
E-Commerce Auth,Locked User,http://127.0.0.1:4173/login,,"1. Enter ""locked_user"" into username
2. Click ""Login""",Error message displays "locked out"
`;
    const req = await registry.parse("exports/auth-cases.csv", csv);
    expect(req.title).toBe("E-Commerce Auth");
    expect(req.scenarios).toHaveLength(2);
    expect(req.scenarios[0]).toContain('Given user navigates to "http://127.0.0.1:4173/login"');
    expect(req.scenarios[0]).toContain('When Enter "standard_user" into username');
    expect(req.scenarios[0]).toContain('Then Redirected to "/inventory"');

    expect(new CsvRequirementParser().supports("cases.csv")).toBe(true);
  });
});
