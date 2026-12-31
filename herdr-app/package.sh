#!/usr/bin/env bash
# The part of ../package.sh for the Herdr window: the layout and each file of each mod.
# Herdr loads a mod only from its own folder, so each mod gets a copy of the shared files that it needs, in shared/.
# The imports of a mod give its JS files, and scripts/ has the programs that it starts, so this names only the other ones.
package_app() {
  local emit=$1
  "$emit" herdr-app/layouts/workbench.jq bin/workbench.jq
  "$emit" herdr-app/themes/dark-2026.json herdr-app/themes/dark-2026.json
  "$emit" herdr-app/themes/light-2026.json herdr-app/themes/light-2026.json
  package_mod "$emit" spaces icons/LICENSE \
    icons/{activity,archive-restore,arrow-down-up,arrow-right,arrow-up,circle-arrow-down,circle-arrow-up,circle-check}.svg \
    icons/{circle-help,circle-stop,circle-x,clipboard-list,cloud-off,combine,copy,copy-minus,corner-down-right,corner-left-up,crosshair}.svg \
    icons/{ellipsis,external-link,eye,files-filled}.svg \
    icons/{folder,git-branch,git-branch-plus,git-commit,git-fork,git-pull-request,globe,history,hourglass,layers-filled}.svg \
    icons/{list,list-bold,list-filter,loader,message-square-warning,moon,panels-top-left,play,refresh-cw,rotate-ccw}.svg \
    icons/{scroll-text,server,square-pen,square-terminal,toast-warning,trash-2,triangle-alert,undo-2,user,users}.svg
  package_mod "$emit" start
  package_mod "$emit" finish
  package_mod "$emit" confirm LICENSE
  package_mod "$emit" git
  package_mod "$emit" notes sticky-note.svg \
    filled/{notes,open-artifacts,open-insights,panel-changes,panel-checks,panel-connections,panel-sharpen,panel-sources,talk,toggle-stickies}.svg
  package_mod "$emit" voice mic.svg
  package_mod "$emit" agents LICENSE
  package_mod "$emit" accounts
  package_mod "$emit" vitals
  package_mod "$emit" prompt-insights chart.svg
  package_mod "$emit" menu LICENSE
  package_mod "$emit" editor LICENSE
  package_mod "$emit" pane LICENSE
  package_mod "$emit" tabs LICENSE changes.svg
  package_mod "$emit" find
  package_mod "$emit" files LICENSE icons/LICENSE \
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
  package_mod "$emit" changes LICENSE
  package_mod "$emit" sharpen pencil.svg
  package_mod "$emit" sources
  package_mod "$emit" connections plug.svg logos/LICENSES.md \
    logos/{airtable,antigravity,asana,atlassian,aws,azure,brave,canva,chrome,claude,claude-code,clerk,clickup}.svg \
    logos/{cloudflare,codex,context7,convex,cursor,datadog,digitalocean,docker,dropbox,elasticsearch,elevenlabs,exa}.svg \
    logos/{expo,figma,firecrawl,gemini,git,github,gitlab,gmail,google,googlecalendar,googlecloud}.svg \
    logos/{googledocs,googledrive,googlesheets,googleslides,grafana,grok,hubspot,huggingface,intercom,kubernetes,linear}.svg \
    logos/{microsoft,mintlify,miro,mongodb,mysql,n8n,neon,netlify,nextdotjs,notion,obsidian,openai,paper,paypal,perplexity}.svg \
    logos/{planetscale,playwright,postgresql,posthog,prisma,pubmed,puppeteer,qdrant,railway,raycast,redis,render,resend,salesforce}.svg \
    logos/{sanity,sentry,shadcn,shopify,slack,sqlite,square,stripe,supabase,tavily,terraform,todoist,tradingview,trello,twilio,upstash,vercel,webflow,wix,zapier}.svg
  package_mod "$emit" checks checks.svg shared/LICENSE
  package_mod "$emit" artifacts artifacts.svg
}

package_mod() {
  local emit=$1 mod=$2 file src
  shift 2
  for file in mod.json $(package_imports "$mod") $(package_scripts "$mod") "$@"; do
    case $file in
      shared/*) src=herdr-app/$file ;;
      *) src=herdr-app/mods/$mod/$file ;;
    esac
    "$emit" "$src" "herdr-app/mods/workbench-$mod/$file"
  done
}

# The programs that a mod starts.
package_scripts() {
  local mod=${BASH_SOURCE[0]%/*}/mods/$1
  if [[ -d $mod/scripts ]]; then (cd "$mod" && find scripts -type f ! -name '.*' ! -path '*/__pycache__/*' | sort); fi
}

# The JS files of a mod: main.js, link.js if Herdr gives it the links of a terminal, and each file that they import, also
# through another one. A path that starts with shared/ is of a shared file.
package_imports() {
  local app=${BASH_SOURCE[0]%/*} start=main.js
  if [[ -f $app/mods/$1/link.js ]]; then start+=" link.js"; fi
  awk -v app="$app/" -v mod="mods/$1/" -v start="$start" 'BEGIN {
    count = split(start, files)
    for (at = 1; at <= count; at++) seen[files[at] = mod files[at]] = 1
    for (at = 1; at <= count; at++) {
      file = folder = files[at]
      sub(/[^\/]+$/, "", folder)
      print (index(file, mod) == 1 ? substr(file, length(mod) + 1) : file)
      while ((getline line < (app file)) > 0) while (match(line, /["\047]\.\.?\/[^"\047]+\.js["\047]/)) {
        path = folder substr(line, RSTART + 1, RLENGTH - 2)
        line = substr(line, RSTART + RLENGTH)
        gsub(/\/\.\//, "/", path)
        while (sub(/[^\/.][^\/]*\/\.\.\//, "", path)) continue
        if (!seen[path]++) files[++count] = path
      }
      close(app file)
    }
  }'
}

# Herdr loads each mod in isolation. Keep imports and re-exports inside it.
# With PROJECTS, a JSON string, the mods read the checkouts of that folder.
package_js() {
  PROJECTS="${PROJECTS:-\"\"}" awk '
    {gsub(/\.\.\/\.\.\/shared\//, "./shared/")}
    /^const PROJECTS = "";$/ {$0 = "const PROJECTS = " ENVIRON["PROJECTS"] ";"}
    {print}' "$1"
}
