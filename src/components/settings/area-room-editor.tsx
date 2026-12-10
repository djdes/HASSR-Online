"use client";

import { createContext, useContext, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { RoomEditorDialog, type RoomEditorInitial } from "@/components/cleaning/room-editor-dialog";
import { AreaDialog, type AreaCreatedRoom } from "@/components/settings/area-dialog";
import { roomEditorInitial, type BuildingRoom } from "@/app/(dashboard)/settings/buildings/buildings-client";
import { countRoomsPerUser, toUserIdList } from "@/lib/cleaning-room-responsibles";
import type { RoomResponsibleUser } from "@/lib/room-responsible-candidates";

type AreaRoomEditor = { openRoom: (room: BuildingRoom) => void };

const AreaRoomEditorContext = createContext<AreaRoomEditor | null>(null);

/**
 * Страница «Цеха» (владелец, 2026-12-09: «в объектах цеха и помещения
 * настраиваются, а в помещениях нет»): у цеха с помещением в объекте карандаш
 * открывает то же полное окно помещения, что «Настроить» на странице объекта
 * (`RoomEditorDialog`: название, вид, уборка, ответственные, климат). Новый
 * цех — сразу в это окно. Одно окно на страницу, его держит этот провайдер.
 */
export function AreaRoomEditorProvider({
  users,
  rooms,
  buildings = [],
  children,
}: {
  /** Объекты, куда можно перенести помещение (в правах руководителя). */
  buildings?: Array<{ id: string; name: string }>;
  /** Сотрудники для «Кто убирает / Кто проверяет / Кто заполняет». */
  users: RoomResponsibleUser[];
  /** Помещения организации — подсказка нагрузки уборщиков в окне. */
  rooms: Array<{ id: string; cleanerUserIds: unknown; verifierUserIds: unknown }>;
  children: ReactNode;
}) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const [editorRoom, setEditorRoom] = useState<RoomEditorInitial | null>(null);
  const [editorBuildingId, setEditorBuildingId] = useState<string | null>(null);
  const otherRooms = rooms
    .filter((room) => room.id !== editorRoom?.id)
    .map((room) => ({
      id: room.id,
      cleanerUserIds: toUserIdList(room.cleanerUserIds),
      verifierUserIds: toUserIdList(room.verifierUserIds),
    }));

  return (
    <AreaRoomEditorContext.Provider
      value={{
        openRoom: (room) => {
          setEditorRoom(roomEditorInitial(room));
          setEditorBuildingId(room.buildingId ?? null);
        },
      }}
    >
      {children}
      <RoomEditorDialog
        open={editorRoom !== null}
        onOpenChange={(value) => {
          if (!value) setEditorRoom(null);
        }}
        initial={editorRoom}
        onSaved={() => startTransition(() => router.refresh())}
        users={users}
        roomsPerCleaner={countRoomsPerUser(otherRooms, "cleaner")}
        roomsPerVerifier={countRoomsPerUser(otherRooms, "verifier")}
        moveTargets={editorBuildingId ? { currentId: editorBuildingId, buildings } : undefined}
      />
    </AreaRoomEditorContext.Provider>
  );
}

/** Карандаш цеха с помещением — полное окно помещения. */
export function AreaRoomEditButton({ room }: { room: BuildingRoom }) {
  const editor = useContext(AreaRoomEditorContext);
  const t = useTranslations("settingsUi.areasPage");
  return (
    <Button
      variant="ghost"
      size="sm"
      data-area-room-edit={room.id}
      aria-label={t("configureAria", { name: room.name })}
      title={t("configureHint")}
      onClick={() => editor?.openRoom(room)}
    >
      <Pencil className="size-4" />
    </Button>
  );
}

/** «Добавить цех»: короткое окно (название, объект), затем — полное окно помещения. */
export function AreaCreateButton(props: {
  buildings: Array<{ id: string; name: string }>;
  defaultBuildingId: string | null;
  allowNoPoint: boolean;
}) {
  const editor = useContext(AreaRoomEditorContext);
  return (
    <AreaDialog
      {...props}
      onCreated={(room: AreaCreatedRoom | null) => {
        if (room) editor?.openRoom(room);
      }}
    />
  );
}
