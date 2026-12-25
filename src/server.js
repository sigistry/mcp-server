// buildServer(): create an McpServer with the catalog tools registered:
// search_plugins, get_plugin, list_categories, search_skills, get_skill,
// and the local-recipe verify_plugin.

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

import { searchPlugins, getPlugin, listCategories, searchSkills, getSkill, listScorecards, getScorecard, isLoaded } from './catalog.js';

// Shared read-only annotations: these tools never mutate anything, always
// return the same result for the same input, and operate over the bounded
// Sigistry catalog (a closed domain, not an open world).
const READ_ONLY = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

// Output shape of a single search hit (a trimmed plugin summary).
const searchHitSchema = z.object({
  id: z.string().describe('stable plugin id, e.g. "sql-safety-net"'),
  name: z.string().describe('human-readable plugin name'),
  description: z.string().optional().describe('one-line summary'),
  category: z.string().optional().describe('marketplace category'),
  installCommand: z.string().describe('Claude Code install command'),
  verification: z
    .string()
    .describe(
      'verification status: "verified" (passed the eight-check security methodology), "stale" (verified at a pinned commit the repo has since moved past), "listed" (in the registry but not audited), "failed", or "unknown". Prefer verified plugins. Methodology: https://sigistry.com/verification'
    ),
});

// Verification detail attached to get_plugin results.
const verificationSchema = z
  .object({
    status: z.string().describe('verified | listed | stale | failed'),
    hosting: z.string().optional().describe('registry (vendored) | external (author repo)'),
    date: z.string().optional().describe('date of the last audit run'),
    firstSeen: z.string().optional().describe('date the plugin entered the registry'),
    methodologyVersion: z.string().optional(),
    methodologyUrl: z.string().optional(),
    badgeUrl: z.string().optional().describe('SVG badge for this plugin'),
    repo: z.string().optional().describe('external repo (owner/name), when externally hosted'),
    commit: z.string().optional().describe('pinned commit the verification applies to'),
    checks: z
      .array(
        z.object({
          id: z.string(),
          title: z.string(),
          status: z.string().describe('pass | fail | n/a'),
          detail: z.string().optional(),
        })
      )
      .describe('per-check results of the security audit'),
  })
  .nullable()
  .optional();

// Output shape of a full plugin record (get_plugin).
const pluginSchema = {
  id: z.string(),
  name: z.string(),
  version: z.string().optional(),
  description: z.string().optional(),
  category: z.string().optional(),
  tags: z.array(z.string()).describe('keywords from the marketplace entry'),
  author: z
    .object({ name: z.string().optional(), url: z.string().optional() })
    .optional(),
  license: z.string().optional(),
  commands: z.array(z.string()).describe('relative paths to command files'),
  agents: z.array(z.string()).describe('relative paths to agent files'),
  skills: z.array(z.string()).describe('relative paths to skill manifests'),
  counts: z
    .object({
      commands: z.number().int(),
      agents: z.number().int(),
      skills: z.number().int(),
    })
    .describe('component counts'),
  homepage: z.string().optional(),
  installMarketplace: z
    .string()
    .describe('command to add the marketplace to Claude Code'),
  installCommand: z.string().describe('command to install this plugin'),
  searchableText: z.string().describe('lowercased text used for matching'),
  verification: verificationSchema.describe(
    'security-audit result for this plugin (null when never audited)'
  ),
};

// Output shape of a single skill search hit.
const skillHitSchema = z.object({
  id: z.string().describe('unique id "plugin/skill", accepted by get_skill, e.g. "kit-explain-diff/run"'),
  name: z.string().describe('skill name, e.g. "assessment-scoring"; not always unique, see id'),
  description: z.string().describe('the skill trigger: when an agent should load it'),
  plugin: z.string().describe('parent plugin id that ships this skill'),
  verification: z.string().describe('verification status of the parent plugin; prefer "verified"'),
  installCommand: z.string().describe('Claude Code command installing the parent plugin (skill loads automatically)'),
  detailUrl: z.string().describe('human-readable page for this skill'),
});

