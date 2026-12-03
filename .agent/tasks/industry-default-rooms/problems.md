# Verification problems and resolution
- Initial dependency installation hit the repository Bash prepare script under Windows CMD after packages installed. Prisma client generated explicitly.
- First targeted run overlapped dependency installation; rerun after install reduced failures to locale normalization.
- Locale normalization check compared LF generator output with Windows CRLF files. Ran npm run i18n:locales; no content diff resulted.
- Fresh verification reruns are recorded in raw/.
