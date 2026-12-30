#!/usr/bin/env bash
# The part of ../package.sh for the Herdr window: the layout and each file of each mod.
# Herdr loads a mod only from its own folder, so each mod gets a copy of the shared files that it needs.
package_app() {
  # Bash 3.2 of macOS does not expand braces in a list after `local`.
  local emit=$1 tab_files
  "$emit" herdr-app/layouts/workbench.jq bin/workbench.jq
  "$emit" herdr-app/themes/dark-2026.json herdr-app/themes/dark-2026.json
  "$emit" herdr-app/themes/light-2026.json herdr-app/themes/light-2026.json
  package_mod "$emit" spaces model.js \
    {bar,closed,drag,finish,finish-run,git,git-actions,git-commands,git-io,git-reads,host,idle,live-accounts,marks,menus,outline,rows}.js \
    {session-search,sessions,start-data,toasts,worktree,worktree-run}.js \
    shared/{branch-name,close,focus,fork,git-state,github,last-terminal,layout,live,panels,paths}.js \
    shared/{place,popup,prs,removal,runs,search,shortcut,sidebar,status,viewport,views}.js \
    icons/LICENSE icons/{activity,archive-restore,arrow-down-up,arrow-right,circle-arrow-down,circle-arrow-up}.svg \
    icons/{circle-check,circle-help,cloud-off,copy,copy-minus,corner-down-right,crosshair,dot-blocked,dot-done,dot-idle,dot-unreported,dot-working}.svg \
    icons/{ellipsis,eye,files-filled,folder,git-branch-plus,git-branch,git-commit,history,layers-filled,list,list-bold,list-filter}.svg \
    icons/{loader,message-square-warning,moon}.svg \
    icons/{panels-top-left,refresh-cw,server,square-pen,square-terminal,toast-warning,trash-2,triangle-alert,undo-2,users}.svg
  package_mod "$emit" start {actions,branches,finder,git,loading,model,rows}.js \
    shared/{accounts,branch-name,github,insights,live,paths,place,popup,removal,runs,search}.js
  package_mod "$emit" finish model.js shared/{branch-name,message,popup}.js
  package_mod "$emit" confirm model.js LICENSE shared/popup.js
  package_mod "$emit" git model.js shared/{paths,popup}.js
  package_mod "$emit" notes {quick,recent,stack,stickies}.js sticky-note.svg \
    filled/{notes,open-artifacts,open-insights,panel-checks,panel-connections,panel-sharpen,panel-sources,talk,toggle-stickies}.svg \
    shared/{artifact-pane,close,focus,fork,insights,label,last-terminal,layout,notes,open,panels,paths,place,popup,reveal,search}.js \
    shared/{sharpen-model,sharpen-source,shortcut,sidebar,target,views,voice}.js
  package_mod "$emit" voice mic.svg shared/{focus,last-terminal,look,paths,shortcut,voice}.js
  package_mod "$emit" agents LICENSE {agents,menu,model}.js \
    shared/{close,focus,fork,layout,live,paths,place,popup,popup-menu,runs,search,shortcut,status}.js
  package_mod "$emit" accounts model.js shared/{accounts,paths,popup}.js
  package_mod "$emit" vitals {dialog,model,processes}.js shared/{filter,layout,lines,popup,viewport}.js
  package_mod "$emit" prompt-insights {detail,metrics,patterns,reports,review-panel,review,ui,usage}.js chart.svg \
    shared/{accounts,insights,paths,place,popup,search}.js
  package_mod "$emit" menu LICENSE shared/{accounts,paths,shortcut}.js
  package_mod "$emit" editor LICENSE {draft,link,syntax}.js shared/{notes,open}.js
  tab_files=(shared/{icons,icons-data,open}.js)
  package_mod "$emit" pane LICENSE "${tab_files[@]}"
  package_mod "$emit" tabs LICENSE changes.svg {actions,files,history,keys,menu,tip}.js "${tab_files[@]}" \
    shared/{close,label,layout,live,panels,paths,place,popup,popup-menu,reveal,runs,shortcut,sidebar,views}.js
  package_mod "$emit" find {model,ripgrep}.js "${tab_files[@]}" shared/{label,last-terminal,popup}.js
  package_mod "$emit" files LICENSE {live-edits,menu,name,project,tree,work}.js \
    shared/{close,filter,focus,git-letters,git-state,icons,icons-data,last-terminal,layout,lines,live,look,open,panels}.js \
    shared/{paths,place,popup,popup-menu,record,refresh,reveal,runs,search,shortcut,sidebar,status,viewport,views}.js \
    icons/LICENSE \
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
  package_mod "$emit" changes LICENSE {ask,branch,diff,diff-tab,git,history,menu,patch,pull,repos}.js \
    shared/{focus,git-letters,git-state,github,last-terminal,layout,message,open,panels,paths,popup,popup-menu,pr,prs,read-pr,refresh,shortcut}.js
  package_mod "$emit" sharpen {model,picker}.js pencil.svg \
    shared/{filter,last-terminal,layout,lines,look,message,panels,paths,place,search,sharpen-model,sharpen-source,target,viewport}.js
  package_mod "$emit" sources {model,recipe}.js layers.svg shared/{filter,last-terminal,layout,lines,look,open,panels,paths,viewport}.js
  package_mod "$emit" connections {brands,form,model,page,parts,table,text-width}.js plug.svg \
    shared/{filter,last-terminal,layout,lines,open,panels,paths,record,viewport}.js \
    logos/LICENSES.md \
    logos/{airtable,antigravity,asana,atlassian,aws,azure,brave,canva,chrome,claude,claude-code,clerk,clickup}.svg \
    logos/{cloudflare,codex,context7,convex,cursor,datadog,digitalocean,docker,dropbox,elasticsearch,elevenlabs,exa}.svg \
    logos/{expo,figma,firecrawl,gemini,git,github,gitlab,gmail,google,googlecalendar,googlecloud}.svg \
    logos/{googledocs,googledrive,googlesheets,googleslides,grafana,grok,hubspot,huggingface,intercom,kubernetes,linear}.svg \
    logos/{microsoft,mintlify,miro,mongodb,mysql,n8n,neon,netlify,nextdotjs,notion,obsidian,openai,paper,paypal,perplexity}.svg \
    logos/{planetscale,playwright,postgresql,posthog,prisma,pubmed,puppeteer,qdrant,railway,raycast,redis,render,resend,salesforce}.svg \
    logos/{sanity,sentry,shadcn,shopify,slack,sqlite,square,stripe,supabase,tavily,terraform,todoist,tradingview,trello,twilio,upstash,vercel,webflow,wix,zapier}.svg
  package_mod "$emit" checks {report,text}.js checks.svg shared/LICENSE \
    shared/{checkout-tree,last-terminal,layout,lines,look,open,panels,paths,place,record,refresh,saved-sets,search,session,target,viewport}.js
  package_mod "$emit" artifacts {drawing,store}.js artifacts.svg \
    shared/{artifact-pane,checkout-tree,last-terminal,layout,open,panels,paths,place,popup-menu,record,refresh,saved-sets,search,session,shortcut,target}.js
}

package_mod() {
  local emit=$1 mod=$2 file src
  shift 2
  for file in mod.json main.js "$@"; do
    case $file in
      shared/*) src=herdr-app/$file ;;
      *) src=herdr-app/mods/$mod/$file ;;
    esac
    "$emit" "$src" "herdr-app/mods/workbench-$mod/${file#shared/}"
  done
}

# Herdr loads each mod in isolation. Keep imports and re-exports inside it.
# With PROJECTS, a JSON string, the mods read the checkouts of that folder.
package_js() {
  PROJECTS="${PROJECTS:-\"\"}" awk '
    {gsub(/\.\.\/\.\.\/shared\//, "./")}
    /^const PROJECTS = "";$/ {$0 = "const PROJECTS = " ENVIRON["PROJECTS"] ";"}
    {print}' "$1"
}
