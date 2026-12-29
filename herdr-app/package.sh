#!/usr/bin/env bash
# Keep previews, installation and mod checks on the same explicit file list.
package_files() {
  # Bash 3.2 of macOS does not expand braces in a list after `local`.
  local emit=$1 file tab_files checks
  for file in workbench-{accounts,data,discovery,keys,render,sessions,shell,usage}.zsh \
    workbench-{agy,codex,handoff,insights,limits,mcp,recovery,setup,sharpen,sources}.py agent-stats.py; do
    "$emit" "workbench-cli/helpers/$file" "bin/$file"
  done
  "$emit" workbench-cli/helpers/workbench-editor bin/workbench-editor
  for file in {demo,plan-work,sharpen-prompt,ship-check,triage,verify-app,verify-recipe,workbench}/{SKILL.md,agents/openai.yaml} \
    sharpen-prompt/{references/session.md,scripts/session.py} demo/scripts/visuals.py verify-recipe/scripts/recipe.py \
    plan-work/{references/epic.md,scripts/plan.py} workbench/{references/recovery.md,scripts/herd.py}; do
    "$emit" "skills/$file" "skills/$file"
  done
  for file in worker reviewer limits; do "$emit" "roles/$file.md" "roles/$file.md"; done
  for file in {claude,codex,agy,grok}-{worker,reviewer}.md; do
    "$emit" "herdr-core/templates/$file" "config/herdr-core/templates/$file"
  done
  "$emit" herdr-app/layouts/workbench.jq bin/workbench.jq
  package_mod "$emit" repo-spaces model.js \
    {closed,finish,git,git-io,git-reads,idle,menus,outline,rows,sessions,start-data,worktree,worktree-run}.js \
    shared/{branch-name,close,focus,fork,git-state,github,last-terminal,layout,live,panels,paths}.js \
    shared/{place,popup,prs,removal,search,sidebar,status,viewport}.js \
    icons/LICENSE icons/{activity,archive-restore,arrow-down-up,arrow-right,circle-arrow-down,circle-arrow-up}.svg \
    icons/{circle-check,circle-help,cloud-off,copy,corner-down-right,dot-blocked,dot-done,dot-idle,dot-unreported,dot-working}.svg \
    icons/{ellipsis,eye,folder,git-branch-plus,git-branch,history,list,loader,message-square-warning,moon}.svg \
    icons/{panels-top-left,refresh-cw,server,square-pen,square-terminal,toast-warning,trash-2,triangle-alert,undo-2,users}.svg
  package_mod "$emit" repo-start {actions,branches,finder,git,loading,model}.js \
    shared/{branch-name,github,insights,paths,place,popup,removal,search}.js
  package_mod "$emit" repo-finish model.js shared/{branch-name,message,popup}.js
  package_mod "$emit" repo-confirm model.js LICENSE shared/popup.js
  package_mod "$emit" repo-git model.js shared/{paths,popup}.js
  package_mod "$emit" repo-notes {discovery,quick,recent,stack,stickies}.js {sticky-note,wand-sparkles}.svg \
    shared/{fork,insights,label,last-terminal,layout,notes,open,panels,paths,place,popup,search,sharpen-model,sharpen-source,target}.js
  package_mod "$emit" repo-agents LICENSE {agents,menu,model}.js \
    shared/{close,focus,fork,layout,live,paths,place,popup,popup-menu,search,shortcut,sidebar,status}.js
  package_mod "$emit" accounts shared/{accounts,paths,popup}.js
  package_mod "$emit" vitals {dialog,model,processes}.js shared/{filter,layout,lines,popup,viewport}.js
  package_mod "$emit" prompt-insights {detail,metrics,patterns,reports,review-panel,review,ui,usage}.js chart.svg \
    shared/{accounts,insights,paths,place,popup,search}.js
  package_mod "$emit" repo-menu LICENSE shared/{accounts,paths,shortcut}.js
  package_mod "$emit" repo-editor LICENSE {draft,link,syntax}.js shared/{notes,open}.js
  tab_files=(shared/{files,icons,icons-data,open}.js)
  package_mod "$emit" repo-pane LICENSE "${tab_files[@]}" shared/close.js
  package_mod "$emit" repo-tabs LICENSE changes.svg {actions,history,keys,menu}.js "${tab_files[@]}" \
    shared/{close,label,layout,panels,popup,popup-menu,reveal,shortcut,sidebar}.js
  package_mod "$emit" repo-find {model,ripgrep}.js "${tab_files[@]}" shared/{label,last-terminal,popup}.js
  package_mod "$emit" repo-files LICENSE {menu,name,work}.js \
    shared/{close,filter,focus,icons,icons-data,last-terminal,layout,lines,open,panels,popup,popup-menu}.js \
    shared/{refresh,reveal,shortcut,tree,viewport}.js \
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
  package_mod "$emit" repo-changes LICENSE {ask,diff,diff-tab,git,history,patch}.js \
    shared/{focus,git-state,github,last-terminal,layout,message,open,panels,prs,refresh,tree}.js
  package_mod "$emit" repo-sharpen picker.js pencil.svg \
    shared/{last-terminal,layout,message,panels,paths,place,search,sharpen-model,sharpen-source,target}.js
  package_mod "$emit" repo-sources model.js layers.svg shared/{filter,last-terminal,layout,lines,open,panels,paths,viewport}.js
  package_mod "$emit" repo-connections {brands,form,model,page,parts,table}.js plug.svg \
    shared/{checks,filter,last-terminal,layout,lines,open,panels,paths,viewport}.js \
    logos/LICENSES.md \
    logos/{airtable,antigravity,asana,atlassian,aws,azure,brave,canva,chrome,claude,claude-code,clerk,clickup}.svg \
    logos/{cloudflare,codex,context7,convex,cursor,datadog,digitalocean,docker,dropbox,elasticsearch,elevenlabs,exa}.svg \
    logos/{expo,figma,firecrawl,gemini,git,github,gitlab,gmail,google,googlecalendar,googlecloud}.svg \
    logos/{googledocs,googledrive,googlesheets,googleslides,grafana,grok,hubspot,huggingface,intercom,kubernetes,linear}.svg \
    logos/{microsoft,mintlify,miro,mongodb,mysql,n8n,neon,netlify,nextdotjs,notion,obsidian,openai,paper,paypal,perplexity}.svg \
    logos/{planetscale,playwright,postgresql,posthog,prisma,pubmed,puppeteer,qdrant,railway,raycast,redis,render,resend,salesforce}.svg \
    logos/{sanity,sentry,shadcn,shopify,slack,sqlite,square,stripe,supabase,tavily,terraform,todoist,tradingview,trello,twilio,upstash,vercel,webflow,wix,zapier}.svg
  checks=(
    shared/{checkout-tree,checks,filter,git-state,github,last-terminal,layout,lines,open,panels,parts,paths}.js
    shared/{place,pr,prompts,prs,read-pr,refresh,search,send,session,target,viewport}.js shared/LICENSE
  )
  package_mod "$emit" repo-checks checks.svg recipe.js "${checks[@]}"
  package_mod "$emit" repo-visuals {claims,diagram,lanes,map,pictures,proof,record,sets,steps,store,ui}.js \
    visuals.svg shared/popup.js "${checks[@]}"
}

package_mod() {
  local emit=$1 mod=$2 file src
  shift 2
  for file in mod.json main.js "$@"; do
    case $file in
      shared/*) src=herdr-app/$file ;;
      *) src=herdr-app/mods/$mod/$file ;;
    esac
    "$emit" "$src" "herdr-app/mods/workbench-${mod#repo-}/${file#shared/}"
  done
}

# Herdr loads each mod in isolation. Keep imports and re-exports inside it.
# With PROJECTS, a JSON string, the mods read the checkouts of that folder.
package_js() {
  sed -E 's@\.\./\.\./shared/@./@g' "$1" |
    PROJECTS="${PROJECTS:-\"\"}" awk '/^const PROJECTS = "";$/ {print "const PROJECTS = " ENVIRON["PROJECTS"] ";"; next} {print}'
}
