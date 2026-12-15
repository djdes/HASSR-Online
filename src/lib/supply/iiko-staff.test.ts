import assert from "node:assert/strict";
import test from "node:test";

import { parseEmployees, parseRoles } from "./iiko";
import { iikoEmployeesToHr } from "./iiko-staff";

const EMPLOYEES_XML = `<?xml version="1.0" encoding="UTF-8"?>
<employees>
  <employee>
    <id>e-1</id><code>1</code><name>Иванова Мария</name>
    <lastName>Иванова</lastName><firstName>Мария</firstName><middleName>Петровна</middleName>
    <mainRoleId>r-cook</mainRoleId><mainRoleCode>COOK</mainRoleCode>
    <cellPhone>8 (985) 123-45-67</cellPhone><hireDate>2025-03-01T00:00:00</hireDate>
    <deleted>false</deleted><supplier>false</supplier><employee>true</employee><client>false</client>
  </employee>
  <employee>
    <id>e-2</id><name>Петров Пётр</name><mainRoleCode>WAIT</mainRoleCode>
    <phone>не помню</phone><deleted>true</deleted><employee>true</employee>
  </employee>
  <employee><id>e-3</id><name>admin</name><deleted>false</deleted><employee>true</employee></employee>
  <employee><id>e-4</id><name>ООО Ромашка</name><mainRoleId>r-cook</mainRoleId><supplier>true</supplier><employee>false</employee></employee>
</employees>`;

const ROLES_XML = `<?xml version="1.0" encoding="UTF-8"?>
<employeeRoles>
  <role><id>r-cook</id><code>COOK</code><name>Повар горячего цеха</name><deleted>false</deleted></role>
  <role><id>r-wait</id><code>WAIT</code><name>Официант</name><deleted>false</deleted></role>
</employeeRoles>`;

test("parseEmployees: ФИО из частей, телефон, приём, удалён, не сотрудник", () => {
  const list = parseEmployees(EMPLOYEES_XML);
  assert.equal(list.length, 4);
  assert.deepEqual(list[0], {
    id: "e-1",
    name: "Иванова Мария Петровна",
    mainRoleId: "r-cook",
    mainRoleCode: "COOK",
    phone: "8 (985) 123-45-67",
    hireDate: "2025-03-01",
    deleted: false,
    notStaff: false,
  });
  assert.equal(list[1].deleted, true);
  assert.equal(list[1].name, "Петров Пётр");
  assert.equal(list[3].notStaff, true);
});

test("parseRoles: должности iiko", () => {
  assert.deepEqual(parseRoles(ROLES_XML), [
    { id: "r-cook", code: "COOK", name: "Повар горячего цеха", deleted: false },
    { id: "r-wait", code: "WAIT", name: "Официант", deleted: false },
  ]);
});

test("iikoEmployeesToHr: должность по синонимам, служебные и поставщики пропущены", () => {
  const result = iikoEmployeesToHr(parseEmployees(EMPLOYEES_XML), parseRoles(ROLES_XML), [{ id: "p-1", name: "Повар" }]);
  assert.equal(result.skipped, 2);
  assert.deepEqual(result.unmatchedRoles, ["Официант"]);
  assert.deepEqual(result.employees, [
    {
      externalId: "iiko:e-1",
      fullName: "Иванова Мария Петровна",
      position: "Повар",
      hiredAt: "2025-03-01",
      dismissedAt: null,
      archived: false,
      phone: "+79851234567",
    },
    {
      externalId: "iiko:e-2",
      fullName: "Петров Пётр",
      position: "Официант",
      hiredAt: null,
      dismissedAt: null,
      archived: true,
      phone: null,
    },
  ]);
});
