import type { IDocumentParser } from "../../core/contracts/index.js";
import type { NormalizedDocument, Requirement } from "../../core/schemas/index.js";
import { ParseError } from "../../core/errors/index.js";
import { MarkdownRequirementParser } from "../markdown/index.js";
import { GherkinFeatureParser } from "../gherkin/index.js";
import { CsvRequirementParser } from "../csv/index.js";

export class DocumentParserRegistry {
  private parsers: IDocumentParser[] = [];

  constructor(extraParsers: IDocumentParser[] = []) {
    this.register(new MarkdownRequirementParser());
    this.register(new GherkinFeatureParser());
    this.register(new CsvRequirementParser());
    for (const p of extraParsers) {
      this.register(p);
    }
  }

  register(parser: IDocumentParser): void {
    this.parsers.push(parser);
  }

  getParser(filePath: string): IDocumentParser {
    const parser = this.parsers.find((p) => p.supports(filePath));
    if (!parser) {
      throw new ParseError(
        `No parser registered for "${filePath}". Supported formats: .md, .markdown, .feature, .csv`
      );
    }
    return parser;
  }

  async normalize(filePath: string, content: string): Promise<NormalizedDocument> {
    return this.getParser(filePath).normalize(filePath, content);
  }

  async parse(filePath: string, content: string): Promise<Requirement> {
    return this.getParser(filePath).parse(filePath, content);
  }
}
