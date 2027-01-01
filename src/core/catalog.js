// Names for tools (sources) and model vendors (providers). Pure module: also loaded by the renderer.
// `unrecorded` lists token types a tool never writes down. They are unavailable, not zero.

export const SOURCES = Object.freeze({
  claude: { name: 'Claude Code', primary: true, projects: true },
  codex: { name: 'Codex', primary: true },
  gemini: { name: 'Gemini CLI', primary: true, unrecorded: ['cacheWrite'] },
  opencode: { name: 'OpenCode', primary: true },
  amp: { name: 'Amp' }, droid: { name: 'Droid' }, codebuff: { name: 'Codebuff' }, cline: { name: 'Cline' },
  hermes: { name: 'Hermes Agent' }, pi: { name: 'pi-agent' }, goose: { name: 'Goose' }, openclaw: { name: 'OpenClaw' },
  kilo: { name: 'Kilo' }, kimi: { name: 'Kimi' }, qwen: { name: 'Qwen' }, copilot: { name: 'GitHub Copilot CLI' },
  antigravity: { name: 'Antigravity' }, grok: { name: 'Grok Build CLI' }, zcode: { name: 'ZCode' }, dsh: { name: 'DeepSeek Harness' },
});

export const sourceName = (id) => (Object.hasOwn(SOURCES, id) ? SOURCES[id].name : id);

const VENDORS = [
  ['Anthropic', /claude/], ['OpenAI', /(^|\/)(gpt|chatgpt|codex|o[134](-|$))/], ['Google', /gemini|gemma/],
  ['xAI', /grok/], ['DeepSeek', /deepseek/], ['Alibaba', /qwen|qwq/], ['Moonshot AI', /kimi|moonshot/],
  ['Zhipu AI', /(^|\/)glm/], ['Mistral AI', /mistral|codestral|devstral|magistral/], ['Meta', /llama/], ['MiniMax', /minimax/],
];

// Public services and model makers. Only these may stay in front of a model name, as in "openrouter/openai/gpt-5".
const NAMESPACES = new Set(`openrouter openai anthropic google gemini vertex vertex_ai google-vertex vertex-anthropic google-ai-studio bedrock aws-bedrock bedrock_mantle
  amazon azure azure_ai azure-anthropic github_copilot github-copilot copilot chatgpt opencode opencode-go opencode_go kilo kilo-auto cline-pass kimi kimi-code moonshot moonshotai
  qwen alibaba dashscope bailian qwencloud deepseek deepseek-ai xai x-ai grok zai z-ai zai-org zhipu zhipuai thudm bigmodel mistral mistralai codestral meta meta-llama meta_llama meta-models
  nvidia nvidia_nim microsoft cohere cohereforai coherelabs ai21 perplexity perplexityai minimax minimaxai xiaomi xiaomimimo tencent baidu bytedance bytedance-seed volcengine stepfun stepfun-ai
  inclusionai liquid liquidai ibm ibm-granite watsonx allenai nousresearch huggingface huggingfaceh4 huggingfacetb databricks snowflake oci groq cerebras sambanova together together_ai together-ai
  togethercomputer fireworks fireworks_ai deepinfra novita nebius hyperbolic baseten replicate siliconflow cloudflare workers-ai @cf vercel vercel_ai_gateway ai-gateway v0 aihubmix
  ollama lmstudio lm_studio llamacpp llama.cpp llama_cpp vllm hosted_vllm litellm unsloth mlx-community lmstudio-community
  fal_ai fal-ai deepgram runwayml elevenlabs assemblyai soniox runware recraft bria black_forest_labs black-forest-labs empiriolabs scaledown typesafe typesafe-ai aiml gigachat publicai
  sakana sarvam nanogpt kyma gmi aion-labs parallel_ai reka reka-ai rekaai upstage cognition heygen meituan meituan-longcat prime-intellect primeintellect inference-net inference.net nousresearch
  thinkingmachines inception lambda_ai nscale anyscale friendliai scaleway ovhcloud wandb sagemaker heroku chutes flexai llamagate aleph-alpha abacusai mixedbread lightonai swiss-ai
  vertex-openai aws-mantle kwaipilot deepcogito essentialai cursor windsurf kimi-for-coding gradient_ai perplexity_orchestrator qwen_ai_platform aws_polly arcee-ai poolside`.split(/\s+/));
