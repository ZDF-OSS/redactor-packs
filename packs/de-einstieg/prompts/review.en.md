Please review the changes in this project. Focus: **{{schwerpunkt}}**.

Read first, change nothing. Work through these four axes in a fixed order:

1. **Correctness.** Does the code do what it claims? For every finding, name a concrete input that goes wrong.
2. **Security.** Credentials in code, unvalidated input, permissions that are too broad, errors that talk to the outside.
3. **Failure paths.** What happens when the call fails, the file is missing, the response is empty?
4. **Maintainability.** Only where it endangers one of the first three axes — style points are not of interest here.

For every finding: file and line, the impact in one sentence, then the suggestion. Order by impact, not by the order you found them.

If you find nothing worth reporting, say so. An invented objection is worse than none.
