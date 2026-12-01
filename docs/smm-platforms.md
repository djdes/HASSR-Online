# SMM publication adapters

Server adapters live in `src/lib/smm/platform-*.server.ts`. They do not authorize a user, enforce editorial approval or own database transactions. The publishing service must do those checks first, then durably claim one delivery before invoking an adapter. Tests use injected HTTP mocks only. No account has been connected or sent a test post by this implementation.

## Connection configuration

Validate the submitted configuration with `platformConfigSchema`, encrypt with `encryptPlatformConfig`, and store only ciphertext. This reuses the repository AES-256-GCM convention and stable `INTEGRATION_KEY_SECRET` (minimum 16 characters, with existing auth-secret fallback). Key rotation requires migrating the stored ciphertext. Never return decrypted JSON or tokens to browsers, audit history, error logs or API responses. `platformConnectionSummary` returns account ID/platform only; `configured` means the ciphertext is readable, not that remote permissions have been verified.

VK input: `{platform:"vk",groupId:"123",accessToken:"…",apiVersion:"5.199"}`. Group ID is positive. Use a user access token with `wall` and `photos` permissions from an authorized application; the account must administer the target community and be allowed to publish. The photo endpoints require a user token in the official schema. Do not promise that any arbitrary community/service token can upload wall photos. `verifyVkConnection` reads `groups.getById` and checks posting/admin permission; publication may still fail if remote permissions change or anti-abuse limits apply. API version can be configured explicitly.

Instagram input: `{platform:"instagram",userId:"123",accessToken:"…",login:"instagram",apiVersion:"v27.0"}`. Requires a professional Business/Creator account. Instagram Login uses an Instagram User token with `instagram_business_basic` and `instagram_business_content_publish`. Facebook Login uses `login:"facebook"`, a Facebook Page token, a linked professional account and `instagram_basic`, `instagram_content_publish`, `pages_read_engagement`; business-role setups can require additional permissions. Complete any required Page Publishing Authorization/2FA and app access review. `verifyInstagramConnection` reads account identity and publishing quota without creating content. Token issuance/refresh remains an operator prerequisite; replace expired encrypted credentials through settings.

## Supported publication surface

| Capability | VK | Instagram |
| --- | --- | --- |
| Plain text | Yes, up to 16,384 characters | Caption only, up to 2,200 characters |
| Images | Up to 10 JPEG/PNG, conservative 20 MiB each; sum of dimensions <=14,000 and ratio <=20:1 | 1–10 JPEG, <=8 MiB each, ratio 4:5–1.91:1, width 320–1440 |
| Image delivery | Multipart upload, save wall photo, attach returned photo IDs | Public HTTPS URLs fetched by Meta, single image or carousel |
| Uploaded video/audio | Rejected by these adapters | Rejected by this adapter |
| Caption edit | `wall.getById` preserves attachments, then `wall.edit`; unsupported attachment types block edit | Open the native app |
| Delete | `wall.delete` | Open the native app |
| Polls, inline buttons, silent/pin/protect/disable-preview | Rejected | Rejected |

The dimensions passed to adapters must come from the server media decoder, not client declarations. JPEG/PNG signatures are additionally checked. Instagram public URLs must serve the same authorized JPEG bytes, without authentication, until Meta finishes fetching them. The integration owns signed public media URLs and their expiry. Private upload paths alone cannot be sent to Instagram. PNG branded images require an explicit JPEG conversion before Instagram delivery. Links intended as CTA belong in the plain caption/text; Instagram caption URLs do not become clickable buttons.

Adapters expose narrower media support than the full platform API. They never silently drop unsupported controls or convert a video into an image. Telegram/MAX media adapters remain separate.

## Durable delivery and retries