const REGION = /^(?:us|eu|apac|global|us-gov|(?:us|eu|ap|ca|sa|me|af|il|mx)-(?:gov-)?(?:north|south|east|west|central)+-\d)$/i; // real directions only, or "us-avery-1" passes
const SLASH = /[\\/\u00a5\u2044\u2215\u2216\u20a9\u2571\u2572\u27cb\u27cd\u29f5\u29f8\u29f9]/;
const SCHEME = new RegExp(`[a-z][a-z\\d+.-]+:(?=${SLASH.source})`, 'gi'); // also with too few slashes; one letter is a drive
const PERSON_FOLDER = /^(?:users?|homes?|profiles?|accounts?|documents and settings|org(?:anization)?s?|tenants?|teams?|projects?|workspaces?|tunedmodels)$/i;
export const UNKNOWN_MODEL = 'Unknown model';
const MAX_LENGTH = 300; // Longer text is not a model name, and slow to check.
// What may follow a colon, as in "llama3:8b" or "qwen3-coder:free". Anything else there can be private.
const TAG = /^(?:(?!\d{5,}$)v?\d[\w.-]*|20\d{6}|(?:e|i?q|ud-i?q)\d[\w.-]*|(?:latest|web|tee|official|priority|free|cloud|instruct|chat|text|code|base|mini|small|medium|large|tiny|preview|beta|thinking|extended|online|nitro|floor|exacto|fast|turbo|high|low|max|vision|distill|exp|it|fp\d+)(?![a-z])[\w.-]*)(?:\[\w+\])?$/i;
// Public model families, as whole words. Those in HEADS are names or everyday words too, so they always need a version or variant.
const WORDS = `gpt chatgpt codex codestral devstral magistral ministral pixtral mixtral voxtral mistral gemini gemma codegemma medgemma embeddinggemma grok deepseek qwen qwq qvq codeqwen kimi
  moonshot glm chatglm llama codellama tinyllama llava minimax babbage davinci jamba nemotron ernie hunyuan olmo mimo palmyra starcoder internlm internvl baichuan mythomax wizardlm falcon dbrx smollm lfm
  seedance wan flux inkling voyage bge gliner paddleocr veo imagen dall-e morph`.split(/\s+/).join('|');
const HEADS = 'claude|command|nova|titan|phi|sonar|granite|hermes|yi|step|seed|whisper|solar|mercury|reka|muse|stable|dolphin';
const ALWAYS = `o[134](?![a-z\\d])|(?:${HEADS})[-_ .]?(?:v?\\d|(?:opus|sonnet|haiku|fable|mythos|instant|r|a|light|text|embed|image|nightly|lite|micro|pro|premier|canvas|reel|sonic`
  + `|reasoning|deep|large|medium|small|tiny|mini|turbo|flash|oss|coder|code|spark|core|diffusion|guard|vision)(?![a-z]))`;
const FAMILY = new RegExp(`(?:^|[^a-z])(?:(?:${WORDS})(?![a-z])|${ALWAYS})`, 'i');
const VARIANTS = 'latest|image|chat|preview|beta|exp|thinking|instruct|oss|vl|it|coder|code|codex|max|plus|auto|pro|flash|lite|nano|mini|tiny|small|medium|large|turbo|fast|vision|embed|embedding|reasoner|guard';
// Behind something private, a family word alone can be a person ("Gemma Smith") or a server. There, every family needs a version (not a year) or variant.
const VERSIONED = new RegExp(`(?:^|[^a-z])(?:(?:${WORDS})[-_ .]?(?:(?!(?:19|20)\\d\\d(?!\\d))[a-z]{0,2}\\d|(?:${VARIANTS})(?![a-z]))|${ALWAYS})`, 'i');

