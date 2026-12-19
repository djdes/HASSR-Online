import assert from "node:assert/strict";
import test from "node:test";
import { PUBLIC_API_TOOLS, findTool, toolsFor } from "./index";
import { toolInputJsonSchema } from "./types";

const ORDER = ["get_context", "list_journals", "get_journal_document", "fill_journal_cells", "list_employees", "add_employee"];

test("имена уникальны, в snake_case, порядок фиксирован", () => {
  const names = PUBLIC_API_TOOLS.map((t) => t.name);
  assert.deepEqual(names, ORDER);
  for (const name of names) assert.match(name, /^[a-z]+(_[a-z]+)*$/);
  assert.equal(findTool("list_journals")?.name, "list_journals");
  assert.equal(findTool("nope"), undefined);
});

test("у каждого инструмента inputSchema — объект без $schema", () => {
  for (const tool of PUBLIC_API_TOOLS) {
    const schema = toolInputJsonSchema(tool);
    assert.equal(schema.type, "object", tool.name);
    assert.equal("$schema" in schema, false, tool.name);
  }
});

test("пары rest.method + rest.path уникальны", () => {
  const keys = PUBLIC_API_TOOLS.map((t) => `${t.rest.method} ${t.rest.path}`);
  assert.equal(new Set(keys).size, keys.length);
});

test("запись — только у fill_journal_cells и add_employee", () => {
  assert.deepEqual(
    PUBLIC_API_TOOLS.filter((t) => t.access === "write").map((t) => t.name),
    ["fill_journal_cells", "add_employee"]
  );
});

test("toolsFor: read — без инструментов записи, write руководителя — все шесть, сотрудника — без add_employee", () => {
  assert.deepEqual(toolsFor({ access: "read", canManage: true }).map((t) => t.name), ["get_context", "list_journals", "get_journal_document", "list_employees"]);
  assert.equal(toolsFor({ access: "write", canManage: true }).length, 6);
  assert.deepEqual(
    toolsFor({ access: "write", canManage: false }).map((t) => t.name),
    ["get_context", "list_journals", "get_journal_document", "fill_journal_cells", "list_employees"]
  );
  assert.equal(findTool("add_employee")?.audience, "management");
});

test("схема fill_journal_cells содержит описание поля documentId", () => {
  const schema = toolInputJsonSchema(findTool("fill_journal_cells")!) as { properties: Record<string, { description?: string }> };
  assert.ok(schema.properties.documentId.description);
  assert.ok((findTool("fill_journal_cells")!.description ?? "").length > 20);
});

test("add_employee: наблюдатель и контроль-группа → 403 «только смотрите» до любых запросов к базе", async () => {
  const { STAFF_TARGET_ERRORS } = await import("@/lib/staff-target-guard");
  const { addEmployeeTool } = await import("./staff-tools");
  for (const permissionPreset of ["observer", "control_group"]) {
    const res = await addEmployeeTool.handler(
      { fullName: "Иванова Анна", jobPositionId: "position-1" },
      {
        keyId: "key1",
        keyName: "Ассистент",
        access: "write",
        via: "mcp",
        orgId: "org1",
        orgName: "Кафе",
        timezone: "Europe/Moscow",
        // Старая роль руководителя не открывает найм: «Роль» только смотрит.
        actor: {
          id: "u1",
          role: "manager",
          isRoot: false,
          name: "Анна",
          permissionPreset,
          homeRole: "manager",
          readOnly: true,
          managesWorkspace: false,
          admin: false,
        },
        canManage: true,
        locale: "ru",
        baseUrl: "https://wesetup.ru",
      }
    );
    assert.deepEqual(res, { ok: false, status: 403, error: STAFF_TARGET_ERRORS.read_only }, permissionPreset);
  }
});
