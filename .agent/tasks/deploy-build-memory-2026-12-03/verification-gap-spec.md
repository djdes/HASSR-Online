# Deployment PR verification gap — frozen supplement

PR #417 has no matching automatic CI: existing path filters exclude deploy.yml and deployment documentation. To satisfy the green-PR release rule, run the existing deployment regression suites on changes to deployment workflow/scripts or those suites. Do not trigger a full application test run or deployment from the feature branch.

- VC1: A pull-request-only, read-only workflow executes the existing deployment memory and shell integration tests on Linux.
- VC2: The existing memory floor regression rejects the empirically failing 12 GB production limit by requiring at least 16 GB. Existing rollback/startup checks remain intact.
- VC3: Current local verification and the PR check pass before merging.
