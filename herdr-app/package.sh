#!/usr/bin/env bash
# Keep previews, installation and mod checks on the same explicit file list.
package_files() {
  # Bash 3.2 of macOS does not expand braces in a list after `local`.
  local emit=$1 file tab_files checks
  for file in workbench-{accounts,data,discovery,keys,render,sessions,shell,usage}.zsh \
    workbench-{agy,codex,insights,limits,recovery,setup,sharpen,sources}.py agent-stats.py; do
    "$emit" "workbench-cli/helpers/$file" "bin/$file"
  done
  for file in {demo,plan-work,sharpen-prompt,ship-check,triage,verify-app,verify-recipe,workbench}/{SKILL.md,agents/openai.yaml} \
    sharpen-prompt/{references/session.md,scripts/session.py} demo/scripts/visuals.py verify-recipe/scripts/recipe.py \
    plan-work/{references/epic.md,scripts/plan.py} workbench/{references/recovery.md,scripts/herd.py}; do
    "$emit" "skills/my-skills/$file" "skills/$file"
  done
  for file in worker reviewer limits; do "$emit" "roles/$file.md" "roles/$file.md"; done
  for file in {claude,codex,agy,grok}-{worker,reviewer}.md; do
    "$emit" "herdr-core/templates/$file" "config/herdr-core/templates/$file"
  done
  "$emit" herdr-app/layouts/workbench.jq bin/workbench.jq
  package_mod "$emit" repo-spaces model.js \
    {branch-name,closed,finish,focus,git-io,git-reads,git-state,git,github,insights,layout,live,menus,outline}.js \
    {panels,paths,place,popup,prs,removal,rows,search,sessions,start-data,status,viewport,worktree-run,worktree}.js \
    repo-agents/sidebar.js repo-files/last-terminal.js \
    icons/LICENSE icons/{activity,archive-restore,arrow-down-up,arrow-right,circle-arrow-down,circle-arrow-up}.svg \
    icons/{circle-check,circle-help,cloud-off,copy,corner-down-right,dot-blocked,dot-done,dot-idle,dot-unreported,dot-working}.svg \
    icons/{ellipsis,eye,folder,git-branch-plus,git-branch,history,list,loader,message-square-warning,moon}.svg \
    icons/{panels-top-left,refresh-cw,server,square-pen,square-terminal,toast-warning,trash-2,triangle-alert,undo-2,users}.svg
  package_mod "$emit" repo-start {actions,branches,finder,git,loading,model}.js \
    repo-spaces/{branch-name,github,insights,paths,place,popup,removal,search}.js
  package_mod "$emit" repo-finish model.js repo-spaces/{branch-name,popup}.js
  package_mod "$emit" repo-confirm model.js LICENSE repo-spaces/popup.js
  package_mod "$emit" repo-git model.js repo-spaces/{paths,popup}.js
  package_mod "$emit" repo-notes {copy,discovery,recent,stack,stickies}.js sticky-note.svg \
    repo-editor/{notes,open}.js repo-files/last-terminal.js repo-spaces/{insights,layout,panels,popup}.js repo-tabs/label.js
  package_mod "$emit" repo-agents LICENSE agents.js model.js sidebar.js repo-spaces/{focus,layout,live,paths,place,popup,status}.js
  package_mod "$emit" accounts model.js repo-spaces/{paths,popup}.js
  package_mod "$emit" vitals model.js repo-spaces/layout.js
  package_mod "$emit" prompt-insights {detail,metrics,patterns,reports,review-panel,review,ui,usage}.js chart.svg \
    accounts/model.js repo-spaces/{insights,paths,place,popup,search}.js
  package_mod "$emit" repo-menu LICENSE accounts/model.js repo-spaces/paths.js
  package_mod "$emit" repo-editor LICENSE {draft,notes,open,syntax}.js
  tab_files=(repo-tabs/files.js repo-editor/open.js repo-files/{icons,icons-data}.js)
  package_mod "$emit" repo-pane LICENSE "${tab_files[@]}"
  package_mod "$emit" repo-tabs LICENSE changes.svg label.js "${tab_files[@]}" \
    repo-agents/sidebar.js repo-spaces/{layout,panels}.js
  package_mod "$emit" repo-files LICENSE {icons,icons-data,last-terminal,refresh,tree}.js \
    repo-editor/open.js repo-spaces/{focus,layout,panels}.js icons/LICENSE \
    icons/{argdown,asm,audio,babel,bazel,bicep,bower,bsl,c-sharp,c,cake,cake_php,clock,clojure,code-climate}.svg \
    icons/{code-search,coffee,coldfusion,config,cpp,crystal,crystal_embedded,css,csv,cu,d,dart,db,default}.svg \
    icons/{docker,ejs,elixir,elixir_script,elm,eslint,ethereum,f-sharp,favicon,firebase,firefox,font,git}.svg \
    icons/{github,gitlab,go,go2,godot,gradle,grails,graphql,grunt,gulp,hacklang,haml,happenings,haskell}.svg \
    icons/{haxe,heroku,hex,html,html_erb,ignored,illustrator,image,info,ionic,jade,java,javascript,jenkins}.svg \
    icons/{jinja,json,julia,karma,kotlin,less,license,liquid,livescript,lock,lua,makefile,markdown,maven}.svg \
    icons/{mdo,mustache,nim,notebook,npm,npm_ignored,nunjucks,ocaml,odata,pddl,pdf,perl,photoshop,php}.svg \
    icons/{pipeline,plan,platformio,powershell,prisma,prolog,pug,puppet,purescript,python,r,react,reasonml}.svg \
    icons/{rescript,rollup,ruby,rust,salesforce,sass,sbt,scala,shell,slim,smarty,spring,stylelint,stylus}.svg \
    icons/{sublime,svelte,svg,swift,terraform,tex,todo,tsconfig,twig,typescript,vala,video,vite,vue,wasm}.svg \
    icons/{wat,webpack,wgt,windows,word,xls,xml,yarn,yml,zig,zip}.svg
  package_mod "$emit" repo-changes LICENSE repo-files/{last-terminal,refresh,tree}.js repo-spaces/{layout,panels}.js
  package_mod "$emit" repo-sharpen model.js picker.js pencil.svg repo-files/last-terminal.js repo-spaces/{layout,panels,paths}.js
  checks=(
    repo-checks/{checks,lines,parts,pr,prompts,read-pr,send,session,tree}.js
    repo-files/LICENSE repo-files/{last-terminal,refresh}.js
    repo-spaces/{git-state,github,layout,panels,paths,place,prs,search,viewport}.js
  )
  package_mod "$emit" repo-sources model.js layers.svg repo-checks/lines.js repo-editor/open.js repo-files/last-terminal.js \
    repo-spaces/{layout,panels,paths,viewport}.js
  package_mod "$emit" repo-checks checks.svg recipe.js "${checks[@]}"
  package_mod "$emit" repo-visuals {claims,diagram,lanes,map,pictures,proof,record,sets,steps,store,ui}.js \
    visuals.svg repo-spaces/popup.js "${checks[@]}"
}

package_mod() {
  local emit=$1 mod=$2 file src
  shift 2
  for file in mod.json main.js "$@"; do
    case $file in
      repo-*/* | accounts/*) src=$file; file=${file#*/} ;;
      *) src=$mod/$file ;;
    esac
    "$emit" "herdr-app/mods/$src" "herdr-app/mods/workbench-${mod#repo-}/$file"
  done
}

# Herdr loads each mod in isolation. Keep imports and re-exports inside it.
# With PROJECTS, a JSON string, the mods read the checkouts of that folder.
package_js() {
  sed -E 's@\.\./(repo-[a-z-]+|accounts)/@./@g' "$1" |
    PROJECTS="${PROJECTS:-\"\"}" awk '/^const PROJECTS = "";$/ {print "const PROJECTS = " ENVIRON["PROJECTS"] ";"; next} {print}'
}
