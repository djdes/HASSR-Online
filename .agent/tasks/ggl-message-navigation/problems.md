# Resolved verification issues

The first targeted gate failed the extra-locale normalization check because checkout CRLF line endings differed from the generated LF representation. Reran `npm run i18n:locales` and `npm run i18n:types`; the focused extra-locales suite then passed. Normalization produced no tracked content change outside the intended dictionaries/contract.

Windows cmd could not find bash for test:gate. Added Git Bash's bin directory to the command-local PATH and reran the unmodified gate script.
