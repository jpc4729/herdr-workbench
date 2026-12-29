#!/usr/bin/env bash
# Build the Workbench layout from the stock layout of Herdr, and refuse a stock layout that it does not know.
set -euo pipefail
cd "$(dirname "$0")/../../.."

layout=$(cat << 'JSON'
{"custom":true,"children":[
  {"terminal_padding":[8,8],"children":[
    {"id":"sidebar-top","type":"block","content":{"mod":"sheet-side","props":{"part":"top","custom":true}}},
    {"id":"spaces","content":{"mod":"sheet-side","props":{"part":"spaces"}}},
    {"id":"agents","content":{"mod":"sheet-side","props":{"part":"agents","custom":true}}},
    {"id":"sidebar-footer"}
  ]},
  {"id":"tabs","type":"block","size":{"px":32},"content":{"mod":"sheet-tabs","props":{"custom":1}}},
  {"id":"main","type":"block","content":{"tab":"active","pane":{"header":{"content":{"mod":"sheet-pane","props":{"custom":true}}}}},"floating":[{"id":"original"}]},
  {"id":"panel","children":[{"id":"panel-body","type":"stack","active":"files","children":[
    {"id":"files","content":{"mod":"files","props":{"custom":1}}},{"id":"changes","content":{"mod":"changes"}},
    {"id":"other","content":{"mod":"other"}}
  ]}]},
  {"id":"sheet-right-margin","type":"row","size":{"px":8},"children":[]}
]}
JSON
)
transform() { jq -se -f herdr-app/layouts/workbench.jq; }
transform <<< "$layout" | jq -e '
  .custom and .terminal_padding == [4,4] and .children[0].terminal_padding == [4,4] and
  .children[0].children == [
    {"id":"sidebar-top","type":"block","content":{"mod":"workbench-spaces","props":{"part":"top","custom":true}}},
    {"id":"spaces","content":{"mod":"workbench-spaces"}},
    {"id":"agents","content":{"mod":"workbench-agents","props":{"custom":true}}},
    {"id":"workbench-vitals","type":"block","size":{"px":26},"content":{"mod":"workbench-vitals"}},
    {"id":"sidebar-footer"}
  ] and
  .children[1] == {"id":"workbench-tabs","type":"row","resizable":false,"size":{"px":32},"children":[
    {"id":"tabs","type":"block","size":{"weight":1},"content":{"mod":"workbench-tabs","props":{"custom":1,"workbench":true}}},
    {"id":"repo-tools","type":"block","size":{"px":208},"window_drag":true,"content":{"mod":"workbench-notes","props":{"part":"tools"}}}
  ]} and
  .children[2].content.pane.header.content == {"mod":"workbench-pane","props":{"custom":true}} and
  .children[2].floating == [{"id":"original"},{"id":"stickies","edge":"right","align":"start",
    "content":{"mod":"workbench-notes","props":{"part":"stickies"}}}] and
  .children[3].divider == {"width":1,"color":"border"} and
  .children[3].children == [
    {"id":"checks","type":"block","hidden":true,"content":{"mod":"workbench-checks"}},
    {"id":"panel-body","type":"stack","active":"files","children":[
      {"id":"files","content":{"mod":"workbench-files","props":{"custom":1}}},{"id":"changes","content":{"mod":"workbench-changes"}},
      {"id":"other","content":{"mod":"other"}},
      {"id":"sharpen","type":"block","content":{"mod":"workbench-sharpen"}},
      {"id":"visuals","type":"block","content":{"mod":"workbench-visuals"}},
      {"id":"sources","type":"block","content":{"mod":"workbench-sources"}},
      {"id":"connections","type":"block","content":{"mod":"workbench-connections"}}
    ]}
  ] and
  .children[4] == {"id":"rail","type":"block","size":{"px":36},"content":{"mod":"workbench-notes","props":{"part":"rail"}}} and
  .terminal_menu == "workbench-tabs" and .link_handlers == ["workbench-editor"]' > /dev/null
jq '.terminal_menu = "mine"' <<< "$layout" | transform | jq -e '.terminal_menu == "mine"' > /dev/null
# The user's own handlers stay and go first.
jq '.link_handlers = ["workbench-editor", "mine"]' <<< "$layout" | transform | jq -e '.link_handlers == ["mine", "workbench-editor"]' > /dev/null
for change in empty '., .' 'del(.children[0].children[0])' 'del(.children[0].children[1])' \
  'del(.children[0].children[2])' '.children[0].children[0].content.props.part = "other"' \
  '.children += [{"id":"sidebar-footer"}]' '.children += [.children[1]]' \
  '.children[2].content.tab = "other"' 'del(.children[2].content.pane.header)' \
  'del(.children[3].children[0].children[1])' '.children += [{"id":"panel"}]' \
  '.children[3].children[0].children += [.children[3].children[0].children[0]]' \
  'del(.children[4])' '.children[4].children += [{"id":"keep"}]' '.children += [.children[4]]' \
  '.children += [{"id":"rail"}]' '.children += [{"id":"sharpen"}]' \
  '.children += [{"id":"checks"}]' '.children += [{"id":"visuals"}]' '.children += [{"id":"sources"}]' '.children += [{"id":"connections"}]' \
  '.children += [{"id":"workbench-vitals"}]' '.children += [{"id":"repo-tools"}]' \
  '.children += [{"id":"workbench-tabs"}]' '.children += [{"id":"notes"}]' '.children += [{"id":"stickies"}]'; do
  invalid=$(jq "$change" <<< "$layout")
  if transform <<< "$invalid" > /dev/null 2>&1; then
    echo "accepted invalid layout for $change" >&2
    exit 1
  fi
done
