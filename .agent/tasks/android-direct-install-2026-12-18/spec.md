# Site APK direct installation — frozen before implementation

AC1. Site Android v1.3.2 build 9 registers a native updater and declares install permission. Store builds include neither. Legacy 1.3.1 keeps its existing download link.
AC2. One tap streams only the fixed GitHub HTTPS APK to private cache, reports progress, bounds sizes, verifies the expected digest, package, version, newer build and same signing certificate, then opens the system installer with a temporary read grant. Reject invalid files and prevent parallel starts.
AC3. Android 8+ can ask to allow this source, then continue on return. No silent install. Cancellation, permission refusal and errors allow retry. All current locales use translated messaging. Offline use and deferral remain intact.
AC4. Verify native tests, build variants, release checks, web typecheck and targeted gate. Exercise the mobile banner using a simulated bridge. Publish from master and verify the site release and download.
