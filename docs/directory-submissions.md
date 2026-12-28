# Connector directory submissions

Ready-to-paste material for listing the Sigistry MCP server in the two
assistant-facing directories we are not in yet. Already listed: official MCP
registry, Glama, Smithery.

Endpoint for both: `https://sigistry.com/mcp` (Streamable HTTP, authless,
read-only). All tools carry `title` + `readOnlyHint: true` annotations.

Rule for both: no tool may return shell or script text for the agent to run, or
tell it to follow returned steps. The Claude directory rejected the first
submission on 2026-12-13 because `verify_plugin` returned download-and-run
commands. Install commands are shown for the user to run.

---

## 1. Claude connectors directory

Portal: https://claude.ai/directory/manage (requires a paid claude.ai plan:
Pro/Max/Team/Enterprise). Submit new → MCP connector. After the automated
scan it lists as a Community connector.

Requirements check (all met, verified 2026-11-16):
- Public https URL: `https://sigistry.com/mcp`
- Every tool has a title and readOnlyHint/destructiveHint: yes (src/server.js)
- OAuth: not required (no user accounts touched; authless read-only)

**Name:** Sigistry

**Description:**
> Search security-verified Claude Code plugins and portable skills, see
> their install commands, and check independent A-to-F security scorecards for
> third-party MCP servers before you connect to them. Read-only and free;
> every verification check is published.

---

## 2. ChatGPT apps directory

Portal: https://platform.openai.com (requires verified developer; website
domain verification for sigistry.com happens there too). Note: the Apps SDK
review favors apps with UI components; a tools-only MCP connector may be
reviewed as a plain connector. Submit as-is first; only invest in an Apps
SDK UI if rejected for that reason.

**Name (max 30 chars):** Sigistry

**Short description:**
> Verified Claude Code plugins, skills, and MCP server security scorecards.

**Long description:**
> Sigistry is a free, open-source registry of security-verified Claude Code
> plugins and portable agent skills. Every listing passes a published
> eight-check audit (manifest integrity, hook safety, agent tool scopes,
> command hygiene, skill structure, skill safety, no secrets, docs) pinned
> to a commit hash. The connector also exposes independent A-to-F security
> scorecards for public MCP servers, so you can check how a server scored
> before connecting to it. Read-only; no account needed.

**Developer name:** Sigistry

**Icon:** `mcp-server/assets/icon-64.png` (64×64, 3.3 KB)

**Privacy policy:** https://sigistry.com/privacy
**Terms:** https://sigistry.com/terms
**Website:** https://sigistry.com
**MCP server:** https://sigistry.com/mcp

**Screenshots:** take after connecting in ChatGPT developer mode — e.g.
"which claude code plugins are verified for testing?" and "how did server X
score on the sigistry scorecard?" showing tool calls and results.
