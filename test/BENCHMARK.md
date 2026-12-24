# The search benchmark

`requests.json` holds 100 requests and their right answers. These rules were fixed, and the search was frozen (`src/search*`, commit of this file), before any of the requests existed.

1. **Writers.** Five AI agents write 20 requests each from everyday developer problems. They have not seen the code, the plugin list, any practice request or any result.
2. **Markers.** Three other agents, separately, read the full catalog and mark which plugins are right for each request, or that none is. They do not see the search or each other's marks. An answer counts as right when at least two of the three marked it. A request has no right answer when no plugin got two marks.
3. **Scoring.** All 100 go once through the old server (`main` before this change) and the new one, over MCP. Nobody who builds the search sees the requests before that. No request is dropped or replaced.
4. **Goals.** A right plugin in the first five for at least 85% of the requests that have one. An empty result for at least 80% of those that have none. 95% of answers within 20 ms. Every single-word search that worked before still works.

Never copy these requests into `src/search-phrases.json`: a search that has seen the test cannot be measured by it.
