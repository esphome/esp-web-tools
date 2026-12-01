import { readFileSync } from "node:fs";
import path from "node:path";
import Ajv from "ajv";
import { describe, expect, it } from "vitest";

const root = path.resolve(__dirname, "..");
const read = (file: string): string =>
  readFileSync(path.join(root, file), "utf8");

type Json = Record<string, any>;

interface Row {
  field: string;
  required: boolean;
  description: string;
}

const schema: Json = JSON.parse(read("manifest.schema.json"));
const readme = read("README.md");
const html = read("index.html");
const page = new DOMParser().parseFromString(html, "text/html");

/** Schema nodes in the order the doc tables list them. */
const schemaNodes: Json[] = [
  schema,
  schema.definitions.build,
  schema.definitions.part,
  schema.definitions.ota,
];

/** Drop markup and collapse whitespace so README and HTML can be compared. */
const normalise = (text: string): string =>
  text
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/`/g, "")
    .replace(/\s+/g, " ")
    .trim();

const toRow = (field: string, required: string, description: string): Row => ({
  field: normalise(field),
  required: normalise(required) === "Required",
  description: normalise(description),
});

/** Rows of every markdown table in the README "Manifest fields" section. */
const readmeTables = (): Row[][] => {
  const start = readme.indexOf("### Manifest fields");
  const rest = readme.slice(readme.indexOf("\n", start));
  const end = rest.search(/^#{1,3} /m);
  const section = rest.slice(0, end === -1 ? undefined : end);
  const tables: Row[][] = [];
  let current: Row[] | undefined;
  for (const line of section.split("\n")) {
    if (!line.startsWith("|")) {
      current = undefined;
      continue;
    }
    const cells = line.split("|").slice(1, -1);
    if (!current) {
      current = [];
      tables.push(current);
      continue; // header row
    }
    if (/^[\s|:-]+$/.test(line)) {
      continue; // separator row
    }
    current.push(toRow(cells[0], cells[1], cells[2]));
  }
  return tables;
};

/** Rows of every table between the "Manifest fields" heading and the next. */
const htmlTables = (): Row[][] => {
  const tables: Row[][] = [];
  let node = page.getElementById("manifest-fields")?.nextElementSibling;
  while (node && !/^H[1-6]$/.test(node.tagName)) {
    if (node.tagName === "TABLE") {
      tables.push(
        [...node.querySelectorAll("tr")]
          .filter((tr) => tr.querySelector("td"))
          .map((tr) => {
            const [f, r, d] = [...tr.querySelectorAll("td")];
            return toRow(f.textContent!, r.textContent!, d.textContent!);
          }),
      );
    }
    node = node.nextElementSibling;
  }
  return tables;
};

const documented = (node: Json): string[] =>
  Object.keys(node.properties).filter(
    (key) => !node.properties[key].deprecated,
  );

/** Every URL in the text that points at manifest.schema.json. */
const schemaUrls = (text: string): string[] =>
  [...text.matchAll(/https?:\/\/[^\s"'<>)]*manifest\.schema\.json/g)].map(
    (m) => m[0],
  );

describe.each([
  ["README.md", readmeTables],
  ["index.html", htmlTables],
])("%s manifest field tables", (_name, getTables) => {
  const tables = getTables();

  it("has the four tables", () => {
    expect(tables).toHaveLength(4);
  });

  it.each([0, 1, 2, 3])("table %i matches the schema", (i) => {
    const node = schemaNodes[i];
    const rows = tables[i];
    expect(rows.map((r) => r.field).sort()).toEqual(documented(node).sort());
    for (const row of rows) {
      expect(row.required, row.field).toBe(node.required.includes(row.field));
    }
  });
});

describe("README and index.html agree", () => {
  const fromReadme = readmeTables();
  const fromHtml = htmlTables();

  it.each([0, 1, 2, 3])("table %i has the same rows", (i) => {
    expect(fromHtml[i]).toEqual(fromReadme[i]);
  });
});

describe("schema URL", () => {
  it.each(["README.md", "index.html"])("%s uses the schema $id", (file) => {
    const urls = schemaUrls(read(file));
    expect(urls.length).toBeGreaterThan(0);
    for (const url of urls) {
      expect(url).toBe(schema.$id);
    }
  });
});

describe("index.html manifests", () => {
  /** Number of JSON manifest examples on the page. */
  const EXPECTED_JSON_MANIFESTS = 3;

  const pres = (): string[] =>
    [...page.querySelectorAll("pre")].map((pre) => pre.textContent!);

  const parse = (text: string): Json | undefined => {
    try {
      return JSON.parse(text) as Json;
    } catch {
      return undefined;
    }
  };

  const manifests = (): Json[] =>
    pres()
      .map(parse)
      .filter((json): json is Json => !!json && "builds" in json);

  it("validates every JSON example against the schema", () => {
    const blocks = manifests();
    expect(blocks).toHaveLength(EXPECTED_JSON_MANIFESTS);
    const validate = new Ajv({ strict: true, allowUnionTypes: true }).compile(
      schema,
    );
    for (const block of blocks) {
      expect(validate(block), JSON.stringify(validate.errors)).toBe(true);
    }
  });

  it("skips the JavaScript example on purpose", () => {
    const javascript = pres().filter((text) =>
      text.includes("const manifest = {"),
    );
    expect(javascript).toHaveLength(1);
    expect(parse(javascript[0])).toBeUndefined();
  });

  it("lists every chip family", () => {
    const paragraph = page.getElementById("manifest")!.nextElementSibling!;
    expect(paragraph.textContent).toContain("Current supported chip families");
    const chips = [...paragraph.querySelectorAll("code")].map(
      (c) => c.textContent!,
    );
    expect(chips.sort()).toEqual(
      [...schema.definitions.build.properties.chipFamily.enum].sort(),
    );
  });
});
