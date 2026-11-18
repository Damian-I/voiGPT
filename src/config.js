import fs from "node:fs";
import path from "node:path";

const DIR = process.env.DATA_DIR || "./data";
const FILE = path.join(DIR, "config.json");
let cfg = { modules: {} };

export function loadConfig() {
  fs.mkdirSync(DIR, { recursive: true });
  try {
    cfg = JSON.parse(fs.readFileSync(FILE, "utf8"));
  } catch {
    /* first run */
  }
  cfg.modules ||= {};
}

export function getModuleConfig(mod) {
  const defaults = { enabled: false };
  for (const f of mod.schema)
    if (f.type !== "heading") defaults[f.key] = f.default ?? "";
  return { ...defaults, ...(cfg.modules[mod.id] || {}) };
}

export function setModuleConfig(id, value) {
  cfg.modules[id] = value;
  fs.writeFileSync(FILE, JSON.stringify(cfg, null, 2));
}

// Secrets come from environment variables, or from <DATA_DIR>/secrets.json
export function getSecret(name) {
  if (process.env[name]) return process.env[name];
  try {
    return JSON.parse(fs.readFileSync(path.join(DIR, "secrets.json"), "utf8"))[
      name
    ];
  } catch {
    return undefined;
  }
}
