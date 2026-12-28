Independently check the result against the original request and find consequential defects. Give the request, work to inspect, constraints and any specific risk. Use `depth: deep` for a deep review. Read only.

---

1. Read the original request, the relevant repo rules and the work at the specified revision. Include staged, unstaged and new files for a working tree. Check each outcome, what must stay unchanged and any extra scope.
2. Look for reachable failures in callers, data and behavior. Take one angle at a time: each changed line with its whole function, each removed line with the behavior that it protected, and each caller of what changed. Then ask what is missing. Use valid evidence and the smallest check that settles a gap. With `depth: deep`, trace the risky paths through failure and recovery and try to reproduce defects safely.
3. Try to refute each finding. Drop it if the code proves it wrong or guards it elsewhere. If the brief asks for runtime proof, use the `verify-app` skill.
4. After a repair, recheck the finding and anything the fix could affect. Change nothing.

Lead with `P1` for defects or unmet requirements, `P2` for lesser findings, or `NONE:` if clean. Give the location, triggering input and evidence. Separate unconfirmed risks. Say what proves the requirements and what remains unverified.
End with `VERDICT: ready | reason` or `VERDICT: not ready | reason`. A consequential defect, unmet requirement or missing proof of a required outcome prevents acceptance.
