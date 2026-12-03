# Frozen correction scope

CI run 47093959245 passed typecheck and 8130 tests, but failed borderless freshness after the PR merge ref picked up new source files from master. A header source-file count must not invalidate CSS when no generated style changes.

- CSS1: Remove source-file counts from generated CSS comments, retaining colour/rule counts and strict full-output freshness comparison. Keep informative CLI counts.
- CSS2: In an isolated fixture, both generators must accept adding an unrelated source file and reject adding a new relevant colour without regeneration.
- CSS3: Merge current master, regenerate CSS with repo commands, rerun typecheck and targeted gate. Do not change baselines or disable checks.
