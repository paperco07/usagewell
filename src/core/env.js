// USAGEWELL_DATA_HOME points the engine at another home folder, such as a backup or the demo data.
import { join, resolve } from 'node:path';

export const OVERRIDES = ['CLAUDE_CONFIG_DIR', 'CODEX_HOME', 'OPENCODE_DATA_DIR', 'AMP_DATA_DIR', 'DROID_SESSIONS_DIR', 'CODEBUFF_DATA_DIR',
  'CLINE_DATA_DIR', 'HERMES_HOME', 'PI_AGENT_DIR', 'GOOSE_PATH_ROOT', 'OPENCLAW_DIR', 'KILO_DATA_DIR', 'KIMI_DATA_DIR', 'QWEN_DATA_DIR',
  'COPILOT_HOME', 'COPILOT_OTEL_FILE_EXPORTER_PATH', 'GEMINI_DATA_DIR', 'ANTIGRAVITY_DATA_DIR', 'ORCA_USER_DATA_PATH', 'T3CODE_HOME',
  'GROK_HOME', 'ZCODE_HOME', 'DSH_HOME', 'XDG_DATA_HOME', 'XDG_CONFIG_HOME'];

export function engineEnv(env = process.env) {
  if (!env.USAGEWELL_DATA_HOME) return { env, customHome: false };
  const home = resolve(env.USAGEWELL_DATA_HOME);
  const out = { ...env, USERPROFILE: home, HOME: home, APPDATA: join(home, 'AppData', 'Roaming'), LOCALAPPDATA: join(home, 'AppData', 'Local') };
  for (const k of OVERRIDES) delete out[k];
  return { env: out, customHome: true };
}
