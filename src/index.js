#!/usr/bin/env node

import { readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const version = "0.1.0";

export const help = `typoscope

Local-first package.json risk scanner for suspicious npm dependency names and scripts.

Usage:
  typoscope --help
  typoscope --version
  typoscope audit [package.json] [--json]
  typoscope audit-lockfile <package-lock.json|pnpm-lock.yaml> [--json]

The first audit pass runs without network access and flags common unscoped typosquatting lookalikes plus risky lifecycle scripts.
Scoped names remain within their own namespace and are not compared with unscoped packages.`;

const popularPackages = [
  "axios",
  "chalk",
  "commander",
  "eslint",
  "express",
  "lodash",
  "next",
  "react",
  "typescript",
  "vite",
];

const dependencySections = [
  "dependencies",
  "devDependencies",
  "optionalDependencies",
  "peerDependencies",
];

const riskyScriptNames = ["preinstall", "install", "postinstall", "prepare"];
const riskyScriptPatterns = [
  { pattern: /chmod\s+777/i, reason: "loosens file permissions" },
  { pattern: /rm\s+-rf\s+(?:\/|\$HOME|~)/i, reason: "removes broad filesystem paths" },
];

function shellCommandNames(command) {
  const segments = [];
  let words = [];
  let word = "";
  let quote = null;
  let malformed = false;

  const finishWord = () => {
    if (word) words.push(word);
    word = "";
  };
  const finishSegment = () => {
    finishWord();
    if (words.length) segments.push(words);
    words = [];
  };

  for (let index = 0; index < command.length; index += 1) {
    const character = command[index];
    if (quote) {
      if (character === quote) quote = null;
      else if (character === "\\" && index + 1 < command.length && /["\\$`]/.test(command[index + 1])) word += command[++index];
      else word += character;
      continue;
    }
    if (character === "\\") {
      if (index + 1 < command.length) word += command[++index];
      else malformed = true;
    } else if (character === "'" || character === '"') {
      quote = character;
    } else if (character === "#" && word === "") {
      finishSegment();
      while (index + 1 < command.length && command[index + 1] !== "\n") index += 1;
    } else if (/\s/.test(character)) {
      finishWord();
    } else if (character === ";" || character === "|" || character === "&" || character === "\n") {
      finishSegment();
      if ((character === "|" || character === "&") && command[index + 1] === character) index += 1;
    } else {
      word += character;
    }
  }
  if (quote) malformed = true;
  finishSegment();

  const names = new Set();
  for (const segment of segments) {
    let index = 0;
    while (index < segment.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(segment[index])) index += 1;
    while (index < segment.length) {
      const name = path.posix.basename(segment[index]);
      names.add(name.toLowerCase());
      if (name !== "sudo" && name !== "command" && name !== "env") break;
      index += 1;
      while (index < segment.length && (segment[index].startsWith("-") || /^[A-Za-z_][A-Za-z0-9_]*=/.test(segment[index]))) index += 1;
    }
  }
  return { names, malformed };
}

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function validateManifest(manifest) {
  if (!isPlainObject(manifest)) {
    throw new Error("Invalid package.json: root must be a JSON object.");
  }

  for (const section of dependencySections) {
    const dependencies = manifest[section];
    if (dependencies === undefined) continue;
    if (!isPlainObject(dependencies)) {
      throw new Error(`Invalid package.json: ${section} must be a JSON object.`);
    }
    for (const [name, range] of Object.entries(dependencies)) {
      if (typeof range !== "string") {
        throw new Error(`Invalid package.json: ${section}.${name} must be a string.`);
      }
    }
  }

  if (manifest.scripts !== undefined && !isPlainObject(manifest.scripts)) {
    throw new Error("Invalid package.json: scripts must be a JSON object.");
  }
  for (const scriptName of riskyScriptNames) {
    const command = manifest.scripts?.[scriptName];
    if (command !== undefined && typeof command !== "string") {
      throw new Error(`Invalid package.json: scripts.${scriptName} must be a string.`);
    }
  }
}

function distance(left, right) {
  let previousPrevious;
  let previous = Array.from({ length: right.length + 1 }, (_, index) => index);

  for (let i = 0; i < left.length; i += 1) {
    const current = [i + 1];

    for (let j = 0; j < right.length; j += 1) {
      const substitutionCost = left[i] === right[j] ? 0 : 1;
      let editDistance = Math.min(
        previous[j + 1] + 1,
        current[j] + 1,
        previous[j] + substitutionCost,
      );

      if (
        previousPrevious
        && i > 0
        && j > 0
        && left[i] === right[j - 1]
        && left[i - 1] === right[j]
      ) {
        editDistance = Math.min(editDistance, previousPrevious[j - 1] + 1);
      }

      current.push(editDistance);
    }

    previousPrevious = previous;
    previous = current;
  }

  return previous[right.length];
}

export function auditManifest(manifest, filePath = "package.json") {
  validateManifest(manifest);
  const findings = [];

  for (const section of dependencySections) {
    const dependencies = manifest[section] ?? {};
    for (const name of Object.keys(dependencies)) {
      if (name.startsWith("@")) {
        continue;
      }

      const match = popularPackages.find((popular) => popular !== name && distance(name, popular) <= 1);

      if (match) {
        findings.push({
          level: "critical",
          code: "dependency-lookalike",
          package: name,
          section,
          message: `${name} looks similar to ${match}.`,
        });
      }
    }
  }

  const scripts = manifest.scripts ?? {};
  for (const scriptName of riskyScriptNames) {
    const command = scripts[scriptName];
    if (!command) {
      continue;
    }

    findings.push({
      level: "high",
      code: "risky-lifecycle-script",
      script: scriptName,
      message: `${scriptName} runs during installation or packaging.`,
    });

    const { names: commandNames, malformed } = shellCommandNames(command);
    if (malformed) {
      findings.push({
        level: "critical",
        code: "suspicious-script-command",
        script: scriptName,
        message: `${scriptName} contains malformed shell quoting or escaping; review the command manually.`,
      });
    }
    if (commandNames.has("curl") || commandNames.has("wget")) {
      findings.push({
        level: "critical",
        code: "suspicious-script-command",
        script: scriptName,
        message: `${scriptName} downloads remote content.`,
      });
    }
    if (commandNames.has("sudo")) {
      findings.push({
        level: "critical",
        code: "suspicious-script-command",
        script: scriptName,
        message: `${scriptName} requests elevated privileges.`,
      });
    }

    for (const { pattern, reason } of riskyScriptPatterns) {
      if (pattern.test(command)) {
        findings.push({
          level: "critical",
          code: "suspicious-script-command",
          script: scriptName,
          message: `${scriptName} ${reason}.`,
        });
      }
    }
  }

  return {
    ok: findings.length === 0,
    file: path.resolve(filePath),
    findings,
  };
}

export function auditLockfile(lockfile, filePath = "package-lock.json") {
  if (!isPlainObject(lockfile)) throw new Error("Invalid lockfile: root must be a JSON object.");
  const findings = [];
  const packages = lockfile.packages;
  if (packages !== undefined && !isPlainObject(packages)) throw new Error("Invalid lockfile: packages must be a JSON object.");
  for (const [location, metadata] of Object.entries(packages ?? {})) {
    if (!location || location === "" || !location.startsWith("node_modules/")) continue;
    if (!isPlainObject(metadata)) {
      throw new Error(`Invalid lockfile: package metadata for ${location} must be a JSON object.`);
    }
    const name = location.slice("node_modules/".length);
    if (name.includes("/node_modules/")) continue;
    if (name.startsWith("@")) continue;
    const match = popularPackages.find((popular) => popular !== name && distance(name, popular) <= 1);
    if (match) findings.push({ level: "critical", code: "dependency-lookalike", package: name, section: "lockfile", message: `${name} looks similar to ${match}.` });
    if (metadata.deprecated) findings.push({ level: "high", code: "deprecated-package", package: name, section: "lockfile", message: `${name} is marked deprecated in the lockfile.` });
  }
  return { ok: findings.length === 0, file: path.resolve(filePath), findings };
}

function readManifest(filePath) {
  try {
    return JSON.parse(readFileSync(filePath, "utf8"));
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`Could not read ${filePath}: ${detail}`);
  }
}

function formatReport(result) {
  if (result.ok) {
    return `typoscope found no package.json risk findings in ${result.file}.`;
  }

  return [
    `typoscope found ${result.findings.length} package.json risk finding${result.findings.length === 1 ? "" : "s"} in ${result.file}:`,
    ...result.findings.map((finding) => `- ${finding.level} ${finding.code}: ${finding.message}`),
  ].join("\n");
}

export function run(argv = process.argv.slice(2), log = console.log, errorLog = console.error) {
  const [arg, ...args] = argv;

  if (argv.length === 0 || (arg === "--help" && args.length === 0)) {
    log(help);
    return 0;
  }

  if ((arg === "--version" || arg === "-v") && args.length === 0) {
    log(version);
    return 0;
  }

  if (arg === "audit-lockfile") {
    const operands = args.filter((value) => value !== "--json");
    if (operands.length !== 1 || operands[0].startsWith("-")) {
      errorLog("typoscope: audit-lockfile requires exactly one lockfile path");
      return 2;
    }
    const filePath = operands[0];
    let result;
    try {
      if (filePath.endsWith(".yaml") || filePath.endsWith(".yml")) throw new Error("pnpm YAML lockfiles are not yet supported; use package-lock.json.");
      result = auditLockfile(readManifest(filePath), filePath);
    } catch (error) {
      errorLog(`typoscope: ${error instanceof Error ? error.message : String(error)}`);
      return 2;
    }
    log(args.includes("--json") ? JSON.stringify(result, null, 2) : formatReport(result));
    return result.ok ? 0 : 1;
  }

  if (arg === "audit") {
    const operands = args.filter((value) => value !== "--json");
    const unknownOption = operands.find((value) => value.startsWith("-"));

    if (unknownOption) {
      errorLog(`typoscope: Unknown option: ${unknownOption}`);
      return 2;
    }

    if (operands.length > 1) {
      errorLog("typoscope: audit accepts at most one package.json path");
      return 2;
    }

    const filePath = operands[0] ?? "package.json";
    let result;

    try {
      result = auditManifest(readManifest(filePath), filePath);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      errorLog(`typoscope: ${message}`);
      return 2;
    }

    if (args.includes("--json")) {
      log(JSON.stringify(result, null, 2));
    } else {
      log(formatReport(result));
    }

    return result.ok ? 0 : 1;
  }

  errorLog(`typoscope: Unknown command or option: ${arg}`);
  return 2;
}

function isDirectExecution(entrypoint = process.argv[1]) {
  if (!entrypoint) {
    return false;
  }

  try {
    return realpathSync(entrypoint) === fileURLToPath(import.meta.url);
  } catch {
    return false;
  }
}

if (isDirectExecution()) {
  process.exitCode = run(process.argv.slice(2));
}
