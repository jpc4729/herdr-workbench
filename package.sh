#!/usr/bin/env bash
# Every file of the repo that an installation gets. The installer, its preview, the tests and the
# run-herdr-app skill use this list. A file that is not in it is not installed.
source "${BASH_SOURCE[0]%/*}/herdr-app/package.sh"

# Calls $1 with each file, as its path in the repo and its path in the Workbench root.
package_files() {
  local emit=$1 file
  for file in workbench scratch; do "$emit" "bin/$file" "bin/$file"; done
  for file in workbench-{accounts,data,discovery,keys,render,sessions,shell,usage}.zsh \
    workbench-{agy,codex,handoff,insights,limits,mcp,recovery,sets,setup,sharpen,sources}.py agent-stats.py workbench-voice.{py,swift} workbench-editor workbench-statusline; do
    "$emit" "workbench-cli/helpers/$file" "bin/$file"
  done
  for file in AGENTS.md {artifact,dev-sandbox,plan-work,report-checks,sharpen-prompt,ship-check,triage,verify-app,verify-recipe,workbench}/{SKILL.md,agents/openai.yaml} \
    sharpen-prompt/{references/session.md,scripts/session.py} artifact/scripts/{artifact.css,artifact.py,snapshot.js} report-checks/scripts/checks.py verify-recipe/scripts/recipe.py \
    plan-work/{references/epic.md,scripts/plan.py} workbench/{references/{recovery,runs}.md,scripts/herd.py}; do
    "$emit" "skills/$file" "skills/$file"
  done
  "$emit" rules/flow.md rules/flow.md
  for file in {claude,agy}/{dark,light}-2026.json codex/{dark,light}-2026.tmTheme LICENSE-VSCode.txt; do
    "$emit" "workbench-cli/themes/$file" "themes/$file"
  done
  for file in worker reviewer limits; do "$emit" "roles/$file.md" "roles/$file.md"; done
  for file in {claude,codex,agy,grok}-{worker,reviewer}.md; do
    "$emit" "herdr-core/templates/$file" "config/herdr-core/templates/$file"
  done
  package_app "$emit"
  "$emit" LICENSE LICENSE
  "$emit" workbench-cli/assets/LICENSE-LobeHub.txt LICENSE-LobeHub.txt
}
