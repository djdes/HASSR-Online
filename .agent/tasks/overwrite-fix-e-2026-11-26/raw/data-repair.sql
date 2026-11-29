-- Ремонт данных на проде после группы E (2026-11-26). Код этого PR ничего
-- в базе не меняет; запускает родительская сессия, сначала SELECT-проверки,
-- с бэкапом затронутых таблиц.

-------------------------------------------------------------------------------
-- E3. Отметки «Ознакомлен» с документами базы знаний, потерянные из-за
-- переименования (версия = updatedAt документа). Переносим последнюю отметку
-- каждого сотрудника на текущую версию — только если после неё содержимое не
-- правили (в журнале аудита нет text-doc-edit / text-doc-replace по документу;
-- до PR диалог текста всегда писал textChanged=true, поэтому любой такой
-- журнал исключает документ — осторожно).
-------------------------------------------------------------------------------
WITH cur AS (
  SELECT d.id, d."organizationId", 'knowledge:' || d.id AS doc_key,
         to_char(d."updatedAt", 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS version
  FROM "KnowledgeDocument" d
  WHERE d.kind IS NULL AND d.folder IS NULL
),
stale AS (
  SELECT DISTINCT ON (a."organizationId", a."docKey", a."userId")
         a.*, cur.version AS cur_version
  FROM "PpkAcknowledgement" a
  JOIN cur ON cur.doc_key = a."docKey" AND cur."organizationId" = a."organizationId"
  WHERE a.version <> cur.version
    AND NOT EXISTS (
      SELECT 1 FROM "AuditLog" l
      WHERE l."organizationId" = a."organizationId"
        AND l."entityId" = cur.id
        AND l.action IN ('production-control.text-doc-edit', 'production-control.text-doc-replace')
        AND l."createdAt" >= (a.version::timestamptz AT TIME ZONE 'UTC')
    )
  ORDER BY a."organizationId", a."docKey", a."userId", a."acknowledgedAt" DESC
)
SELECT "organizationId", "docKey", count(*) AS users_to_restore
FROM stale GROUP BY 1, 2 ORDER BY 3 DESC;

-- После проверки — тот же WITH и:
-- INSERT INTO "PpkAcknowledgement"
--   (id, "organizationId", "docKey", version, "userId", "acknowledgedAt", method, signature, "collectedById")
-- SELECT 'ackfix' || substr(md5(id || cur_version), 1, 19), "organizationId", "docKey", cur_version,
--        "userId", "acknowledgedAt", method, signature, "collectedById"
-- FROM stale
-- ON CONFLICT ("organizationId", "docKey", version, "userId") DO NOTHING;

-------------------------------------------------------------------------------
-- E6. Архивные сотрудники, оставшиеся (или вернувшиеся) в ответственных.
-------------------------------------------------------------------------------
SELECT 'org' AS place, o.id AS row_id, o.id AS org_id, j.key AS journal, s.key AS slot, u.id AS user_id, u.name
FROM "Organization" o
CROSS JOIN LATERAL jsonb_each(CASE WHEN jsonb_typeof(o."journalResponsibleUsersJson") = 'object'
                                   THEN o."journalResponsibleUsersJson" ELSE '{}'::jsonb END) j
CROSS JOIN LATERAL jsonb_each(CASE WHEN jsonb_typeof(j.value) = 'object' THEN j.value ELSE '{}'::jsonb END) s
JOIN "User" u ON u.id = s.value #>> '{}'
WHERE u."archivedAt" IS NOT NULL
UNION ALL
SELECT 'building', b.id, b."organizationId", j.key, s.key, u.id, u.name
FROM "Building" b
CROSS JOIN LATERAL jsonb_each(CASE WHEN jsonb_typeof(b."journalResponsibleUsersJson") = 'object'
                                   THEN b."journalResponsibleUsersJson" ELSE '{}'::jsonb END) j
CROSS JOIN LATERAL jsonb_each(CASE WHEN jsonb_typeof(j.value) = 'object' THEN j.value ELSE '{}'::jsonb END) s
JOIN "User" u ON u.id = s.value #>> '{}'
WHERE u."archivedAt" IS NOT NULL;

-- Ремонт по каждой найденной строке (слот → null), затем «Пересинхронизировать»
-- ответственных этой организации, чтобы документы тоже обновились:
-- UPDATE "Organization" SET "journalResponsibleUsersJson" =
--   jsonb_set("journalResponsibleUsersJson", ARRAY[:journal, :slot], 'null'::jsonb) WHERE id = :row_id;
-- UPDATE "Building" SET "journalResponsibleUsersJson" =
--   jsonb_set("journalResponsibleUsersJson", ARRAY[:journal, :slot], 'null'::jsonb) WHERE id = :row_id;

-------------------------------------------------------------------------------
-- E5. Импорты сотрудников в режиме «обновить» — кандидаты на стёртые выходные
-- (какие именно сотрудники, аудит не пишет; сверять с бэкапом).
-------------------------------------------------------------------------------
SELECT "organizationId", "createdAt", details
FROM "AuditLog"
WHERE action = 'staff.excel-import'
  AND details->>'mode' = 'update'
  AND COALESCE((details->>'updated')::int, 0) > 0
ORDER BY "createdAt" DESC;
