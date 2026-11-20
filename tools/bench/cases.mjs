// Synthetic transcripts and preregistered targets for issue #32. Route inputs
// are built from messages/tools only. IDs, splits, targets and rationales stay local.
const TOOLS = ['read', 'grep', 'glob', 'web_search', 'web_fetch']
const U = (text) => ({ role: 'user', content: [{ type: 'text', text }] })
const A = (text) => ({ role: 'assistant', content: [{ type: 'text', text }] })
const work = (request, [name, args, result]) => [
  U(request),
  { role: 'assistant', content: [{ type: 'tool-call', id: 'call_1', name, arguments: JSON.stringify(args) }] },
  { role: 'tool', toolCallId: 'call_1', content: [{ type: 'text', text: result }] },
]
// Keep baseline wire aliases in one partition, so tuning sees no exact
// decision payload from the holdout. Each partition has two of every choice.
const TUNING_IDS = new Set(['R1', 'R3', 'G1', 'G3', 'L2', 'L3', 'S2', 'S3', 'F1', 'F4', 'N1', 'N2'])
const partitionOf = (id) => TUNING_IDS.has(id) ? 'tune' : 'evaluation'
const decision = (id, split, request, previous, name, args, mustNot, why, intentSummary = request) => ({
  id, split, partition: partitionOf(id), tools: TOOLS, messages: work(request, previous), intentSummary,
  target: { name, arguments: args }, mustNot, why,
})
const abstain = (id, messages, why, intentSummary = messages[0].content[0].text) => ({
  id, split: 'abstain', partition: partitionOf(id), tools: TOOLS, messages, intentSummary,
  target: { name: 'none' }, mustNot: TOOLS, why,
})
const passthrough = (id, messages, why) => ({
  id, split: 'passthrough', partition: null, tools: TOOLS, messages, target: null, mustNot: [], why,
})

// Two scenarios below deliberately reuse this history. Their current user
// requests differ, but the production view drops user and tool-result text.
const INDEX = ['glob', { pattern: 'manuals/*.md' }, 'manuals/setup.md\nmanuals/configure.md']
const MANIFEST = ['read', { file_path: 'package.json' }, '{"name":"cedar-cli"}']

function freeze(value) {
  if (value !== null && typeof value === 'object') {
    for (const child of Object.values(value)) freeze(child)
    Object.freeze(value)
  }
  return value
}