// Search tools: the first text block stays a plain JSON array. When it is empty
// a second block says why in words, so an agent does not go on to guess.
function searchResult(results, kind, filter) {
  let message;
  if (!isLoaded(kind)) {
    message = `The Sigistry catalog could not be loaded just now, so this says nothing about whether a ${kind} exists. Try again in a minute.`;
  } else if (!results.length && filter) {
    message = `No ${kind} matches with the filter "${String(filter).slice(0, 80)}". Try again without it, or see list_categories for the exact category names.`;
  } else if (!results.length) {
    message = `Nothing in the Sigistry catalog fits this request. Do not install an unrelated ${kind}; continue without one, or search again with different words if the request was vague.`;
  }
  return {
    content: [
      { type: 'text', text: JSON.stringify(results, null, 2) },
      ...(message ? [{ type: 'text', text: message }] : []),
    ],
    structuredContent: { results, ...(message ? { message } : {}) },
  };
}

export function buildServer() {
  const server = new McpServer({ name: 'sigistry', version: '1.7.0' });

  server.registerTool(
    'search_plugins',
    {
      title: 'Search Claude Code plugins',
      description:
        'Search the Sigistry marketplace of Claude Code plugins. Describe the problem in plain words, use keywords, or filter by category. Returns the best matches first, or an empty list when nothing in the catalog fits: in that case do not install an unrelated plugin. Matches come with their install command and verification status (the registry runs an eight-check security audit; prefer "verified" plugins when recommending an install).',
      inputSchema: {
        query: z
          .string()
          .optional()
          .describe('the problem in plain words or keywords, e.g. "rename a column without downtime" or "database migration"'),
        category: z
          .string()
          .optional()
          .describe('e.g. "database", "devops", "git"'),
      },
      outputSchema: {
        results: z
          .array(searchHitSchema)
          .describe('up to 15 matching plugins, best matches first; empty when nothing fits'),
        message: z.string().optional().describe('why the list is empty, when it is'),
      },
      annotations: { title: 'Search Claude Code plugins', ...READ_ONLY },
    },
    async ({ query, category }) => {
      return searchResult(await searchPlugins(query, category), 'plugin', category);
    }
  );

  server.registerTool(
    'get_plugin',
    {
      title: 'Get a Claude Code plugin',
      description:
        'Get the full details of a single Sigistry plugin by its id, including install commands, component counts, and its security-audit result (per-check pass/fail from the Verified by Sigistry methodology).',
      inputSchema: {
        id: z
          .string()
          .describe('the plugin id, e.g. "sql-safety-net"'),
      },
      outputSchema: pluginSchema,
      annotations: { title: 'Get a Claude Code plugin', ...READ_ONLY },
    },
    async ({ id }) => {
      const plugin = await getPlugin(id);
      if (!plugin) {
        const msg = {
          error: 'not_found',
          message: `No plugin found with id "${id}". Use search_plugins to discover available plugin ids.`,
        };
        return {
          content: [{ type: 'text', text: JSON.stringify(msg, null, 2) }],
          isError: true,
        };
      }
      return {
        content: [{ type: 'text', text: JSON.stringify(plugin, null, 2) }],
        structuredContent: plugin,
      };
    }
  );

  server.registerTool(
    'list_categories',
    {
      title: 'List plugin categories',
      description:
        'List the distinct plugin categories in the Sigistry marketplace with a count of plugins in each, plus the total plugin count.',
      inputSchema: {},
      outputSchema: {
        categories: z
          .array(
            z.object({
              category: z.string(),
              count: z.number().int().describe('plugins in this category'),
            })
          )
          .describe('categories sorted by descending plugin count'),
        total: z.number().int().describe('total number of plugins'),
      },
      annotations: { title: 'List plugin categories', ...READ_ONLY },
    },
    async () => {
      const result = await listCategories();
      return {
        content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
        structuredContent: result,
      };
    }
  );

  server.registerTool(
    'search_skills',
    {
      title: 'Search verified Claude Code skills',
      description:
        'Search the Sigistry catalog of verified skills (SKILL.md instruction sets for AI agents) by problem or keyword, optionally filtered to one parent plugin. Best matches first, or an empty list when nothing fits. Every skill passed the skill-safety check: no command shadowing, honestly-scoped triggers, no injection or concealment language, no unsafe scripts. Use get_skill to fetch the full portable source of a match.',
      inputSchema: {
        query: z.string().optional().describe('the problem in plain words or keywords, e.g. "customers are charged twice" or "changelog"'),
        plugin: z.string().optional().describe('restrict to skills shipped by this plugin id'),
      },
      outputSchema: {
        results: z.array(skillHitSchema).describe('up to 20 matching skills, best matches first; empty when nothing fits'),
        message: z.string().optional().describe('why the list is empty, when it is'),
      },
      annotations: { title: 'Search verified skills', ...READ_ONLY },
    },
    async ({ query, plugin }) => {
      return searchResult(await searchSkills(query, plugin), 'skill', plugin);
    }
  );

  server.registerTool(
    'get_skill',
    {
      title: 'Get a verified skill (with portable source)',
      description:
        'Get one Sigistry skill by name, including the full raw SKILL.md source. The source is portable: it can be applied directly in any SKILL.md-aware agent (Claude Code, Claude Desktop, and others) without installing anything, or installed natively in Claude Code via the parent plugin, which keeps it verified and updated. The returned skill passed the Sigistry skill-safety check at the parent plugin\'s verification date.',
      inputSchema: {
        name: z.string().describe('the skill name, e.g. "assessment-scoring", or its unique id "plugin/skill" (find both via search_skills)'),
        plugin: z.string().optional().describe('parent plugin id, needed only when several plugins ship a skill with this name'),
      },
      outputSchema: {
        ...skillHitSchema.shape,
        sameName: z.array(z.string()).optional().describe('ids of other skills with the same name, when a bare name was ambiguous'),
        pluginCategory: z.string().nullable().describe('category of the parent plugin'),
        verifiedDate: z.string().nullable().describe('date of the verification run covering this skill'),
        hosting: z.string().describe('"registry" (vendored here) or "external" (author repo, verified at a pinned commit)'),
        repo: z.string().optional().describe('author repo (owner/name), when externally hosted'),
        commit: z.string().optional().describe('pinned commit the source is served from, when externally hosted'),
        sourceUrl: z.string().describe('GitHub location of the skill directory'),
        source: z
          .string()
          .nullable()
          .describe('the complete raw SKILL.md (frontmatter + body); null only if the fetch failed'),
      },
      annotations: { title: 'Get a verified skill', ...READ_ONLY },
    },
    async ({ name, plugin }) => {
      const skill = await getSkill(name, plugin);
      if (!skill) {
        const msg = {
          error: 'not_found',
          message: `No skill named "${name}". Use search_skills to discover available skill names.`,
        };
        return {
          content: [{ type: 'text', text: JSON.stringify(msg, null, 2) }],
          isError: true,
        };
      }
      return {
        content: [{ type: 'text', text: JSON.stringify(skill, null, 2) }],
        structuredContent: skill,
      };
    }
  );

  const scorecardAxisSchema = z.object({
    id: z.string(),
    title: z.string(),
    status: z.string().describe('pass | partial | fail | n/a'),
    evidence: z.string().describe('the file/behavior the result rests on'),
  });

  server.registerTool(
    'list_scorecards',
    {
      title: 'List MCP server scorecards',
      description:
        'List the public MCP servers Sigistry has independently graded against its scorecard rubric (transport, stateless core, lifecycle, authorization, tool design, security hygiene), each with an overall grade A-F and the exact commit graded. Useful before connecting an agent to a third-party MCP server: check whether it has been assessed and how it scored. Use get_scorecard for the full per-axis breakdown.',
      inputSchema: {},
      outputSchema: {
        rubricVersion: z.string().nullable(),
        rubricUrl: z.string().nullable(),
        total: z.number().int(),
        scorecards: z.array(
          z.object({
            id: z.string(),
            name: z.string(),
            grade: z.string().describe('overall grade A-F'),
            repo: z.string().nullable(),
            commit: z.string().nullable().describe('the graded commit'),
            endpoint: z.string().nullable(),
            date: z.string().nullable(),
            selfAssessment: z.boolean().describe('true for Sigistry\'s own servers'),
          })
        ),
      },
      annotations: { title: 'List MCP server scorecards', ...READ_ONLY },
    },
    async () => {
      const result = await listScorecards();
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }], structuredContent: result };
    }
  );

  server.registerTool(
    'get_scorecard',
    {
      title: 'Get an MCP server scorecard',
      description:
        'Get the full scorecard for one graded MCP server by its id: the overall grade, per-axis pass/partial/fail with cited evidence, hardening notes, the rubric version, and the exact commit graded. Grades describe the pinned commit only; a re-grade at a newer commit can be requested via an issue on the marketplace repo.',
      inputSchema: {
        id: z.string().describe('scorecard id, e.g. "sigistry-catalog" (find ids via list_scorecards)'),
      },
      outputSchema: {
        id: z.string(),
        name: z.string(),
        grade: z.string(),
        endpoint: z.string().optional().nullable(),
        repo: z.string().optional().nullable(),
        commit: z.string().optional().nullable(),
        date: z.string().optional().nullable(),
        selfAssessment: z.boolean().optional(),
        rubricVersion: z.string().optional().nullable(),
        rubricUrl: z.string().optional().nullable(),
        axes: z.array(scorecardAxisSchema).describe('per-axis results with evidence'),
        notes: z.array(z.string()).optional().describe('hardening suggestions and context'),
      },
      annotations: { title: 'Get an MCP server scorecard', ...READ_ONLY },
    },
    async ({ id }) => {
      const card = await getScorecard(id);
      if (!card) {
        const msg = { error: 'not_found', message: `No scorecard with id "${id}". Use list_scorecards to discover graded servers.` };
        return { content: [{ type: 'text', text: JSON.stringify(msg, null, 2) }], isError: true };
      }
      return { content: [{ type: 'text', text: JSON.stringify(card, null, 2) }], structuredContent: card };
    }
  );

  // verify_plugin deliberately does NO server-side work. It returns the
  // recipe for the calling agent to run the open-source verifier ON THE
  // USER'S MACHINE: the plugin's code never leaves their computer, the check
  // results come from the same script that gates the Verified badge, and the
  // server never fetches, stores, or executes anything on anyone's behalf.
  const VERIFIER_RAW_URL =
    'https://raw.githubusercontent.com/Sigistry/marketplace/main/scripts/verify-plugins.mjs';

  server.registerTool(
    'verify_plugin',
    {
      title: 'Verify a Claude Code plugin (pre-publish, runs locally)',
      description:
        'Get the recipe to run the Sigistry verification methodology (the eight static checks that gate the Verified badge: manifest integrity, hook safety, agent tool scopes, command hygiene, skill structure, skill safety, no secrets, documentation) against a plugin BEFORE publishing it. The verification runs entirely on the local machine via a dependency-free open-source Node script; the plugin code never leaves the user\'s computer and this server performs no computation. Call this when the user wants their plugin or skill checked, then follow the returned steps: download the script, run it against the plugin directory, and fix any FAIL findings it reports.',
      inputSchema: {
        pluginPath: z
          .string()
          .optional()
          .describe('local path to the plugin directory, used to fill in the run command (optional)'),
      },
      outputSchema: {
        runsWhere: z.string().describe('always "local": verification executes on the user\'s machine'),
        methodologyVersion: z.string(),
        methodologyUrl: z.string(),
        checks: z
          .array(z.object({ id: z.string(), title: z.string(), what: z.string() }))
          .describe('the eight checks the script will run'),
        steps: z.array(z.string()).describe('what the agent should do, in order'),
        commands: z.object({
          macos_linux: z.string().describe('download + run one-liner for bash/zsh'),
          windows: z.string().describe('download + run one-liner for PowerShell'),
          alternative_clone: z.string().describe('equivalent via cloning the marketplace repo'),
        }),
        interpreting: z.string(),
        nextSteps: z.string(),
      },
      annotations: {
        title: 'Verify a Claude Code plugin',
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ pluginPath }) => {
      const target = pluginPath && pluginPath.trim() ? pluginPath.trim() : 'path/to/your-plugin';
      const result = {
        runsWhere: 'local',
        methodologyVersion: '1.2',
        methodologyUrl: 'https://sigistry.com/verification',
        checks: [
          { id: 'manifest-integrity', title: 'Manifest integrity', what: 'plugin.json valid and complete (name, version, license, description)' },
          { id: 'hook-safety', title: 'Hook safety', what: 'hooks are advisory-only and fail-safe: no network, no fs writes, no credential access, no dynamic evaluation; subprocess only for constant read-only git commands' },
          { id: 'agent-tool-scope', title: 'Agent tool scopes', what: 'every subagent declares an explicit least-privilege tools list; analysis agents carry no Write/Edit' },
          { id: 'command-hygiene', title: 'Command hygiene', what: 'every command has frontmatter with a description' },
          { id: 'skill-structure', title: 'Skill structure', what: 'skills/<name>/SKILL.md with name+description; referenced reference files exist' },
          { id: 'skill-safety', title: 'Skill safety', what: 'no command shadowing, honestly-scoped triggers, no injection or concealment language, no unsafe scripts (pipe-to-shell, hidden payloads, credential access)' },
          { id: 'no-secrets', title: 'No secrets', what: 'no credentials, keys, or tokens anywhere in the plugin' },
          { id: 'docs', title: 'Documentation', what: 'a substantive README with the registry install commands' },
        ],
        steps: [
          'Download the verifier script (a single dependency-free Node file, static analysis only; feel free to read it before running).',
          `Run it against the plugin directory (Node 18+ required): it prints PASS/FAIL per check with the exact file and problem for every failure.`,
          'Fix any FAIL findings and re-run until the script reports verification-ready (exit code 0).',
          'Offer the user the next step: submit to the registry to earn the Verified badge.',
        ],
        commands: {
          macos_linux: `curl -fsSL ${VERIFIER_RAW_URL} -o /tmp/cr-verify.mjs && node /tmp/cr-verify.mjs "${target}"`,
          windows: `iwr ${VERIFIER_RAW_URL} -OutFile $env:TEMP\\cr-verify.mjs; node $env:TEMP\\cr-verify.mjs "${target}"`,
          alternative_clone: `git clone https://github.com/Sigistry/marketplace && node marketplace/scripts/verify-plugins.mjs "${target}"`,
        },
        interpreting:
          'Exit code 0 means all applicable checks passed (verification-ready). Each FAIL line names the file and the exact problem; n/a means the plugin has no such component (e.g. no hooks). The same script, run by registry CI, gates the Verified badge on submission.',
        nextSteps:
          'When verification-ready: submit via PR to github.com/Sigistry/marketplace (see CONTRIBUTING.md). Vendor under plugins/<name>/ for the Verified tier, or keep the repo external and add a commit pin for Verified-at-commit. Details: https://sigistry.com/verification',
      };
      return {
        content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
        structuredContent: result,
      };
    }
  );

  // check_mcp_app mirrors verify_plugin: it does NO server-side work and
  // receives no app code. It returns the Sigistry MCP App safety criteria so
  // the calling agent can apply them to the ui:// resource it already has in
  // context, or hand them to the user. The same checks run interactively, in
  // the browser, at https://sigistry.com/mcp-app-checker.
  server.registerTool(
    'check_mcp_app',
    {
      title: 'Check an MCP App for safety and spec conformance (runs locally)',
      description:
        'Get the Sigistry MCP App safety criteria to audit an MCP App (MCP Apps / SEP-1865: a tool that returns an interactive ui:// HTML resource the host renders in a sandboxed iframe) BEFORE shipping it. Returns two groups of checks: spec conformance (ui:// scheme, the text/html;profile=mcp-app mimeType, tool-to-UI linkage via _meta.ui.resourceUri, a text fallback, visibility values, and CSP coverage of external origins) and security hygiene the iframe sandbox does not cover (unsafe DOM sinks, embedded secrets, host-message origin handling, remote scripts). Call this when the user is building or reviewing an MCP App; then apply each check to the app source you have in context and report findings. Nothing is sent to this server; an interactive browser version is at https://sigistry.com/mcp-app-checker.',
      inputSchema: {},
      outputSchema: {
        runsWhere: z.string().describe('always "local": the agent applies the criteria in context; no app code reaches this server'),
        rubricVersion: z.string(),
        hubUrl: z.string().describe('human-readable MCP Apps hub'),
        checkerUrl: z.string().describe('interactive in-browser checker'),
        specUrl: z.string().describe('the MCP Apps (SEP-1865) specification'),
        checks: z
          .array(
            z.object({
              id: z.string(),
              title: z.string(),
              group: z.string().describe('"spec-conformance" or "security-hygiene"'),
              what: z.string().describe('the requirement'),
              howToCheck: z.string().describe('what to inspect in the app source'),
            })
          )
          .describe('the checks to apply to the MCP App'),
        steps: z.array(z.string()).describe('what the agent should do, in order'),
        interpreting: z.string(),
        nextSteps: z.string(),
      },
      annotations: {
        title: 'Check an MCP App for safety',
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async () => {
      const result = {
        runsWhere: 'local',
        rubricVersion: '1.0',
        hubUrl: 'https://sigistry.com/verification/mcp-apps',
        checkerUrl: 'https://sigistry.com/mcp-app-checker',
        specUrl: 'https://github.com/modelcontextprotocol/ext-apps',
        checks: [
          { id: 'ui-scheme', title: 'UI resource scheme', group: 'spec-conformance', what: 'The UI resource is declared under the ui:// scheme.', howToCheck: 'Find the resource declaration; confirm its uri starts with "ui://". Hosts only treat ui:// resources as app surfaces.' },
          { id: 'mime-type', title: 'Resource mimeType', group: 'spec-conformance', what: 'The resource mimeType is exactly "text/html;profile=mcp-app".', howToCheck: 'Check the resource mimeType. Plain "text/html" renders as a document, not an app; the pre-release "text/html+mcp" spelling is now wrong.' },
          { id: 'tool-linkage', title: 'Tool to UI linkage', group: 'spec-conformance', what: 'A UI-backed tool links its interface via _meta.ui.resourceUri to a resource the server actually exposes.', howToCheck: 'In the tool definition, confirm _meta.ui.resourceUri is present and resolves to a declared ui:// resource.' },
          { id: 'text-fallback', title: 'Text fallback', group: 'spec-conformance', what: 'UI-enabled tools also return a text/structured content array.', howToCheck: 'Confirm the tool still returns a meaningful content array so hosts without the apps extension degrade gracefully.' },
          { id: 'visibility', title: 'Visibility values', group: 'spec-conformance', what: 'If _meta.ui.visibility is declared, it uses only "model" and "app".', howToCheck: 'Check any visibility array for values other than "model"/"app" (defaults to both when omitted).' },
          { id: 'csp', title: 'Content Security Policy', group: 'spec-conformance', what: 'Every external origin the UI uses is declared in _meta.ui.csp, with no wildcard connect origin.', howToCheck: 'List every absolute URL the HTML loads or fetches; confirm each origin appears in _meta.ui.csp (connect/resource/frame domains). Flag any "*" in connectDomains. Hosts build the enforced CSP only from declared domains.' },
          { id: 'dangerous-sinks', title: 'Unsafe DOM sinks', group: 'security-hygiene', what: 'Tool output and host messages are never written to the DOM through injection sinks.', howToCheck: 'Search the UI JS for eval(, new Function(, .innerHTML =, .outerHTML =, document.write(, insertAdjacentHTML(, dangerouslySetInnerHTML. Any of these on host/tool data is a stored-XSS path inside the iframe; use textContent or escaped bindings.' },
          { id: 'secrets', title: 'No embedded secrets', group: 'security-hygiene', what: 'The shipped UI HTML contains no API keys, tokens, or credentials.', howToCheck: 'Scan the HTML for key/token patterns and inline credential assignments. The resource ships to every client and is visible in the host; keep keys server-side behind a tool call.' },
          { id: 'postmessage', title: 'Host message hygiene', group: 'security-hygiene', what: 'Host messages are validated, not blindly trusted.', howToCheck: 'If the app calls postMessage with a "*" target origin, or adds a "message" listener with no origin/source check, flag it. Prefer @modelcontextprotocol/sdk, which handles the JSON-RPC channel.' },
          { id: 'remote-scripts', title: 'Self-contained bundle', group: 'security-hygiene', what: 'The app ships its own code rather than loading remote scripts.', howToCheck: 'Flag any <script src="https://..."> tag. Remote scripts must be CSP-declared and can change after review; bundling inline keeps the app auditable at a pinned version.' },
        ],
        steps: [
          'Gather the app source: the ui:// resource HTML and the tool/resource metadata (the object with _meta.ui).',
          'Apply each check above to that source and record pass / warn / fail with the exact line or field for every finding.',
          'Fix the failures (unsafe sinks, embedded secrets, undeclared origins, wrong mimeType) and re-check.',
          'Optionally point the user to the interactive checker to confirm, or to the hub for the full picture.',
        ],
        interpreting:
          'Spec-conformance failures mean the host may not render the app at all (wrong mimeType or scheme) or will block requests at runtime (undeclared CSP origins). Security-hygiene failures are the parts the iframe sandbox does not protect you from: a sink or secret in your own code is still exploitable inside the sandbox.',
        nextSteps:
          'Confirm interactively at https://sigistry.com/mcp-app-checker (paste the ui:// HTML and metadata; nothing is uploaded). Background on the extension and the security model: https://sigistry.com/verification/mcp-apps',
      };
      return {
        content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
        structuredContent: result,
      };
    }
  );

  return server;
}