Integrated workspace additionally supports uploaded MP4 up to 24 MiB:
VK `video.save` → upload `video_file` without `wallpost` → persistent attachment
IDs → `video.get` readiness → `wall.post`; Instagram `REELS` or mixed carousel
containers. Child IDs and parent IDs persist before publishing, processing is
polled up to five times at minute intervals. An uncertain mutation never retries
blindly. See the [official VK upload example](https://github.com/VKCOM/vk-php-sdk/blob/master/README.md#53-uploading-video-files),
[official VK video schema](https://github.com/VKCOM/vk-api-schema/blob/master/video/methods.json)
and [Meta Reels guide](https://developers.facebook.com/documentation/instagram-platform/content-publishing#reels-posts).
Video codec/duration validation is also performed by the destination processing API;
the UI reports its errors, and no generated-video promise is made. VK video upload
requires the user token's `video` scope in addition to wall/photos.

Raw adapters reject inline buttons; the workspace bridge preserves CTAs as labeled
attributed short links in VK text. Instagram captions state explicitly that their
URL is not clickable. External preflight runs before scheduling. New uploads use
private storage outside public/, and Meta fetches a one-hour signed HTTPS URL.

VK: call `publishVkPost(config,draft,stableDeliveryKey)`, save `{messageId,url}`. The delivery key is hashed into a stable `guid`; it supplements the application's persistent delivery claim. Do not change the key on a network retry. API errors expose only numeric code; raw remote messages may contain credentials and are not logged.

Instagram: call `createInstagramContainer` only when publication is due. Persist the returned container ID **before** calling `publishInstagramContainer`. Each publish attempt reads `status_code`; `IN_PROGRESS` needs a later scheduler tick, about once per minute for at most five minutes. `ERROR`/`EXPIRED` require review. Containers expire after 24 hours. Never recreate a container automatically after an uncertain publish result. `PUBLISHED` blocks a second send; reconcile the remote published ID manually if the original response was lost. Mutating network failures have `PlatformApiError.uncertain=true` and require this same reconciliation. Store container IDs per delivery/channel and clear approval when content changes. Instagram has no request idempotency key supplied by this adapter.

Meta applies publishing/container quotas. Read quota responses and surface remote errors; local scheduling is no guarantee of acceptance. Current primary guide and carousel subsection give differing quota figures, so the adapter intentionally does not hard-code a daily entitlement. Ten carousel images is a conservative application cap even where the current API supports twenty.

## Link accessibility

`checkPostLinks(text,buttonUrl)` returns deduplicated `LinkCheckResult[]`; `checkHttpLink(url)` checks one address. Max 20 URLs, batches of four. Default per-link total deadline 8 seconds, maximum 15 seconds, four redirects (hard cap five), HEAD with GET/range fallback for 405/501. HTTP errors, DNS failure, timeouts and redirect loops all require review. Success means the server received 2xx headers, not that a human completed the page or every country can access it.

Only HTTP(S), standard ports, no embedded credentials. Literal and resolved private/local/special-use IPv4/IPv6 are rejected, including mapped IPv6, numeric/hex loopback encodings, documentation and multicast ranges. Every DNS answer must be public. The selected address is pinned in Node's request lookup with automatic family selection disabled; Host and TLS certificate verification keep the original hostname. Every redirect is revalidated and resolved anew. No cookies/proxy/automatic redirects, response buffering or token-bearing request headers. Header size and total duration are bounded; response streams are immediately destroyed after headers.

The integration must prevent scheduling/publishing on failed checks until an authorized user explicitly records an auditable override for transient remote failures. Unsafe URL/address errors must remain unconditionally blocked. Persist the checked content fingerprint and results; content edits invalidate approval and link evidence. Dependency injection exists for isolated tests, not as a product fallback.

## Primary API references (checked 2026-12-01)

- [VK official wall method schema](https://github.com/VKCOM/vk-api-schema/blob/master/wall/methods.json): wall publication/edit/delete and `guid`.
- [VK official photo method schema](https://github.com/VKCOM/vk-api-schema/blob/master/photos/methods.json): wall upload server and saved photo attachment IDs, token types.
- [VK wall photo upload guide](https://dev.vk.com/ru/api/upload/wall-photo): canonical guide; browser fetch was unavailable, so method details were verified against the official VKCOM schema instead. Conservative local image limits are an application policy.
- [Meta publishing guide](https://developers.facebook.com/documentation/instagram-platform/content-publishing): login requirements, public media, container creation/publishing/status and quotas.
- [Meta media endpoint](https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-user/media): image specifications and expiry.

The adapter modules themselves introduce no database/schema changes. The integration owner supplies encrypted settings storage and durable container/delivery fields and documents their additive rollout separately.
