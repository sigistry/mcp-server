# The search benchmark

`requests.json` holds 100 requests and their right answers. These rules were fixed, and the search was frozen (`src/search*`, commit of this file), before any of the requests existed.

1. **Writers.** Five AI agents write 20 requests each from everyday developer problems. They have not seen the code, the plugin list, any practice request or any result.
2. **Markers.** Three other agents, separately, read the full catalog and mark which plugins are right for each request, or that none is. They do not see the search or each other's marks. An answer counts as right when at least two of the three marked it. A request has no right answer when no plugin got two marks.
3. **Scoring.** All 100 go once through the old server (`main` before this change) and the new one, over MCP. Nobody who builds the search sees the requests before that. No request is dropped or replaced.
4. **Goals.** A right plugin in the first five for at least 85% of the requests that have one. An empty result for at least 80% of those that have none. 95% of answers within 20 ms. Every single-word search that worked before still works (filler such as "the" aside).

Never copy these requests into `src/search-phrases.json`: a search that has seen the test cannot be measured by it.

## Results, 24 December 2026

Search frozen at commit aa37669. Later commits made it faster and lighter, limited what one request can cost, and put a plugin first when it is asked for by name. None was tuned on these requests, and the scores below did not change; `npm test` checks them.

| | Old search | New search |
|---|---|---|
| **The 100 requests** (`requests`) | | |
| Right plugin in the first five | 0 of 56 | 50 of 56 (89%) |
| Right plugin first | 0 of 56 | 50 of 56 (89%) |
| Empty when nothing fits | 44 of 44 | 38 of 44 (86%) |
| **219 unusual requests** (`unusual`) | | |
| Right plugin in the first five | 0 of 82 | 74 of 82 (90%) |
| Right plugin first | 0 of 82 | 69 of 82 (84%) |
| Empty when nothing fits | 137 of 137 | 123 of 137 (90%) |
| 95% of answers over MCP within | 8 ms | 12 ms |

The old search is empty when nothing fits only because it was empty for all 319.

**Why there is a second set.** 8 of the 100 requests turned out to be identical to an example the search had learned from, and more were close: AI writers reach for the same stock phrases. So five new writers wrote 350 more, a script removed every request that shares 60% of its words with an example, with the first 100 or with another request, before anyone marked or scored them, and three new markers marked the 219 left. The search was not changed in between.

**What this does not show.** All requests were written, and all answers marked, by AI agents. Requests typed by real visitors may be harder.

**The word table was removed afterwards (25 December 2026).** The numbers above are from a version that also compared requests by meaning, with a 1 MB table of word vectors. Over both sets, today's version finds the right plugin in the first five for 122 of 138 requests instead of 124, and stays empty for 155 of 181 instead of 161. That was not worth 1 MB in this repository and in every website visitor's first search.
