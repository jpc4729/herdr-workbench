# Read with jq -s so an empty file or two layouts fail before replacement.
def node($id): .. | objects | select(.id == $id);
def part($id): node($id) | select(.content.mod? == "sheet-side" and .content.props.part? == $id);
def top:
  node("sidebar-top") | select(.type == "block" and .content.mod? == "sheet-side" and .content.props.part? == "top");
def replace_part($id):
  (part($id) | .content) |= (
    .mod = ("workbench-" + $id) | del(.props.part) | if .props == {} then del(.props) else . end
  );
def side: node("sidebar") | select(.type == "column" and any(.children[]?; .id? == "sidebar-footer"));
def tabs: node("tabs") | select(.type == "block" and .content.mod? == "sheet-tabs" and .size);
def terminal:
  recurse(.children[]?) | select(.id == "main" and .type == "block" and .content.tab? == "active"
    and .content.pane.header.content.mod? == "sheet-pane");
def panels:
  node("panel") | .children[]? | select(.id == "panel-body" and .type == "stack")
  | select([.children[]? | select(.id == "files") | .content.mod?] == ["files"])
  | select([.children[]? | select(.id == "changes") | .content.mod?] == ["changes"]);
def margin: node("sheet-right-margin") | select(.type == "row" and .size.px and .children == []);
def spaces($part): {mod: "workbench-spaces", props: {part: $part}};
# The text of an open file can have its own size, as VS Code has for its editor and its terminal.
def editor_text:
  {kind: "choice", label: "Editor text", description: "Text size of open files, before the zoom.", default: "terminal",
   choices: [{value: "terminal", label: "As the terminal"}, ("9", "10", "11", "12", "13" | {value: ., label: .})]};
# The width of the bar at the left edge and of the rail at the right one.
def edge: {px: 44};
# The bar always shows, also while the sidebar is closed.
def bar:
  {id: "workbench-bar", type: "column", size: edge, resizable: false, children: [
    {id: "bar-top", type: "row", size: {px: 40}, window_drag: true, children: []},
    {id: "bar-views", type: "block", size: {weight: 1}, content: spaces("bar")},
    {id: "workbench-vitals", type: "block", size: {px: 104}, content: {mod: "workbench-vitals"}},
    {id: "bar-foot", type: "block", size: {px: 120}, content: spaces("foot")}
  ]};

if length != 1 then error("expected one main layout") else .[0] end
| if [part("spaces")] | length != 1 then
  error("expected one sheet-side spaces block")
elif ([node("sidebar-top")] | length != 1) or ([top] | length != 1) then
  error("expected one sheet-side sidebar-top block")
elif [part("agents")] | length != 1 then
  error("expected one sheet-side agents block")
elif ([node("sidebar-footer")] | length != 1) or ([node("sidebar")] | length != 1) or ([side] | length != 1) then
  error("expected one sidebar-footer in the sidebar")
elif .type != "row" then
  error("expected a row of the sidebar and the work")
elif [tabs] | length != 1 then
  error("expected one sheet-tabs block")
elif ([node("panel")] | length != 1) or ([node("panel-body")] | length != 1) or ([panels] | length != 1) then
  error("expected one panel with a panel-body stack with Files and Changes")
elif ([node("main")] | length != 1) or ([terminal] | length != 1) then
  error("expected one active terminal block named main with sheet-pane headers")
elif ([node("sheet-right-margin")] | length != 1) or ([margin] | length != 1) then
  error("expected one empty sheet-right-margin row")
elif [node("workbench-tabs"), node("repo-tools"), node("rail"), node("sharpen"), node("sources"), node("connections"),
      node("checks"), node("notes"), node("stickies"), node("sidebar-view"), node("workbench-body"),
      node(bar | .id, .children[].id)] | length != 0 then
  error("layout already uses a Workbench id")
else
  replace_part("spaces")
  | (top | .content.mod) = "workbench-spaces"
  | replace_part("agents")
  # The bar has what the footer had. A closed sidebar is hidden, so it is never narrower than its rows need.
  | (side | .children) |= map(select(.id? != "sidebar-footer"))
  | (node("sidebar") | .min) = 200
  | del(node("sheet-left-margin")) # the bar is what stands beside the sheet without a sidebar
  | del(.options.sidebar_button?)
  | .options.editor_text = editor_text
  # As in VS Code, the cards are close to each other and have small corners.
  | (node("sheet") | select(.corners?.radii) | .corners.radii) = [8, 8, 8, 8]
  | (.options.pane_gaps?.set? | .. | objects | select(has("radii")) | .radii) = [8, 8, 8, 8]
  | (node("tabs", "sidebar-top") | select(.size.px?) | .size.px) = 40
  | (select(.traffic_lights?) | .traffic_lights) = [12, 13]
  | (terminal | .content.pane.header | select(.height?) | .height) = 26
  # The sheet is the main content, so the side views give way first: see mods/tabs/room.js.
  | (terminal | .min) = 320
  | (node("work-bottom") | select(.size.px?) | .size.px) = 4
  # Spaces and Sessions are one block, and the Explorer takes its place.
  | node("spaces") |= {id: "sidebar-view", type: "stack", active: "spaces"} + (if .size then {size} else {} end) + (if .min then {min} else {} end)
      + {children: [del(.size, .min), {id: "files", type: "block", content: {mod: "workbench-files"}}]}
  # Keep panel choices separate from the stock layout.
  | tabs |= {id: "workbench-tabs", type: "row", resizable: false, size: .size, children: [
      (.size = {weight: 1} | .content.mod = "workbench-tabs" | .content.props.workbench = true),
      {id: "repo-tools", type: "block", size: {px: 92}, window_drag: true,
       content: {mod: "workbench-notes", props: {part: "tools"}}}
    ]}
  | margin |= {id: "rail", type: "block", size: edge, content: {mod: "workbench-notes", props: {part: "rail"}}}
  # Checks can stay open above any one panel in the stack.
  | (node("panel") | .children) |= [{id: "checks", type: "block", hidden: true, content: {mod: "workbench-checks"}}] + .
  | (node("panel") | .divider) = {width: 1, color: "border"}
  | (node("panel-body") | .active) = "changes"
  | (node("panel-body") | .children) |= (
      map(select(.id != "files") | if .id == "changes" then .content.mod = "workbench-changes" else . end)
      + [{id: "sharpen", type: "block", content: {mod: "workbench-sharpen"}},
         {id: "sources", type: "block", content: {mod: "workbench-sources"}},
         {id: "connections", type: "block", content: {mod: "workbench-connections"}}]
    )
  | (terminal | .floating) += [{id: "stickies", edge: "right", align: "start",
      content: {mod: "workbench-notes", props: {part: "stickies"}}}]
  | (terminal | .content.pane.header.content.mod) = "workbench-pane"
  | (.. | objects | select(has("terminal_padding")) | .terminal_padding) = [4, 4]
  | .terminal_padding = [4, 4]
  # The boundary of the bar cannot move, and the one of the sidebar can.
  | .children = [bar, ({id: "workbench-body", type: "row"} + (if .divider then {divider} else {} end) + {children: .children})]
  | .resizable = false | del(.divider)
  # The menu of a terminal asks before it stops a program. A menu of the user stays.
  | .terminal_menu = (if (.terminal_menu // "menu") == "menu" then "workbench-tabs" else .terminal_menu end)
  # Last, so that a handler for one kind of file goes first.
  | .link_handlers = ((.link_handlers // []) - ["workbench-editor"] + ["workbench-editor"])
end
