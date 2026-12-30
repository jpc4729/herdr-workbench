#!/usr/bin/env bash
# Build the Workbench layout from the stock layout of Herdr, and refuse a stock layout that it does not know.
set -euo pipefail
cd "$(dirname "$0")/../../.."

layout=$(cat << 'JSON'
{"type":"row","custom":true,"options":{"sidebar_button":{"default":"rail"},"mine":{}},"divider":{"width":1},"children":[
  {"id":"sidebar","type":"column","size":{"px":268},"min":44,"terminal_padding":[8,8],"children":[
    {"id":"sidebar-top","type":"block","content":{"mod":"sheet-side","props":{"part":"top","custom":true}}},
    {"id":"spaces","type":"block","size":{"weight":1},"min":90,"content":{"mod":"sheet-side","props":{"part":"spaces"}}},
    {"id":"agents","content":{"mod":"sheet-side","props":{"part":"agents","custom":true}}},
    {"id":"sidebar-footer"}
  ]},
  {"id":"sheet-left-margin","type":"row","children":[]},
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
  .custom and (.options | keys == ["editor_text","mine"]) and (.options.editor_text.choices | length <= 6) and .terminal_padding == [4,4] and .resizable == false and (has("divider") | not) and
  .children[0] == {"id":"workbench-bar","type":"column","size":{"px":44},"resizable":false,"children":[
    {"id":"bar-top","type":"row","size":{"px":40},"window_drag":true,"children":[]},
    {"id":"bar-views","type":"block","size":{"weight":1},"content":{"mod":"workbench-spaces","props":{"part":"bar"}}},
    {"id":"workbench-vitals","type":"block","size":{"px":104},"content":{"mod":"workbench-vitals"}},
    {"id":"bar-foot","type":"block","size":{"px":120},"content":{"mod":"workbench-spaces","props":{"part":"foot"}}}
  ]} and
  (.children[1] | .id == "workbench-body" and .type == "row" and .divider == {"width":1} and (has("resizable") | not)) and
  (.children[1].children[0] | .id == "sidebar" and .min == 200 and .size.px == 268 and .terminal_padding == [4,4]) and
  .children[1].children[0].children == [
    {"id":"sidebar-top","type":"block","content":{"mod":"workbench-spaces","props":{"part":"top","custom":true}}},
    {"id":"sidebar-view","type":"stack","active":"spaces","size":{"weight":1},"min":90,"children":[
      {"id":"spaces","type":"block","content":{"mod":"workbench-spaces"}},
      {"id":"files","type":"block","content":{"mod":"workbench-files"}}
    ]},
    {"id":"agents","content":{"mod":"workbench-agents","props":{"custom":true}}}
  ] and
  .children[1].children[1] == {"id":"workbench-tabs","type":"row","resizable":false,"size":{"px":40},"children":[
    {"id":"tabs","type":"block","size":{"weight":1},"content":{"mod":"workbench-tabs","props":{"custom":1,"workbench":true}}},
    {"id":"repo-tools","type":"block","size":{"px":92},"window_drag":true,"content":{"mod":"workbench-notes","props":{"part":"tools"}}}
  ]} and
  .children[1].children[2].content.pane.header.content == {"mod":"workbench-pane","props":{"custom":true}} and
  .children[1].children[2].min == 320 and
  .children[1].children[2].floating == [{"id":"original"},{"id":"stickies","edge":"right","align":"start",
    "content":{"mod":"workbench-notes","props":{"part":"stickies"}}}] and
  .children[1].children[3].divider == {"width":1,"color":"border"} and
  .children[1].children[3].children == [
    {"id":"checks","type":"block","hidden":true,"content":{"mod":"workbench-checks"}},
    {"id":"panel-body","type":"stack","active":"changes","children":[
      {"id":"changes","content":{"mod":"workbench-changes"}},
      {"id":"other","content":{"mod":"other"}},
      {"id":"sharpen","type":"block","content":{"mod":"workbench-sharpen"}},
      {"id":"sources","type":"block","content":{"mod":"workbench-sources"}},
      {"id":"connections","type":"block","content":{"mod":"workbench-connections"}}
    ]}
  ] and
  .children[1].children[4] == {"id":"rail","type":"block","size":{"px":44},"content":{"mod":"workbench-notes","props":{"part":"rail"}}} and
  .terminal_menu == "workbench-tabs" and .link_handlers == ["workbench-editor"]' > /dev/null
jq '.terminal_menu = "mine"' <<< "$layout" | transform | jq -e '.terminal_menu == "mine"' > /dev/null
# Each choice of pane gaps has the corners of the cards.
jq '.options.pane_gaps = {set: {"4": {sheet: {corners: null}, panel: {corners: {radii: [11,11,11,11], outside: "chrome"}}}}}' <<< "$layout" | transform |
  jq -e '.options.pane_gaps.set."4" == {sheet: {corners: null}, panel: {corners: {radii: [8,8,8,8], outside: "chrome"}}}' > /dev/null
# The user's own handlers stay and go first.
jq '.link_handlers = ["workbench-editor", "mine"]' <<< "$layout" | transform | jq -e '.link_handlers == ["mine", "workbench-editor"]' > /dev/null
for change in empty '., .' '.type = "column"' 'del(.children[0].id)' 'del(.children[0].children[0])' 'del(.children[0].children[1])' \
  'del(.children[0].children[2])' '.children[0].children[0].content.props.part = "other"' \
  '.children += [{"id":"sidebar-footer"}]' '.children += [.children[2]]' \
  '.children[3].content.tab = "other"' 'del(.children[3].content.pane.header)' \
  'del(.children[4].children[0].children[1])' '.children += [{"id":"panel"}]' \
  '.children[4].children[0].children += [.children[4].children[0].children[0]]' \
  'del(.children[5])' '.children[5].children += [{"id":"keep"}]' '.children += [.children[5]]' \
  '.children += [{"id":"rail"}]' '.children += [{"id":"sharpen"}]' \
  '.children += [{"id":"checks"}]' '.children += [{"id":"sources"}]' '.children += [{"id":"connections"}]' \
  '.children += [{"id":"workbench-vitals"}]' '.children += [{"id":"workbench-bar"}]' '.children += [{"id":"bar-foot"}]' \
  '.children += [{"id":"sidebar-view"}]' '.children += [{"id":"workbench-body"}]' '.children += [{"id":"repo-tools"}]' \
  '.children += [{"id":"workbench-tabs"}]' '.children += [{"id":"notes"}]' '.children += [{"id":"stickies"}]'; do
  invalid=$(jq "$change" <<< "$layout")
  if transform <<< "$invalid" > /dev/null 2>&1; then
    echo "accepted invalid layout for $change" >&2
    exit 1
  fi
done