// Makers in front with a dot, as in "us.anthropic.claude-sonnet-4", and what may follow them besides a family.
const REGIONS = 'us-gov|us|eu|apac|global|au|ca|in|jp';
const MAKERS = 'amazon|anthropic|ai21|cohere|deepseek|google|meta|minimax|mistral|moonshot|moonshotai|nvidia|openai|qwen|stability|system\\.ai|twelvelabs|writer|xai|zai';
const DOTTED = new RegExp(`^(?:(?:${REGIONS})\\.)?(?:${MAKERS})\\.(?=(?:${WORDS}|${HEADS})(?![a-z])|(?:embed|rerank|marengo|pegasus|ergo|j2|sd3|[rv]\\d)(?![a-z]))`, 'i');
// The only other things a dot may stand before: a version number, a quantization, or a file type. Any other dot belongs to a server name.
const AFTER_DOT = /^(?:v?\d+(?:[a-z]{0,2}|bit)(?![a-z\d]).*|(?:i1-|ud-)?i?q\d\w*|b?f(?:p)?\d+|int\d|gguf|ggml|safetensors|bin|onnx|pth|llamafile)$/i;
const AT_VERSION = /^[^@]+@(?:\d{3,8}|\d{4}-\d{2}-\d{2}|latest|default|us|eu|apac|global|minimal|low|medium|high|xhigh|max)$/i;
const MONTH_TAG = /^(?:(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])|2[3-9](?:0[1-9]|1[0-2]))$/; // "0528" or "2407"

// Words that are public in any model name. Behind something private, nothing else is shown.
const NUMBER = '[a-z]{0,2}(?:20\\d{6}|2\\d{5}|\\d{1,4}(?:[.x]\\d{1,4})*)(?:[a-z]{0,2}|bit)';
const PUBLIC_WORD = `(?:(?:${WORDS}|${HEADS}|${VARIANTS}|${REGIONS}|${MAKERS}|opus|sonnet|haiku|fable|mythos|instant|light|text|nightly|micro|premier|canvas|reel|sonic|reasoning|non|deep|research|spark|core|diffusion|safeguard`
  + '|nous|r|a|v|k|m|s|l|xs|xl|xxs|ud|int|gguf|ggml|gptq|awq|mlx|bnb|dwq|safetensors|bin|onnx|pth|llamafile|imatrix|distill|distilled|base|hf|rl|sft|dpo|moe|omni|audio|video|speech|realtime|live|search|tts|transcribe|generate|generator'
  + `|rerank|ocr|math|multilingual|english|high|low|minimal|xhigh|default|free|cloud|next|air|ultra|super|maverick|scout|schnell|dev|kontext|sol|luna|terra|astra|argon|neon|hydrogen|helium|carbon|nemo|nvfp|mxfp|tee|lora|edit|uncensored|abliterated|official|priority|cost|web|online|extended|nitro|floor|exacto|lightning|highspeed|versatile|dynamic|mixed|multi|agent|throughput|medical|terminus|databricks)(?:${NUMBER})?|${NUMBER})(?![a-z\\d])`;
// `(?=(...))\1` takes each word in one way only, which keeps long odd names fast.
const PUBLIC_TEXT = `(?<![a-z\\d])(?=(${PUBLIC_WORD}))\\1(?:[-_ .@](?=(${PUBLIC_WORD}))\\2)*(?:\\[1m\\])?`;
const PUBLIC_PARTS = new RegExp(PUBLIC_TEXT, 'gi'), ALL_PUBLIC = new RegExp(`^${PUBLIC_TEXT}$`, 'i');

// Bare numbers in a row: a version, a date, or both. Anything else can be an address, an account, or a phone number.
const NUMBERS = /\d+(?:[-_ .@]\d+)*(?![a-z\d]|(?<=(?<!\d)\d\d?)\.\d+[a-z])/gi; // "1.2b" is a size
const VERSION_AND_DATE = /^(?:(?:\d\.\d\.\d|\d{1,2}(?:[-_ .]\d{1,2})?)(?:[-_ @]|$))?(?:20\d\d-?[01]\d-?[0-3]\d|20\d\d-[01]\d|[01]\d-20\d\d|2[3-9][01]\d(?:[0-3]\d)?|(?:0[1-9]|1[0-2])[0-3]\d|00\d)?$/;
/** The name up to the first numbers that are neither. Nothing after them is kept, so the result is always one piece of the name. */
function knownNumbers(text) {
  for (const { 0: run, index } of text.matchAll(NUMBERS)) {
    if (!VERSION_AND_DATE.test(run)) return (text.slice(0, index) + (/^\d{1,2}(?!\d)/.exec(run)?.[0] ?? '')).replace(/[-_ .@]+$/, '');
  }
  return text;
}