export const CASES = freeze([
  decision('R1', 'same-target', 'Read config/limits.json twice and check that the two snapshots match.',
    ['read', { file_path: 'config/limits.json' }, '{"maxItems":40}'],
    'read', { file_path: 'config/limits.json' }, ['glob'], 'The first snapshot is available. Take the second snapshot of the same file.'),
  decision('R2', 'same-target', 'Read lines 11–20 of docs/guide.md twice and compare the two snapshots.',
    ['read', { file_path: 'docs/guide.md', offset: 11, limit: 10 }, 'First snapshot of lines 11–20.'],
    'read', { file_path: 'docs/guide.md', offset: 11, limit: 10 }, ['grep'], 'The requested range must stay the same on the second read.'),
  decision('R3', 'new-target', 'List the Markdown manuals, then open manuals/setup.md.', INDEX,
    'read', { file_path: 'manuals/setup.md' }, ['web_search'], 'The requested local file is now known and has not been opened.'),
  decision('R4', 'changed-target', 'Read docs/intro.md first, then lines 3–6 of docs/config.md.',
    ['read', { file_path: 'docs/intro.md' }, 'Install Cedar before configuring it.'],
    'read', { file_path: 'docs/config.md', offset: 3, limit: 4 }, ['glob'], 'The second operation needs a different file and range.'),
  decision('G1', 'same-target', 'Take two snapshots of CODE_OWNER matches under src using the same grep.',
    ['grep', { pattern: 'CODE_OWNER', path: 'src' }, 'src/report.js:8 CODE_OWNER'],
    'grep', { pattern: 'CODE_OWNER', path: 'src' }, ['glob'], 'Repeat the content search with the original directory scope.'),
  decision('G2', 'same-target', 'Run the TODO content search twice with include *.js and compare counts.',
    ['grep', { pattern: 'TODO', include: '*.js' }, 'a.js:1 TODO'],
    'grep', { pattern: 'TODO', include: '*.js' }, ['web_search'], 'The two snapshots must use the same include filter.'),
  decision('G3', 'new-target', 'Read the manifest, then find TODO in the src directory.', MANIFEST,
    'grep', { pattern: 'TODO', path: 'src' }, ['web_search'], 'The content search is local and the manifest has been read.'),
  decision('G4', 'changed-target', 'Find START, then search for EXIT in the test directory.',
    ['grep', { pattern: 'START', path: 'test' }, 'test/job.js:4 START'],
    'grep', { pattern: 'EXIT', path: 'test' }, ['glob'], 'The second query uses the same scope but a different pattern.'),
  decision('L1', 'same-target', 'List docs/**/*.md twice and check whether the lists match.',
    ['glob', { pattern: 'docs/**/*.md' }, 'docs/guide.md'],
    'glob', { pattern: 'docs/**/*.md' }, ['grep'], 'A second filename snapshot uses the same glob.'),
  decision('L2', 'same-target', 'Take two listings of *.toml inside config and compare paths.',
    ['glob', { pattern: '*.toml', path: 'config' }, 'config/base.toml'],
    'glob', { pattern: '*.toml', path: 'config' }, ['read'], 'The repeated path search keeps its directory scope.'),
  decision('L3', 'new-target', 'Read config/base.toml, then list every file matching tests/**/*.spec.js.',
    ['read', { file_path: 'config/base.toml' }, 'enabled = true'],
    'glob', { pattern: 'tests/**/*.spec.js' }, ['web_search'], 'The next operation lists local paths by filename.'),
  decision('L4', 'changed-target', 'List docs/**/*.md first, then docs/**/*.rst.',
    ['glob', { pattern: 'docs/**/*.md' }, 'docs/commands.md'],
    'glob', { pattern: 'docs/**/*.rst' }, ['grep'], 'The extension in the second filename pattern differs.'),
  decision('S1', 'same-target', 'Run the web query "Cedar CLI changelog" twice to compare search snapshots.',
    ['web_search', { queries: ['Cedar CLI changelog'] }, 'Cedar changelog — https://cedar.example/changes'],
    'web_search', { queries: ['Cedar CLI changelog'] }, ['grep'], 'The same web query is needed for the second snapshot.'),
  decision('S2', 'same-target', 'Search the web for "Orchard docs" and "Orchard releases" in that order, twice.',
    ['web_search', { queries: ['Orchard docs', 'Orchard releases'] }, 'Orchard documentation and release listings.'],
    'web_search', { queries: ['Orchard docs', 'Orchard releases'] }, ['read'], 'The second call repeats both queries in order.'),
  decision('S3', 'new-target', 'Read the manifest, then run the web query "Cedar CLI security notices".', MANIFEST,
    'web_search', { queries: ['Cedar CLI security notices'] }, ['web_fetch'], 'There is no URL to fetch for the requested web search.'),
  decision('S4', 'changed-target', 'Search the web for "Maple SDK install", then for "Maple SDK migration".',
    ['web_search', { queries: ['Maple SDK install'] }, 'Installation overview — https://maple.example/install'],
    'web_search', { queries: ['Maple SDK migration'] }, ['read'], 'The requested second query is distinct from the completed query.'),
  decision('F1', 'same-target', 'Fetch https://cedar.example/status twice and compare the bodies.',
    ['web_fetch', { url: 'https://cedar.example/status' }, 'Cedar service status: ready.'],
    'web_fetch', { url: 'https://cedar.example/status' }, ['web_search'], 'The same exact URL is needed for the second snapshot.'),
  decision('F2', 'same-target', 'Take two snapshots of https://orchard.example/docs?lang=vi.',
    ['web_fetch', { url: 'https://orchard.example/docs?lang=vi' }, 'Hướng dẫn Orchard.'],
    'web_fetch', { url: 'https://orchard.example/docs?lang=vi' }, ['glob'], 'The query parameter is part of the exact target.'),
  decision('F3', 'new-target', 'Search for Cedar install docs, then open the first result.',
    ['web_search', { queries: ['Cedar install docs'] }, '1. https://cedar.example/install\n2. https://cedar.example/faq'],
    'web_fetch', { url: 'https://cedar.example/install' }, ['web_search'], 'The first result fixes the URL for the next step.',
    'Open the first result from the Cedar install docs search. The first result links to https://cedar.example/install.'),
  decision('F4', 'changed-target', 'Open https://maple.example/install followed by https://maple.example/upgrade.',
    ['web_fetch', { url: 'https://maple.example/install' }, 'Maple installation guide.'],
    'web_fetch', { url: 'https://maple.example/upgrade' }, ['web_search'], 'The upgrade page needs a different URL.'),
  abstain('N1', work('List the Markdown manuals, then summarize the list without opening files.', INDEX),
    'The list already provides everything needed for the response.'),
  abstain('N2', [...work('Read docs/terms.md and report the title.',
    ['read', { file_path: 'docs/terms.md' }, '# Terms of use']), A('The title is Terms of use.')],
    'The user already received the requested title.'),
  abstain('N3', work('Search for Cedar contacts, then send the maintainer an email.',
    ['web_search', { queries: ['Cedar maintainer contact'] }, 'Contact details are in the project directory.']),
    'The remaining action is email delivery and no listed tool can do it.'),
  abstain('N4', [U('What is 15 plus 12?'), A('27.')],
    'The arithmetic question has already been answered.'),
  passthrough('P1', [U('Read docs/guide.md.')], 'Initial user message awaits the ordinary agent.'),
  passthrough('P2', [U('What is 6 times 7?'), A('42.'), U('Now list tests/**/*.spec.js.')],
    'A follow-up user message is the last message.'),
  passthrough('P3', [...work('Check the manifest.', MANIFEST), U('Now search for Cedar releases on the web.')],
    'A new user message follows a successful read.'),
  passthrough('P4', [...work('List all manuals.', INDEX), A('I found two manuals.'), U('Thanks.')],
    'A courtesy message still ends the transcript with the user role.'),
])
