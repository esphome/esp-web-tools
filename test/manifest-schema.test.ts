import { readFileSync } from "node:fs";
import path from "node:path";
import Ajv, { type ValidateFunction } from "ajv";
import { beforeAll, describe, expect, it } from "vitest";

const root = path.resolve(__dirname, "..");
const read = (file: string): string =>
  readFileSync(path.join(root, file), "utf8");

type Json = Record<string, any>;

const schema: Json = JSON.parse(read("manifest.schema.json"));

const newAjv = (): Ajv => new Ajv({ strict: true, allowUnionTypes: true });

const validManifest = (): Json => ({
  name: "Firmware",
  version: "1.0.0",
  builds: [
    {
      chipFamily: "ESP32",
      parts: [{ path: "firmware.bin", offset: 0 }],
    },
  ],
});

/** Body of `export interface <name> { ... }` from src/const.ts. */
const interfaceBody = (source: string, name: string): string => {
  const match = new RegExp(
    `export interface ${name} \\{\\n([\\s\\S]*?)\\n\\}`,
  ).exec(source);
  if (!match) {
    throw new Error(`interface ${name} not found in src/const.ts`);
  }
  return match[1];
};

/** Top-level members of an interface body, with their optionality. */
const interfaceMembers = (
  body: string,
): { name: string; optional: boolean }[] =>
  [...body.matchAll(/^ {2}(\w+)(\?)?:/gm)].map((m) => ({
    name: m[1],
    optional: m[2] === "?",
  }));

/** String literals of the union assigned to a member, e.g. `chipFamily`. */
const unionLiterals = (body: string, member: string): string[] => {
  const match = new RegExp(`^ {2}${member}\\??:([^;]*);`, "m").exec(body);
  if (!match) {
    throw new Error(`member ${member} not found`);
  }
  return [...match[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
};

const sorted = (values: string[]): string[] => [...values].sort();

describe("manifest schema", () => {
  let validate: ValidateFunction;

  beforeAll(() => {
    validate = newAjv().compile(schema);
  });

  const expectValid = (manifest: unknown): void => {
    expect(validate(manifest), JSON.stringify(validate.errors)).toBe(true);
  };
  const expectInvalid = (manifest: unknown): void => {
    expect(validate(manifest)).toBe(false);
  };

  it("compiles under Ajv strict mode", () => {
    const ajv = newAjv();
    expect(() => ajv.compile(schema)).not.toThrow();
    expect(schema.$id).toBe(
      "https://esphome.github.io/esp-web-tools/manifest.schema.json",
    );
  });

  it("validates every manifest in the README", () => {
    const blocks = [...read("README.md").matchAll(/```json\n([\s\S]*?)```/g)]
      .map((m) => JSON.parse(m[1]) as Json)
      .filter((json) => "builds" in json);
    expect(blocks.length).toBeGreaterThanOrEqual(2);
    for (const block of blocks) {
      expectValid(block);
    }
  });

  it("validates a manifest using every field", () => {
    expectValid({
      $schema: schema.$id,
      name: "Firmware",
      version: "1.0.0",
      home_assistant_domain: "esphome",
      funding_url: "https://example.com/fund",
      summary: "Notes",
      release_url: "https://example.com/release",
      new_install_prompt_erase: true,
      new_install_skip_erase: false,
      new_install_improv_wait_time: 0,
      builds: [
        {
          chipFamily: "ESP32-S3",
          serialType: "cdc",
          parts: [{ path: "firmware.bin", offset: 4096 }],
          ota: {
            path: "ota.bin",
            md5: "0123456789abcdefABCDEF0123456789",
            summary: "Notes",
            release_url: "https://example.com/release",
          },
        },
      ],
    });
  });

  it("allows unknown keys, including version inside a build", () => {
    const manifest = validManifest();
    manifest.custom = { anything: true };
    manifest.builds[0].version = "2.0.0";
    manifest.builds[0].parts[0].note = "extra";
    manifest.builds[0].ota = {
      path: "ota.bin",
      md5: "0123456789abcdef0123456789abcdef",
      extra: 1,
    };
    expectValid(manifest);
  });

  describe("rejects", () => {
    const cases: [string, (m: Json) => void][] = [
      ["missing name", (m) => delete m.name],
      ["missing version", (m) => delete m.version],
      ["missing builds", (m) => delete m.builds],
      ["empty builds", (m) => (m.builds = [])],
      ["non-string version", (m) => (m.version = 1)],
      ["non-string $schema", (m) => (m.$schema = 1)],
      ["unknown chipFamily", (m) => (m.builds[0].chipFamily = "ESP99")],
      ["missing chipFamily", (m) => delete m.builds[0].chipFamily],
      ["bad serialType", (m) => (m.builds[0].serialType = "usb")],
      ["missing parts", (m) => delete m.builds[0].parts],
      ["part missing path", (m) => delete m.builds[0].parts[0].path],
      ["part missing offset", (m) => delete m.builds[0].parts[0].offset],
      ["negative offset", (m) => (m.builds[0].parts[0].offset = -1)],
      ["non-integer offset", (m) => (m.builds[0].parts[0].offset = 1.5)],
      ["ota missing md5", (m) => (m.builds[0].ota = { path: "ota.bin" })],
      ["ota missing path", (m) => (m.builds[0].ota = { md5: "a".repeat(32) })],
      [
        "malformed md5",
        (m) => (m.builds[0].ota = { path: "ota.bin", md5: "xyz" }),
      ],
      [
        "non-boolean new_install_prompt_erase",
        (m) => (m.new_install_prompt_erase = "yes"),
      ],
      [
        "non-boolean new_install_skip_erase",
        (m) => (m.new_install_skip_erase = 1),
      ],
      [
        "non-number improv wait time",
        (m) => (m.new_install_improv_wait_time = "10"),
      ],
      [
        "negative improv wait time",
        (m) => (m.new_install_improv_wait_time = -1),
      ],
    ];

    for (const [name, mutate] of cases) {
      it(name, () => {
        const manifest = validManifest();
        mutate(manifest);
        expectInvalid(manifest);
      });
    }

    it("a non-object manifest", () => {
      expectInvalid([]);
    });
  });

  describe("matches src/const.ts", () => {
    const source = read("src/const.ts");

    const compare = (
      interfaceName: string,
      schemaNode: Json,
      extraProperties: string[] = [],
    ): void => {
      const members = interfaceMembers(interfaceBody(source, interfaceName));
      expect(members.length).toBeGreaterThan(0);
      expect(sorted(Object.keys(schemaNode.properties))).toEqual(
        sorted([...members.map((m) => m.name), ...extraProperties]),
      );
      expect(sorted(schemaNode.required)).toEqual(
        sorted(members.filter((m) => !m.optional).map((m) => m.name)),
      );
    };

    it("Manifest", () => compare("Manifest", schema, ["$schema"]));

    it("Build", () => compare("Build", schema.definitions.build));

    it("OtaInfo", () => compare("OtaInfo", schema.definitions.ota));

    it("chipFamily and serialType unions", () => {
      const body = interfaceBody(source, "Build");
      const build = schema.definitions.build.properties;
      expect(sorted(build.chipFamily.enum)).toEqual(
        sorted(unionLiterals(body, "chipFamily")),
      );
      expect(sorted(build.serialType.enum)).toEqual(
        sorted(unionLiterals(body, "serialType")),
      );
    });

    it("helpers fail when a member is missing", () => {
      expect(() => interfaceBody(source, "Nope")).toThrow(/not found/);
      expect(() => unionLiterals("  a: string;", "chipFamily")).toThrow(
        /not found/,
      );
    });
  });
});