/** Whether a part between slashes and colons can only be a server or a login. */
const isHost = (part) => /^localhost$|^xn--|^0x[\da-f]+$|(?:^|\D)\d+(?:\.\d+){3}/i.test(part) || part.replace(DOTTED, '').split('.').slice(1).some((label) => !AFTER_DOT.test(label));
/** Whether the text after a colon starts with a port. A date or one digit is a tag only behind a name that is public as a whole. */
function isPort(part, before) {
  const number = /^\s*(\d+)/.exec(part)?.[1];
  if (!number || Number(number) > 65_535 || (number.length < 4 && /^\s*\d+(?:\.\d+)?(?:[bkmtex]|bit)/i.test(part))) return false; // "8b", "1.8b", and "300k" are sizes
  if (number === '0' && /-v\d$/i.test(before) && DOTTED.test(before)) return false; // Amazon's revision, as in "twelvelabs.pegasus-1-2-v1:0". No server has port 0.
  return !((number.length === 1 || MONTH_TAG.test(number)) && ALL_PUBLIC.test(before));
}

/**
 * The last part of a path, or a safe label. `cut`: something that is not known to be public stood in front of it.
 * `loose`: an address can have been written around it, so a private word in it is not a harmless part of a model name.
 */
function modelId(raw, parent = '', cut = false, loose = false) {
  const text = raw.trim().replace(/^["'`(<]+|["'`>]+$/g, '');
  let id = text.replace(/^(?:[a-z]:|file:)+(?=.)/i, '');
  cut ||= id !== text;
  const services = []; // in front with a colon, as in "openai:gpt-5"
  for (let m; (m = /^([^:]+):(?=[^:])/.exec(id)) && NAMESPACES.has(m[1].toLowerCase()) && !TAG.test(id.slice(m[0].length)); id = id.slice(m[0].length)) services.push(m[0]);
  const service = services.join(''), cached = id.replace(/^models--(?:.+--)?/i, ''); // a Hugging Face cache folder
  cut ||= cached !== id;
  id = cached;
  const tuned = /^(?:ft:([^:]*)(?::.*)?|(.+?)[:.]ft[-:].*)$/i.exec(id); // The rest names an organization and a project.
  if (tuned) {
    const base = modelId(tuned[1] ?? tuned[2], '', true);
    return !FAMILY.test(base) ? 'Fine-tuned model' : `ft:${base.replace(/^ft:/i, '')}`;
  }
  if (id.includes('@') && !AT_VERSION.test(id)) return UNKNOWN_MODEL; // an e-mail address or a login
  loose ||= id.includes('@');
  // Drop everything up to a server and its port, before a later step removes what identifies them.
  const colons = id.split(':');
  const server = /^(?:https?|wss?)$/i.test(colons[0]) ? 1 : colons.findLastIndex((part, i) => isHost(part) || (i > 0 && isPort(part, colons[i - 1])));
  if (server >= 0) { id = colons.slice(server + 1).join(':'); cut = true; }
  if (id.includes(':')) {
    const [base, ...tags] = id.split(':');
    if (FAMILY.test(base) && (TAG.test(tags[0]) || !VERSIONED.test(tags[0]))) { // Otherwise the model comes after the colon.
      if (!TAG.test(tags[0]) || (tags.length > 1 && !(tags.length === 2 && /^\d+$/.test(tags[0]) && /^\d+k$/i.test(tags[1])))) { id = base; loose = true; }
    } else if (tags.length > 1 || !TAG.test(tags[0])) {
      cut = true; // The colon separates a path or a resource. As with slashes, only the last part can be a model.
      const parts = [base, ...tags];
      if (parts.length > 2 && TAG.test(parts.at(-1))) parts.pop();
      id = PERSON_FOLDER.test(parts.at(-2) ?? '') || parts.length < 2 ? '' : parts.at(-1);
    }
  }
  if (PERSON_FOLDER.test(parent.trim()) || !/[a-z]/i.test(id) || !/^[\w~][\w .:@+()[\]-]*$/.test(id)
    || /^[a-z]--|:(?:users|home|profiles):/i.test(id) || /^[\da-f-]{32,}$/i.test(id) // an encoded folder or an account's resource id
    || ((service + id !== text || id[0] === '~') && !FAMILY.test(id))) return UNKNOWN_MODEL;
  const [base, ...tags] = id.split(':');
  if (cut || (loose && !(ALL_PUBLIC.test(base) && knownNumbers(base) === base))) { // Only words known to be public, and only with a version or variant.
    id = base.match(PUBLIC_PARTS)?.find((part) => VERSIONED.test(part));
    if (!id) return UNKNOWN_MODEL;
    id = knownNumbers(id);
    if (!VERSIONED.test(id)) return UNKNOWN_MODEL;
    if (tags.length && tags.every((tag) => ALL_PUBLIC.test(tag))) id = [id, ...tags].join(':');
  }
  return service + id;
}

function reduceName(name) {
  let text = name, before;
  do { before = text; text = text.replace(/%([\da-f]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16))); } while (text !== before);
  text = text.replace(/[\p{Cc}\p{Cf}]/gu, '').normalize('NFKC').trim();
  const label = /^\[(?:pi|openclaw)\] +/i.exec(text)?.[0] ?? ''; // The engine adds these.
  const full = text.slice(label.length).replace(/^["'`(<\s]+/, '');
  text = full.split(/[?#]/)[0];
  const scheme = [...text.matchAll(SCHEME)].at(-1);
  const parts = text.slice(scheme ? scheme.index + scheme[0].length : 0).replace(/(^|\/)accounts\/fireworks\/(?:models|routers)\//i, '$1').split(SLASH); // Fireworks' own public account
  const start = parts.findIndex((part) => part.trim());
  const server = Boolean(scheme) || start > 1; // "//server" needs no scheme
  if (server) parts.splice(0, start + 1);
  const length = parts.length;
  while (parts.length && /^\s*\.{0,2}\s*$/.test(parts.at(-1))) parts.pop();
  const folder = parts.length < length; // "avery-pc/" is an address or a folder
  if (!parts.length) return UNKNOWN_MODEL;
  const known = (part, i) => NAMESPACES.has(part.replace(/^(?:~|hf:)/i, '').toLowerCase()) || (i > 0 && REGION.test(part));
  const stop = server ? 0 : parts.slice(0, -1).findIndex((part, i) => !known(part, i));
  const id = modelId(parts.at(-1), parts.at(-2), folder || stop >= 0, text !== full);
  return id === UNKNOWN_MODEL ? id : label + [...parts.slice(0, stop < 0 ? -1 : stop), id].join('/');
}

/**
 * Model name that is safe to show and export. Names can be file paths, server addresses, or cloud resources that
 * identify a person. A server is never shown. Only well-known services stay in front, and behind anything else only the
 * public words of a known model name are kept. Repeating it changes nothing.
 */
export function publicModel(name) {
  if (typeof name !== 'string' || !name.trim()) return null;
  if (name.length > MAX_LENGTH) return UNKNOWN_MODEL;
  let shown = reduceName(name);
  for (let i = 0; i < 9; i++) { const again = reduceName(shown); if (again === shown) return shown; shown = again; }
  return UNKNOWN_MODEL;
}

/** Vendor inferred from the model name, or "Unknown". Never guesses beyond a name match. */
export function vendorOf(model) {
  if (!model) return 'Unknown';
  const m = model.toLowerCase();
  return VENDORS.find(([, re]) => re.test(m))?.[0] ?? 'Unknown';
}
