import { BRAND } from '../core/brand.js';

const c = BRAND.cli;

const MAIN = `${BRAND.name} ${BRAND.version} - local AI coding usage

Usage: ${c} [command] [options]

Reports
  summary      Totals, top models, tools, and activity (default command)
  daily        Usage per day
  weekly       Usage per week, starting Monday
  monthly      Usage per month
  all          All-time usage
  models       Usage by model
  providers    Usage by model provider, such as Anthropic or OpenAI
  tools        Usage by coding tool
  projects     Usage by project (Claude Code only)
  sources      Which tools were found on this computer

Files
  export       Save usage as JSON or CSV
  card         Create a statistics card (SVG) for a GitHub profile

Report options
  --range <name>     today, 7d, 30d, 90d, 365d, or all
                     Default: 30d; weekly, monthly, and export use all
  --since <date>     First day, as YYYY-MM-DD
  --until <date>     Last day, as YYYY-MM-DD
  --tool <id>        Only these tools: claude, codex, gemini, opencode, ...
  --model <name>     Only these models
                     --tool and --model accept commas and can be repeated
  --json             Print JSON

General
  --no-color         Turn off color (NO_COLOR and FORCE_COLOR also work)
  -h, --help         Show help; try "${c} help card"
  -v, --version      Show the version

Costs are API-equivalent estimates, not what you pay for a subscription.
All records are read on this computer and nothing is uploaded.
`;

const EXPORT = `Usage: ${c} export [options]

Prints usage as JSON or CSV, or saves it with --output.

  --format <type>       json or csv. Default: from the file name, else json
  -o, --output <file>   Save to a file instead of printing
  --force               Replace the file if it exists
  --period <name>       History in JSON: daily, weekly, monthly, or all
                        CSV always has one line per day, tool, and model
  --include-projects    Add project names (Claude Code only). Off by default
                        With CSV, the file then has Claude Code usage only
  --range, --since, --until, --tool, --model   As in reports. Default: all time

Example
  ${c} export --format csv --range 90d --output usage.csv
`;

const CARD = `Usage: ${c} card --output <file.svg> [options]

Creates an SVG statistics card on this computer. Only the totals you select
are written to it.

  --list                Show available themes, layouts, and statistics
  -o, --output <file>   Save to a file instead of printing
  --force               Replace the file if it exists
  --theme <id>          Color theme
  --layout <id>         Card layout
  --stats <ids>         Statistics to show, separated by commas
  --range <name>        today, 7d, 30d, 90d, 365d, or all
  --tool <ids>          Only these tools
  --title <text>        Card title
  --color <part=#hex>   Change one color: background, text, muted, accent,
                        or border. Can be repeated
  --hide-border         Leave out the border
  --hide-branding       Leave out the ${BRAND.name} name
  --hide-date           Leave out all dates, also on the activity chart

Example
  ${c} card --range 30d --output usage.svg
`;

export const helpText = (topic) => ({ export: EXPORT, card: CARD })[topic] ?? MAIN;
